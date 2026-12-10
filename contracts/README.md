# Afterclose contracts — Base Sepolia demo

Fully collateralised, physically settled call/put options on one mock tokenised stock.
Solidity 0.8.30, Foundry, hardfork `base:Denim`. Deployed to **Base Sepolia (84532)**; testnet only,
mock assets, no real value.

**Two deployments live side by side:** v2 is the current build (six-series ladder, 7-day quote
lifetime); v1 is the untouched Day-1 deployment (two series, 5-minute quotes, post-lapse exercise
proven). See [v2 — the current ladder](#v2--the-current-ladder) below.

## v1 — Day-1 deployment

| Contract | Address |
| --- | --- |
| MockUSDC `mUSDC` (6 dp, open `mint`) | `0x7f90599B2aE324Df21A2Ac531487C40B980d0f04` |
| MockB20Stock `mNVDAc` (8 dp) | `0x63480f9F4624F5C41E4845A95A8a0d6754Ed4507` |
| SeriesFactory | `0xC0c910Ec8177A4A5C8bdb792cd42f94921c37A68` |
| Positions (ERC-1155) | `0x9411589E5F9C8c4dBf1617B561C98eA9D85e6ee4` |
| CALL vault, series 1 | `0x11e926Ba77F7af352af7C90F61310e39C7eAb44d` |
| PUT vault, series 2 | `0x55fe55068F83cf0E75B3589BFe656A5AEBbBbF3C` |
| Maker / fee collector | `0xd883307e047227c6Ab21e1ae5495d656E3E2E0Dd` / `0x7a0794eF7493326Df61b7d202A4878733CAc6Eca` |

Terms (both sides): lot Q = 100,000,000 raw stock units (8 dp), strike K = 100.00 mUSDC per lot
(100,000,000 raw at 6 dp), expiry **2026-12-12T01:52:55Z**, ask lifetime ≤ 300 s, 10 funded lots
per side at launch. v1 is frozen: no redeployments, no state changes beyond maker postQuote. Verification: Sourcify `exact_match` and Blockscout verified (6/6). Basescan is
**not** verified and no surface claims it.

## Fee choice (PLAN-AUDIT must-fix #1)

**We take 10 bps out of the premium.** The buyer pays exactly the posted premium; the fee is a
credit to the protocol fee collector and the maker is credited the remainder. There is no protocol
exercise fee; network gas is separate and buyer-side.

Roster Finance's own material is contradictory here — its homepage says "maximum loss … plus fees"
and "fees on top, disclosed on the ticket", while its fee documentation says fees are "taken out of
the premium" and "the premium you see is all you pay". We chose the documented reading, so the
buyer's option-only maximum loss equals the premium. Premium attribution: the fixed demo ask of
**1.99 mUSDC per lot** comes from our own ATM heuristic (55% annual volatility, `ceil_to_cent` on
1.98924 at a 3-day tenor) — our design choice, not an observed volatility and not Roster's
unpublished equation. Call break-even 101.99, put break-even 98.01.

## Divergence from the reference (Roster Finance)

| Dimension | Roster | Afterclose | Why |
| --- | --- | --- | --- |
| Escrow | shared per-series pool, pro-rata assignment | per-writer escrow, one vault per (underlying, quote, side, Q, K, expiry, maker) | isolated maker risk; solvency is one balance check per vault |
| Position token | Solana Token-2022 mint per series | shared ERC-1155, one id per series | one deployment for the demo; ERC-20 per series is the mainnet direction |
| Sell-back | yes (sell to the vault at a bid) | none; exit by transferring the position or exercising | we do not invent an uncollateralised bid side |
| Strikes per side | three | one | one immutable term set per series; three strikes are outside the Day-3 audit |
| Expiry | 16:00 New York (Friday mainnet, daily devnet) | UTC timestamp, factory-bounded 1 h – 30 days | no market-calendar/timezone dependency in the contracts |
| Token paused at expiry | +24 h extension | none — exercise closes at expiry | no admin path that rewrites terms |
| Pooled Commit/Earn | yes | none | no pooled risk product, no yield promise |
| Series-creator pinning | — | deploy-script + site policy only; `createSeries` is permissionless on-chain | we do not claim an on-chain allowlist the contracts do not enforce |
| Fee | 10 bps — homepage "plus fees" vs docs "taken out of the premium" | 10 bps deducted from the premium (explicit choice) | buyer pays exactly the premium; max loss = premium |
| Premium | Black-Scholes, vol blend 7/30/90 d, floors 35%/90%, session multipliers; exact equation unpublished | 55% annual-vol ATM heuristic (labelled), ask 1.99 at the 3-day seed | Roster's equation is unpublished; 1.98924 ceil-to-cent = 1.99 |
| Put pricing | — | time value uses K, not N | audit correction #8 |
| Auto-exercise | built, not switched on | none | out of scope |
| Network / assets | Solana devnet, 13 markets, xStocks + PreStocks | Base Sepolia, 1 mock stock (mNVDAc), quote mUSDC (mock) | demo testnet; testnet is not scored lower by the rules |

## Re-quote discipline

A posted ask lapses after `QUOTE_LIFETIME` (≤ 300 s) and the vault reports `quotePrice = 0`.
Buying then reverts with `QuoteExpired`/`QuoteNotSet`; **exercise still works** — it reads no price.
Re-post from the maker key:

```bash
VAULT=0x... forge script script/ReQuote.s.sol:ReQuote --rpc-url https://sepolia.base.org \
  --account sm-deployer --password-file "$PW" --broadcast
```

`ReQuote.s.sol` recomputes the ask from on-chain terms with `script/Pricing.sol`, so the price
decays with the time left (1.99 at 3 days, 1.89 at ~2.7 days). It refuses to run below 4 h to
expiry (**2026-12-11T21:52:55Z**); after that, post the price directly with `postQuote`. Series
expires **2026-12-12T01:52:55Z**.

## v2 — the current ladder

POLISH-V2, additive: **one** code change vs v1 — `Constants.MAX_QUOTE_LIFETIME` 5 minutes →
**7 days** (604800 s). Vault/factory/positions logic is otherwise byte-identical. Same deployer,
same mock tokens (mNVDAc + mUSDC above), fresh factory/positions. Six series, expiry
**2026-12-13T02:00:00Z** (1797127200), 10 funded lots each:

| Series | Vault | Side | Strike | Fixture ask | Break-even |
| --- | --- | --- | --- | --- | --- |
| 1 | `0xfcd892abC1427ad071B19B62e486aa6B7421496A` | CALL | 90.00 | 11.99 | 101.99 |
| 2 | `0xE801ea1875703140F3FF66d3f7F855E66acCf887` | PUT | 90.00 | 1.99 | 88.01 |
| 3 | `0xd50d2407bAae2D5dEd4F0255eAD9177132d35aB6` | CALL | 100.00 | 1.99 | 101.99 |
| 4 | `0x829C18189b21d1C490BF5518Bf665dcE54742C8d` | PUT | 100.00 | 1.99 | 98.01 |
| 5 | `0xE1DF470eED515aC7B7B2C6ffbC1DbDdec4D969Ad` | CALL | 110.00 | 1.99 | 111.99 |
| 6 | `0x621B46f45c88550330bE6bbF8C99Dd4eC4991537` | PUT | 110.00 | 11.99 | 98.01 |

Factory `0xb5edd87cae2f248397e91D1d4a2715B76146d92a` · Positions
`0xDC5CDC2B027244f1C048Ab2Bd51C058F1644BeEd` · fee collector unchanged
(`0x7a0794eF7493326Df61b7d202A4878733CAc6Eca`). All nine v2 contracts are Sourcify `exact_match`.
Deployment record: `deployments/chain-84532-v2.json`.

Premiums come from the existing Pricing library (`askPerLotLadder`, the same formula with the
near-the-money band lifted for strikes 90/110) at the **3-day worked-example tenor**, so the locked
demo fixture stays 1.99 at the 100 strike; at the actual ~2.77-day seed tenor the library would
price the ATM ask at 1.92. The maker posts the fixture deliberately (the runbook prescribes it).

### ReferencePricer (read-only)

`0x16f67Af977D04E1Ae4c283FA6d4D8479E4032E1c`. Given a mark, strike, seconds to expiry, side and a
volatility parameter it returns the reference premium from the same lognormal formula as
`script/Pricing.sol`. `DEFAULT_VOL_PCT = 55` is exposed as a named constant and labelled **our
assumption**, not a market input. It gates nothing: **posted asks are checked against
ReferencePricer as a maker-policy reference, but the pricer does not gate buys and vault mechanics
do not change** — the vault enforces exactly the price the maker posted.

### Keeper

With a 7-day lifetime, re-posting is a formality: `./keeper.sh` (or `--dry`) re-posts each series'
fixture ask at 604800 s from the deployment record. Run it right before a recording or if the asks
are stale; see the site README's runbook section.

### B20 fork proof (no real transactions)

`test/base/B20ForkLifecycle.t.sol` runs the full v1 lifecycle on a **Base mainnet fork** against the
real NVDAc token (0xb200…8C) and real Base USDC: fund the CALL vault with NVDAc, fund the PUT vault
with USDC, postQuote, buy, exercise both sides, assert maker/fee credits. Run with
`BASE_RPC=https://mainnet.base.org forge test --match-contract B20ForkLifecycle -vv`. No policy
blocked any step on the fork block used (68,460,421).

## Build and test

```bash
forge test        # 39 tests, 0 failures (Lifecycle 7, Guards 13, Assets 4, Pricing 5, B20Gate 2, ReferencePricer 7, B20ForkLifecycle 1 — fork-gated)
BASE_RPC=https://mainnet.base.org forge test   # adds the mainnet-fork B20 lifecycle proof
```
