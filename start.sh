#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null && [ -x "$HOME/.local/share/pi-node/current/bin/node" ]; then
  export PATH="$HOME/.local/share/pi-node/current/bin:$PATH"
fi
if ! command -v node >/dev/null; then
  echo "Bloom requires Node 22.13 or newer." >&2
  exit 1
fi
exec node server/index.mjs "$@"
