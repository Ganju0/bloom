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

tmp=$(mktemp -d "$root/.publish-test.XXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
while IFS= read -r path; do
  mkdir -p -- "$tmp/$(dirname -- "$path")"
  cp -p -- "$path" "$tmp/$path"
done <<<"$list"

# Isolate both Git and GitHub. The only transport allowed is a local bare repo.
export GIT_ALLOW_PROTOCOL=file GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL="$tmp/gitconfig"
export GIT_TERMINAL_PROMPT=0
git config --global url."file://$tmp/".insteadOf https://github.com/BloomTest/
mkdir "$tmp/bin"
cat > "$tmp/bin/gh" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$1" in
  auth) [[ $2 == status ]] ;;
  api) printf 'BloomTest\t10000\n' ;;
  repo)
    [[ $* == 'repo create --public BloomTest/bloom' ]]
    git init -q --bare -b main "$TEST_REMOTE"
    ;;
  *) exit 1 ;;
esac
MOCK
export PATH="$tmp/bin:$PATH" TEST_REMOTE="$tmp/bloom.git"
chmod +x "$tmp/bin/gh"
out=$("$tmp/publish-github.sh" --dry-run)
grep -q 'server/starters.json' <<<"$out"
grep -q 'fetch-prs.sh' <<<"$out"
[[ ! -e $tmp/.git && ! -e $TEST_REMOTE ]]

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

cp -p -- README.md "$tmp/README.md"
cd "$tmp"
./publish-github.sh > initial.log 2>&1 || { cat initial.log; exit 1; }
remote_head() { git --git-dir="$TEST_REMOTE" rev-parse main; }
first=$(remote_head)
[[ $(git rev-list --count HEAD) == 1 && $(git rev-parse HEAD) == "$first" ]]
diff -u <(sort <<<"$list") <(git ls-files | sort)
# Later runs must never create a repository or ask GitHub CLI to log in.
printf '#!/bin/sh\nexit 99\n' > bin/gh
printf '\nSecond release\n' >> README.md
git commit -qm 'Second release' -- README.md
second=$(git rev-parse HEAD)
printf '\nStaged locally\n' >> README.md
git add README.md
printf '\nStill editing\n' >> README.md
index=$(git write-tree)
out=$(./publish-github.sh --dry-run)
grep -q 'Second release' <<<"$out"
grep -q 'Uncommitted changes stay local' <<<"$out"
[[ $(remote_head) == "$first" ]]
./publish-github.sh > push.log 2>&1 || { cat push.log; exit 1; }
[[ $(remote_head) == "$second" && $(git write-tree) == "$index" ]]
grep -q 'Still editing' README.md
[[ $(git rev-parse HEAD^) == "$first" ]]
./publish-github.sh --dry-run | grep 'No new commits' >/dev/null
git restore --staged --worktree -- README.md

# Check intermediate commits even when the final snapshot looks safe.
mkdir -p data
echo private > data/example.db
git add -f data/example.db
git commit -qm 'Fixture with local data'
git rm -q data/example.db
git commit -qm 'Remove local data'
if ./publish-github.sh > rejected.log 2>&1; then
  echo 'Private data in outgoing history was accepted.' >&2
  exit 1
fi
grep -q 'outside the release list' rejected.log
[[ $(remote_head) == "$second" ]]
git switch -qc preview "$second"
if ./publish-github.sh --dry-run > rejected.log 2>&1; then exit 1; fi
grep -q 'Switch to main' rejected.log

# A concurrent update must survive a failed push.
git branch -f main "$second"
git switch -q main
other=$(git commit-tree HEAD^{tree} -p HEAD -m 'Another device')
git --git-dir="$TEST_REMOTE" fetch -q "$tmp" "$other"
git --git-dir="$TEST_REMOTE" update-ref refs/heads/main "$other" "$second"
git commit -q --allow-empty -m 'Local work'
if ./publish-github.sh > rejected.log 2>&1; then
  echo 'A diverged remote was overwritten.' >&2
  exit 1
fi
grep -q 'rejected' rejected.log
[[ $(remote_head) == "$other" ]]
echo 'Publish checks passed'
