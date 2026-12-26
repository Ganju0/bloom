#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
if [[ "$#" -eq 1 && "$1" == --devices ]]; then
  export BLOOM_DIAGNOSTICS=1
  exec ./start.sh
fi
if ! node -e 'const [major,minor]=process.versions.node.split(".").map(Number); if (major<22 || (major===22 && minor<13)) process.exit(1)' 2>/dev/null; then
  if [[ -x "$HOME/.local/share/pi-node/current/bin/node" ]]; then
    export PATH="$HOME/.local/share/pi-node/current/bin:$PATH"
  else
    echo "Bloom Diagnostics requires Node 22.13 or newer." >&2
    exit 1
  fi
fi
exec node scripts/test-bloom.mjs "$@"
