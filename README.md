# Afterclose — static demo site

Two surfaces, one build:

- `/` — main site: markets overview, weekend chart, payoff calculator, four-way comparison,
  proof of reserves, exercise history, FAQ, not-live list, divergence table, rights/access.
- `/app/` — trading app: live markets table, ticket, wallet connect → buy → exercise → positions.
  `?surface=app` on any path forces the app surface (same file, no build step).

Everything is one self-contained `index.html`; `app/index.html` is a byte-identical copy so the
`/app/` path works on any static host (GitHub Pages, `python -m http.server`). Reads use
[viem](https://esm.sh/viem@2.58.10) from a CDN against `https://sepolia.base.org` (chain 84532).
There is no server component and no wallet is contacted until the visitor clicks "Connect wallet".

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
| 4 hours (pricing cutoff) | ~0.35 Mock USDC |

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

## Honesty rules baked into the UI

- The quote asset is always "Mock USDC" / mUSDC, never plain "USDC".
- Underlying is always "Mock NVDAc · Base Sepolia · No value".
- No live ask → `No active quote`, buy disabled, ticket switches to an explicitly marked example.
- A failed or stale RPC read → `Market data unavailable`; reserves/history say unavailable rather
  than showing stale numbers.
- Explorer links point at Blockscout and Sourcify. Basescan verification is not claimed.
- 10 bps is deducted **from** the premium; the buyer pays exactly the premium. Gas is listed
  separately and never called a "cost".
