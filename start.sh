#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null && [ -x "$HOME/.local/share/pi-node/current/bin/node" ]; then
  export PATH="$HOME/.local/share/pi-node/current/bin:$PATH"
fi
if ! command -v node >/dev/null || ! node -e 'const [M,m]=process.versions.node.split(".").map(Number); if (M<22||(M===22&&m<13)) process.exit(1);' 2>/dev/null; then
  echo "Bloom requires Node 22.13 or newer." >&2
  exit 1
fi
exec node server/index.mjs "$@"
