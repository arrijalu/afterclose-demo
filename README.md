# Afterclose — static demo site

Two surfaces, one build:

- `/` — main site: markets overview, weekend chart, payoff calculator, four-way comparison,
  proof of reserves, exercise history, FAQ, not-live list, divergence table, rights/access.
- `/app/` — trading app: live markets table, ticket, wallet connect → buy → exercise → positions.
  `?surface=app` on any path forces the app surface (same file, no build step).

Everything is one self-contained `index.html`; `app/index.html` is a byte-identical copy so the
`/app/` path works on any static host (GitHub Pages, `python -m http.server`). Reads use a vendored
copy of viem 2.58.10 (`vendor/viem.js`, shipped in this repo — no runtime CDN import) against
`https://sepolia.base.org` (chain 84532). There is no server component and no wallet is contacted
until the visitor clicks "Connect wallet".

## Run locally

```bash
cd site
python3 -m http.server 8000
# main site:  http://localhost:8000/
# trading app: http://localhost:8000/app/?series=2#ticket   (or /?surface=app)
```

## Re-quote runbook (maker desk)

The seeded ask lapses 300 s after it is posted; the vault then reports `No active quote` and the
app disables buying (an existing position can still be exercised — exercise reads no price).

Re-quote both vaults from the maker key, from the contracts repo:

```bash
export PATH="$HOME/.foundry/bin:$PATH"
cd contracts
RPC=https://sepolia.base.org
PW=$HOME/.foundry/keystores/.sm-pw          # keystore password file, never commit it

for V in 0x11e926Ba77F7af352af7C90F61310e39C7eAb44d 0x55fe55068F83cf0E75B3589BFe656A5AEBbBbF3C; do
  VAULT=$V forge script script/ReQuote.s.sol:ReQuote \
    --rpc-url $RPC --account sm-deployer --password-file "$PW" --broadcast
done
```

`ReQuote.s.sol` prices from on-chain terms with the maker's own ATM heuristic
(`script/Pricing.sol`: 55% annual vol, `ceil_to_cent`), so **the ask decays with the time left**:

| seconds to expiry | ask per lot |
| --- | --- |
| 3 days (Day-1 seed) | 1.99 Mock USDC |
| ~2.7 days (2026-12-09) | 1.89 Mock USDC |
| 4 hours (pricing cutoff) | ~0.47 Mock USDC |

To reproduce the locked demo fixture **1.99 / 101.99 / 98.01** for a recording, post that exact
price from the maker key after the script run (same on-chain action, `postQuote`):

```bash
cast send $V "postQuote(uint256,uint256)" 1990000 300 \
  --account sm-deployer --password-file "$PW" --rpc-url $RPC
```

Hard stops:

- `ReQuote.s.sol` refuses to price with **< 4 h** to expiry (pricing cutoff
  **2026-12-11T21:52:55Z**); after that only `postQuote` from the maker works.
- The series expires **2026-12-12T01:52:55Z**; exercise closes at expiry.

Buyer-side funds: `MockUSDC.mint` is open. The app exposes "Get demo mUSDC" (mints 1,000 valueless
Mock USDC to the connected wallet) so a fresh visitor can fill a lot without a faucet hunt.

## v2 ladder (current deployment)

v2 is the same vault / factory / positions code as v1 with **one** change: `MAX_QUOTE_LIFETIME`
5 minutes → **7 days** (604800 s). Six series on the same mock tokens, expiry
**2026-12-13T02:00:00Z**:

| Series | Side | Strike | Fixture ask | Break-even |
| --- | --- | --- | --- | --- |
| 1 | CALL | 90.00 | 11.99 | 101.99 |
| 2 | PUT | 90.00 | 1.99 | 88.01 |
| 3 | CALL | 100.00 | 1.99 | 101.99 |
| 4 | PUT | 100.00 | 1.99 | 98.01 |
| 5 | CALL | 110.00 | 1.99 | 111.99 |
| 6 | PUT | 110.00 | 11.99 | 98.01 |

Factory `0xb5edd87cae2f248397e91D1d4a2715B76146d92a`, Positions
`0xDC5CDC2B027244f1C048Ab2Bd51C058F1644BeEd`, read-only ReferencePricer
`0x16f67Af977D04E1Ae4c283FA6d4D8479E4032E1c`; per-vault addresses in
`deployments/chain-84532-v2.json` (contracts repo). All nine v2 contracts are Sourcify
`exact_match`. Premiums come from the existing Pricing library at the 3-day worked-example tenor
(so the 100-strike fixture stays 1.99); the maker posts them deliberately.

v1 stays deployed and untouched: the Day-1 series with 5-minute quotes, referenced on the site as
"Day-1 deployment — 5-minute quotes, post-lapse exercise proven".

### Keeper — a formality with a 7-day lifetime

With the v2 bound, one post covers the whole submission/recording window; re-post only if the asks
are stale or right before a recording.

```bash
./contracts/keeper.sh --dry     # print the postQuote calls without sending
./contracts/keeper.sh           # re-post every v2 series' fixture ask, lifetime 604800 s
```

The script reads `contracts/deployments/chain-84532-v2.json`, signs with `sm-deployer`, and posts
`postQuote(fixturePrice, 604800)` per vault.

## Honesty rules baked into the UI

- The quote asset is always "Mock USDC" / mUSDC, never plain "USDC".
- Underlying is always "Mock NVDAc · Base Sepolia · No value".
- No live ask → `No active quote`, buy disabled, ticket switches to an explicitly marked example.
- A failed or stale RPC read → `Market data unavailable`; reserves/history say unavailable rather
  than showing stale numbers.
- Explorer links point at Blockscout and Sourcify. Basescan verification is not claimed.
- 10 bps is deducted **from** the premium; the buyer pays exactly the premium. Gas is listed
  separately and never called a "cost".
