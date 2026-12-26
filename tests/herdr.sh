#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export PATH="$tmp:$PATH" TRACE="$tmp/trace" HERDR_ENV=1 HERDR_WORKSPACE_ID=wMock HERDR_PANE_ID=wMock:p1
cat >"$tmp/herdr" <<'FAKE'
#!/usr/bin/env bash
echo "$*" >>"$TRACE"
case "$2" in
  current) exit "${OFFLINE:-0}";;
  split) printf '{"result":{"pane":{"pane_id":"%s"}}}\n' "${RESULT:-wMock:p2}";;
  wait-output) echo "simulated private output"; exit "${WAIT_FAIL:-0}";;
esac
FAKE
chmod +x "$tmp/herdr"
if HERDR_ENV=0 ./start-herdr.sh 2>/dev/null; then exit 1; fi
test ! -f "$TRACE"
./start-herdr.sh --list
grep -Fxq 'pane list --workspace wMock' "$TRACE"
if OFFLINE=1 ./start-herdr.sh; then exit 1; fi
! grep -q 'pane split' "$TRACE" || exit 1
if RESULT=wMock:p1 ./start-herdr.sh 2>/dev/null; then exit 1; fi
! grep -q 'pane run' "$TRACE" || exit 1
output=$(PORT=3010 BLOOM_DIAGNOSTICS=1 ./start-herdr.sh)
grep -q 'pane split --current .*--no-focus --env PORT=3010' "$TRACE"
grep -q -- "--env BLOOM_DIAGNOSTICS=1" "$TRACE"
grep -Fxq 'pane run wMock:p2 ./start.sh' "$TRACE"
[[ "$output" == *'is listening'* && "$output" != *'private output'* ]]
if WAIT_FAIL=1 ./start-herdr.sh >/dev/null 2>&1; then exit 1; fi
echo 'Herdr launcher checks passed'
