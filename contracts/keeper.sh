#!/usr/bin/env bash
# Keeper — re-post the fixture asks on the v2 ladder (Base Sepolia, chain 84532).
#
# With the v2 7-day quote lifetime (MAX_QUOTE_LIFETIME = 604800 s) a single post covers the whole
# judging/recording window, so this is a formality: run it only if the asks are stale (e.g. after a
# long gap) or right before a recording. It re-posts each series' fixture ask at 604800 s.
#
#   ./keeper.sh --dry     print the postQuote calls without sending
#   ./keeper.sh           send them (signs with the sm-deployer keystore)
#
# Env: RPC (default https://sepolia.base.org), ACCOUNT (sm-deployer), PW (keystore password file),
#      LIFETIME (default 604800).
set -euo pipefail
export PATH="$HOME/.foundry/bin:$PATH"
cd "$(dirname "$0")"

RPC="${RPC:-https://sepolia.base.org}"
ACCOUNT="${ACCOUNT:-sm-deployer}"
PW="${PW:-$HOME/.foundry/keystores/.sm-pw}"
LIFETIME="${LIFETIME:-604800}"
REC="deployments/chain-84532-v2.json"
DRY=0
[ "${1:-}" = "--dry" ] && DRY=1

[ -f "$REC" ] || { echo "missing $REC — run the v2 deploy first" >&2; exit 1; }

mapfile -t ROWS < <(python3 - "$REC" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
pairs = [("vault90Call", "ask90Call"), ("vault90Put", "ask90Put"), ("vault100Call", "ask100Call"),
         ("vault100Put", "ask100Put"), ("vault110Call", "ask110Call"), ("vault110Put", "ask110Put")]
for v, a in pairs:
    print(d[v], d[a])
PY
)

for row in "${ROWS[@]}"; do
  set -- $row
  vault="$1"; ask="$2"
  if [ "$DRY" = 1 ]; then
    echo "cast send $vault 'postQuote(uint256,uint256)' $ask $LIFETIME --account $ACCOUNT --rpc-url $RPC"
  else
    echo "→ postQuote($ask, $LIFETIME) on $vault"
    cast send "$vault" "postQuote(uint256,uint256)" "$ask" "$LIFETIME" \
      --account "$ACCOUNT" --password-file "$PW" --rpc-url "$RPC" >/dev/null
    price=$(cast call "$vault" "quotePrice()(uint256)" --rpc-url "$RPC"); price=${price%% *}
    expires=$(cast call "$vault" "quoteExpiresAt()(uint256)" --rpc-url "$RPC"); expires=${expires%% *}
    echo "  live: price=$price expiresAt=$expires ($(date -u -d "@$expires" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo '?'))"
  fi
done
[ "$DRY" = 1 ] && echo "(dry run — nothing sent)"
echo "keeper done."
