#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
root=$(pwd -P)
bash -n publish-github.sh

list=$(./publish-github.sh --list)
grep -Fxq 'server/starters.json' <<<"$list"
grep -Fxq 'tests/publish.sh' <<<"$list"
grep -Fxq '.agents/skills/herdr/SKILL.md' <<<"$list"
if grep -Eq '(^|/)(data|node_modules)/' <<<"$list"; then
  echo 'Private directories listed for publication.' >&2
  exit 1
fi

had_git=false
if [[ -e .git ]]; then had_git=true; fi
out=$(./publish-github.sh --dry-run)
grep -q 'server/starters.json' <<<"$out"
if grep -Eq 'data/|node_modules/' <<<"$out"; then
  echo 'Private paths appeared in the dry run.' >&2
  exit 1
fi
if ! $had_git && [[ -e .git ]]; then
  echo 'Dry run created Git metadata.' >&2
  exit 1
fi

tmp=$(mktemp -d "$root/.publish-test.XXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
while IFS= read -r path; do
  mkdir -p -- "$tmp/$(dirname -- "$path")"
  cp -p -- "$path" "$tmp/$path"
done <<<"$list"

node -e '
  const fs = require("node:fs");
  const file = process.argv[1];
  const cards = JSON.parse(fs.readFileSync(file, "utf8"));
  cards[0].source = ["aud", "rey"].join("");
  fs.writeFileSync(file, JSON.stringify(cards));
' "$tmp/server/starters.json"
if "$tmp/publish-github.sh" --dry-run >/dev/null 2>&1; then
  echo 'A private starter was accepted.' >&2
  exit 1
fi
cp -p -- server/starters.json "$tmp/server/starters.json"

printf '\n%s%s/%s\n' / home private >>"$tmp/README.md"
if "$tmp/publish-github.sh" --dry-run >/dev/null 2>&1; then
  echo 'An absolute home path was accepted.' >&2
  exit 1
fi

echo 'Publish checks passed'
