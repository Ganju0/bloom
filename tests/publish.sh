#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
root=$(pwd -P)
bash -n publish-github.sh

list=$(./publish-github.sh --list)
grep -Fxq 'server/starters.json' <<<"$list"
grep -Fxq 'server/sakura.html' <<<"$list"
grep -Fxq 'public/bloom-study.html' <<<"$list"
grep -Fxq 'docs/design/owner-access.html' <<<"$list"
while read -r image; do
  grep -Fxq "docs/design/$image" <<<"$list"
done < <(grep -oE 'screens/owner/[a-z0-9-]+\.png' docs/design/owner-access.html)
for asset in public/long-replies.{js,html,css} public/reading-{phone,wide,sakura}.jpg; do
  grep -Fxq "$asset" <<<"$list"
done
for file in test-bloom.sh scripts/test-bloom.mjs server/device-diagnostics.mjs src/device-reports.ts tests/device-checks.mjs docs/HANDOFF.md build-manifest.json src/desktop-layout.mjs server/views.mjs src/live-view.tsx src/live-view.css tests/views.mjs tests/views.test.mjs; do
  grep -Fxq "$file" <<<"$list"
done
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
for leak in "file://$(printf '%s%s/%s' / home private)" "a,$(printf '%s%s/%s' / home private)" "a:$(printf '%s%s/%s' / Users private)"; do
  cp -p -- README.md "$tmp/README.md"
  printf '\n%s\n' "$leak" >>"$tmp/README.md"
  if "$tmp/publish-github.sh" --dry-run >/dev/null 2>&1; then
    echo "An absolute path variant was accepted: $leak" >&2
    exit 1
  fi
done
mkdir -p "$tmp/old-node"
cat > "$tmp/old-node/node" <<'MOCKNODE'
#!/usr/bin/env bash
exit 1
MOCKNODE
chmod +x "$tmp/old-node/node"
if PATH="$tmp/old-node:/usr/bin:/bin" "$tmp/publish-github.sh" --dry-run >/dev/null 2>&1; then
  echo 'publish-github.sh accepted an unsupported Node version.' >&2
  exit 1
fi
if PATH="$tmp/old-node:/usr/bin:/bin" "$tmp/start.sh" --help >/dev/null 2>&1; then
  echo 'start.sh accepted an unsupported Node version.' >&2
  exit 1
fi

cp -p -- README.md "$tmp/README.md"
cd "$tmp"
./publish-github.sh > initial.log 2>&1 || { cat initial.log; exit 1; }
remote_head() { git --git-dir="$TEST_REMOTE" rev-parse main; }
first=$(remote_head)
[[ $(git rev-list --count HEAD) == 1 && $(git rev-parse HEAD) == "$first" ]]
diff -u <(sort <<<"$list") <(git ls-files | sort)
# A subscriber can load the backend and read the plan without local user data.
git clone -q --no-local "$TEST_REMOTE" standalone
(
  cd standalone
  [[ ! -e data && ! -e node_modules && ! -e .commandcode ]]
  node --input-type=module <<'NODE'
import './server/index.mjs';
import {readPlan} from './server/plan.mjs';
import {documentHTML} from './plan-html.mjs';
import {readFileSync, statSync} from 'node:fs';
import {dirname, resolve, sep} from 'node:path';
import assert from 'node:assert/strict';
assert.equal(documentHTML(readPlan()), readFileSync('public/project-plan.html', 'utf8'));
for (const doc of ['README.md', 'AGENTS.md', 'docs/HANDOFF.md', 'docs/PROJECT-PLAN.md',
  'docs/ROADMAP.md', 'docs/design/language.md', 'docs/MENU-PARITY.md', 'docs/APPLICATION-CONTROLS.md']) {
  for (const [, href] of readFileSync(doc, 'utf8').matchAll(/\]\(([^)]+)\)/g)) {
    if (/^(https?:|#)/.test(href)) continue;
    const target = resolve(dirname(doc), href.split('#')[0]);
    assert.ok(target.startsWith(process.cwd() + sep) && statSync(target, {throwIfNoEntry:false})?.isFile(),
      'Missing link in ' + doc + ': ' + href);
  }
}
NODE
)
for changed in docs/PROJECT-PLAN.md src/live-view.tsx server/app-tools.mjs public/bloom.css public/bloom.js public/project-plan.html; do
  printf '\n' >> "$changed"
  if ./publish-github.sh --dry-run > rejected.log 2>&1; then exit 1; fi
  grep -Fq "Stale build: $changed" rejected.log
  [[ $(git rev-parse HEAD) == "$first" && $(remote_head) == "$first" ]]
  git restore --worktree -- "$changed"
done
rm docs/HANDOFF.md
if ./publish-github.sh > rejected.log 2>&1; then exit 1; fi
grep -Fq 'Missing release file: docs/HANDOFF.md' rejected.log
./publish-github.sh --committed-only --dry-run > committed.log
grep -q 'Verified the packaged client' committed.log
git restore --worktree -- docs/HANDOFF.md
# Later runs must never create a repository or ask GitHub CLI to log in.
printf '#!/bin/sh\nexit 99\n' > bin/gh
printf '\nSecond release\n' >> README.md
git commit -qm 'Second release' -- README.md
second=$(git rev-parse HEAD)
printf '\nStaged locally\n' >> README.md
git add README.md
printf '\nStill editing\n' >> README.md
index=$(git write-tree)
if ./publish-github.sh > rejected.log 2>&1; then exit 1; fi
grep -q 'Partially staged' rejected.log
[[ $(git write-tree) == "$index" && $(remote_head) == "$first" ]]
out=$(./publish-github.sh --committed-only --dry-run)
grep -q 'Second release' <<<"$out"
grep -q 'Uncommitted changes stay local' <<<"$out"
[[ $(remote_head) == "$first" ]]
./publish-github.sh --committed-only > push.log 2>&1 || { cat push.log; exit 1; }
[[ $(remote_head) == "$second" && $(git write-tree) == "$index" ]]
grep -Fq "Published $(git rev-parse --short HEAD) to origin/main." push.log
# Git rewrites this fixture to a file URL. Only real GitHub destinations get commit links.
if grep -q '^https://github.com/' push.log; then exit 1; fi
grep -q 'Still editing' README.md
[[ $(git rev-parse HEAD^) == "$first" ]]
git restore --staged --worktree -- README.md
./publish-github.sh --dry-run | grep 'No new commits' >/dev/null

# One command handles tracked edits, additions and deletions. Leave unrelated
# files and the user's other staged work exactly where they were.
mkdir -p .commandcode data
echo local > .commandcode/settings.json
echo local > .aider.chat.history.md
echo local > .aider.conf.yml
echo private > data/notes.db
echo scratch > scratch.txt
git add scratch.txt
echo 'New release' >> README.md
git add README.md
echo 'export const value = 1;' > server/new-file.mjs
echo 'export const layout = {};' > src/new-layout.mjs
rm tests/compare.mjs
index=$(git write-tree)
out=$(./publish-github.sh --dry-run)
if grep -q 'No new commits' <<<"$out"; then exit 1; fi
grep -q 'src/new-layout.mjs' <<<"$out"
grep -q 'server/new-file.mjs' <<<"$out"
grep -q 'tests/compare.mjs' <<<"$out"
[[ $(git write-tree) == "$index" && $(remote_head) == "$second" && $(git rev-parse HEAD) == "$second" ]]
printf '\n%s%s/%s\n' / home private >>server/new-file.mjs
if ./publish-github.sh > rejected.log 2>&1; then exit 1; fi
grep -q 'Absolute home path' rejected.log
[[ $(git write-tree) == "$index" && $(git rev-parse HEAD) == "$second" && $(remote_head) == "$second" ]]
echo 'export const value = 1;' > server/new-file.mjs
./publish-github.sh > push.log 2>&1 || { cat push.log; exit 1; }
[[ $(git rev-parse HEAD^) == "$second" ]]
second=$(remote_head)
[[ $(git rev-parse HEAD) == "$second" ]]
diff -u <(printf '%s\n' README.md server/new-file.mjs src/new-layout.mjs tests/compare.mjs) <(git diff --name-only HEAD^ HEAD)
[[ $(git diff --cached --name-only) == scratch.txt && $(git show :scratch.txt) == scratch ]]
[[ -f .commandcode/settings.json && -f data/notes.db && -f .aider.chat.history.md ]]
# Private absolute paths remain forbidden in client modules and tests.
for path in src/new-layout.mjs tests/diagnostics.test.mjs; do
  printf '\n%s%s/%s\n' / home private >> "$path"
  if ./publish-github.sh --dry-run > rejected.log 2>&1; then exit 1; fi
  grep -Fq "Absolute home path appears in $path" rejected.log
  git restore --worktree -- "$path"
done
git restore --staged -- scratch.txt
./publish-github.sh > push.log 2>&1
grep -Fq "Already up to date. origin/main is at $(git rev-parse --short HEAD)." push.log
[[ $(git rev-parse HEAD) == "$second" && $(remote_head) == "$second" ]]

# A failed push leaves the checked commit ready for a retry.
printf '#!/bin/sh\nexit 1\n' > "$TEST_REMOTE/hooks/pre-receive"
chmod +x "$TEST_REMOTE/hooks/pre-receive"
echo 'Retry fixture' >> README.md
if ./publish-github.sh > rejected.log 2>&1; then exit 1; fi
grep -Fq "Push failed. Commit $(git rev-parse --short HEAD) is saved locally." rejected.log
if grep -q '^Published ' rejected.log; then exit 1; fi
retry=$(git rev-parse HEAD)
[[ $(git rev-parse HEAD^) == "$second" && $(remote_head) == "$second" ]]
rm "$TEST_REMOTE/hooks/pre-receive"
./publish-github.sh > push.log 2>&1 || { cat push.log; exit 1; }
[[ $(remote_head) == "$retry" && $(git rev-parse HEAD) == "$retry" ]]
second=$retry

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
