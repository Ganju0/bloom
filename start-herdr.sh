#!/usr/bin/env bash
set -euo pipefail

if [[ ${HERDR_ENV:-} != 1 || -z ${HERDR_PANE_ID:-} || -z ${HERDR_WORKSPACE_ID:-} ]]; then
  echo "Run this from a shell pane inside Herdr." >&2
  exit 1
fi
cd -- "$(dirname -- "$0")"
if [[ ${1:-} == --list ]]; then
  exec herdr pane list --workspace "$HERDR_WORKSPACE_ID"
fi
command -v jq >/dev/null || { echo "Install jq to read Herdr's pane IDs." >&2; exit 1; }

# Check the caller's session before changing its layout. Never send input to an existing pane.
herdr pane current --current >/dev/null
direction=down
if read -r rows cols < <(stty size 2>/dev/null) && (( cols >= 120 && cols >= 2 * rows )); then
  direction=right
fi
options=(--current --direction "$direction" --cwd "$PWD" --no-focus)
for key in PORT NODE_ENV BLOOM_LAN_IP BLOOM_B_DATA BLOOM_DIAGNOSTICS BLOOM_AGENT_ROOT BLOOM_AGENT_HISTORY; do
  if [[ -n ${!key:-} ]]; then options+=(--env "$key=${!key}"); fi
done
created=$(herdr pane split "${options[@]}")
pane=$(jq -er '.result.pane.pane_id | select(type=="string" and length>0)' <<<"$created")
if [[ "$pane" == "$HERDR_PANE_ID" || "$pane" != "$HERDR_WORKSPACE_ID":p* ]]; then
  echo "Unexpected pane ID. Nothing was sent." >&2
  exit 1
fi
echo "Bloom B server pane: $pane"
herdr pane rename "$pane" "Bloom B" >/dev/null
herdr pane run "$pane" './start.sh' >/dev/null
# The LAN URL is printed only after the HTTPS listener is ready.
if ! herdr pane wait-output "$pane" --source recent-unwrapped --match 'Phone and laptop • https://' --timeout 15000 >/dev/null 2>&1; then
  echo "Could not confirm LAN startup. Check pane $pane for errors." >&2
  exit 1
fi
echo "Bloom B is listening. Open pane $pane for the HTTPS address."
