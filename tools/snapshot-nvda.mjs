#!/usr/bin/env node
// Fetch NVDA daily + intraday candles from keyless public sources and write a
// compact nvda.json snapshot. Run by .github/workflows/nvda-snapshot.yml on a
// schedule; the published page reads the snapshot from the `data` branch
// (raw.githubusercontent.com is CORS-enabled) and tries a live CORS relay first.
//
// Order: Yahoo Finance chart API (daily 3mo + 1d 5m), then Nasdaq.com quote API
// (daily only). No API key, no account. If every source fails this exits
// non-zero and the workflow publishes nothing — a stale snapshot keeps its own
// fetchedAt stamp, and the page never invents candles.

const OUT = process.argv[2] || 'nvda.json';
import { writeFile } from 'node:fs/promises';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const YAHOO_HOSTS = ['https://query2.finance.yahoo.com', 'https://query1.finance.yahoo.com'];
const round = v => Math.round(v * 100) / 100;

async function getJson(url) {
  const res = await fetch(url, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { throw new Error(`${url} -> non-JSON response`); }
  if (body?.chart?.error) throw new Error(`${url} -> ${body.chart.error.description || 'chart error'}`);
  return body;
}

// ---------- Yahoo Finance ----------
function parseYahoo(json) {
  const result = json?.chart?.result?.[0];
  const quote = result?.indicators?.quote?.[0];
  if (!result?.timestamp || !quote) throw new Error('chart result missing timestamps/quote');
  const bars = [];
  for (let i = 0; i < result.timestamp.length; i++) {
    const o = quote.open?.[i], h = quote.high?.[i], l = quote.low?.[i], c = quote.close?.[i];
    if (![o, h, l, c].every(v => typeof v === 'number' && Number.isFinite(v) && v > 0)) continue;
    bars.push({ t: result.timestamp[i], o: round(o), h: round(h), l: round(l), c: round(c) });
  }
  return { meta: result.meta || {}, bars };
}

async function fromYahoo(direct = true) {
  let last;
  const read = direct ? getJson : (url => getJson(`https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`));
  for (const host of YAHOO_HOSTS) {
    try {
      const daily = parseYahoo(await read(`${host}/v8/finance/chart/NVDA?range=3mo&interval=1d&includePrePost=false`));
      if (daily.bars.length < 30) throw new Error(`only ${daily.bars.length} daily bars`);
      let intraday = [], intradayNote = null;
      try {
        intraday = parseYahoo(await read(`${host}/v8/finance/chart/NVDA?range=1d&interval=5m&includePrePost=false`)).bars;
      } catch (err) {
        intradayNote = `intraday unavailable: ${err.message}`;
      }
      const m = daily.meta;
      return {
        source: direct ? 'Yahoo Finance chart API' : 'Yahoo Finance chart API via public CORS relay',
        daily: daily.bars,
        intraday,
        intradayNote,
        marketTime: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : null,
        regularMarketPrice: typeof m.regularMarketPrice === 'number' ? round(m.regularMarketPrice) : null,
        previousClose: typeof m.previousClose === 'number' ? round(m.previousClose) : null,
        exchange: m.fullExchangeName || 'NasdaqGS',
        timeAsOf: null
      };
    } catch (err) {
      last = err;
      console.error(`warn: ${err.message}`);
    }
  }
  throw last;
}

// ---------- Nasdaq.com ----------
const num = s => Number(String(s).replace(/[$,]/g, ''));
const isoDate = d => {
  const [m, day, y] = d.split('/');
  return `${y}-${m.padStart(2, '0')}-${day.padStart(2, '0')}`;
};
const epochOfSession = iso => Date.parse(`${iso}T20:30:00Z`) / 1000;

async function fromNasdaq() {
  const today = new Date();
  const from = new Date(today.getTime() - 120 * 86400e3);
  const fmt = d => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const url = `https://api.nasdaq.com/api/quote/NVDA/historical?assetclass=stocks&fromdate=${fmt(from)}&todate=${fmt(today)}&limit=120`;
  const json = await getJson(url);
  const rows = json?.data?.tradesTable?.rows;
  if (!Array.isArray(rows) || rows.length < 30) throw new Error(`Nasdaq returned ${rows?.length} rows`);
  const bars = rows.map(r => ({
    t: Math.round(epochOfSession(isoDate(r.date))),
    o: round(num(r.open)), h: round(num(r.high)), l: round(num(r.low)), c: round(num(r.close))
  })).filter(b => [b.o, b.h, b.l, b.c].every(v => Number.isFinite(v) && v > 0))
    .sort((a, b) => a.t - b.t);
  if (bars.length < 30) throw new Error(`Nasdaq parsed ${bars.length} daily bars`);
  const info = await getJson('https://api.nasdaq.com/api/quote/NVDA/info?assetclass=stocks');
  const primary = info?.data?.primaryData || {};
  return {
    source: 'Nasdaq.com quote API',
    daily: bars,
    intraday: [],
    intradayNote: 'Nasdaq.com does not expose intraday candles on this endpoint',
    marketTime: null,
    regularMarketPrice: Number.isFinite(num(primary.lastSalePrice)) ? round(num(primary.lastSalePrice)) : null,
    previousClose: Number.isFinite(num(primary.previousClose)) ? round(num(primary.previousClose)) : null,
    exchange: info?.data?.exchange || 'NasdaqGS',
    timeAsOf: primary.lastTradeTimestamp || info?.data?.timeAsOf || null
  };
}

// ---------- shared close logic ----------
const NY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
function nyParts(ms) {
  const parts = Object.fromEntries(NY.formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}
const label = date => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', {
  timeZone: 'America/New_York', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
});

function lastOfficialClose(daily) {
  const last = daily[daily.length - 1];
  const now = nyParts(Date.now());
  const lastDay = nyParts(last.t * 1000);
  let bar = last;
  // During a session Yahoo appends today's unfinished candle; the official close
  // stays the previous session until 16:05 New York.
  if (lastDay.date === now.date && now.minutes < 16 * 60 + 5 && daily.length > 1) bar = daily[daily.length - 2];
  const day = nyParts(bar.t * 1000).date;
  return { price: bar.c, date: day, session: label(day) };
}

async function main() {
  const attempts = [fromYahoo, () => fromYahoo(false), fromNasdaq];
  let data = null, errors = [];
  for (const attempt of attempts) {
    try { data = await attempt(); break; }
    catch (err) { errors.push(err.message); console.error(`warn: ${err.message}`); }
  }
  if (!data) throw new Error(`all sources failed: ${errors.join(' | ')}`);

  const lastClose = lastOfficialClose(data.daily);
  if (!Number.isFinite(lastClose.price)) throw new Error('no official close');

  const snapshot = {
    schema: 1,
    symbol: 'NVDA',
    name: 'NVIDIA Corporation',
    currency: 'USD',
    exchange: data.exchange,
    source: data.source,
    fetchedAt: new Date().toISOString(),
    marketTime: data.marketTime,
    timeAsOf: data.timeAsOf,
    regularMarketPrice: data.regularMarketPrice,
    previousClose: data.previousClose,
    lastClose,
    daily: data.daily.slice(-63),
    intraday: data.intraday,
    intradayNote: data.intradayNote
  };
  await writeFile(OUT, JSON.stringify(snapshot) + '\n');
  console.log(`wrote ${OUT}: source=${snapshot.source} daily=${snapshot.daily.length} intraday=${snapshot.intraday.length} ` +
    `last close ${snapshot.lastClose.price} (${snapshot.lastClose.date}) price=${snapshot.regularMarketPrice}`);
}

main().catch(err => { console.error(`snapshot failed: ${err.message}`); process.exit(1); });