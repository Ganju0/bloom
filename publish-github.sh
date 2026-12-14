#!/usr/bin/env bash
# Push committed main, or create a standalone Bloom repository on first publication.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
root=$(pwd -P)
fail() { printf '%s\n' "$*" >&2; exit 1; }
usage() {
  echo 'Usage: ./publish-github.sh [--dry-run] [--list] [--public | --private]'
  echo 'Existing checkout: push committed main to origin. Local edits stay untouched.'
  echo 'New folder: create bloom under your active GitHub account (public by default).'
  echo '--dry-run previews locally. --list prints the release file list.'
}

dry=false
list=false
visibility=
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry=true ;;
    --list) list=true ;;
    --private|--public) visibility=$arg ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
command -v git >/dev/null || fail 'Install Git first.'
if ! command -v node >/dev/null; then
  export PATH="$HOME/.local/share/pi-node/current/bin:$PATH"
fi
command -v node >/dev/null || fail 'Install Node.js 22.13 or newer first.'

# First release and later updates share the same release paths.
files=(
  .gitignore AGENTS.md README.md package.json tsconfig.json build.mjs plan-html.mjs
  start.sh start-herdr.sh publish-github.sh fetch-prs.sh
  .agents/skills/herdr/SKILL.md
  src/*.{ts,tsx,css} server/*.mjs server/starters.json scripts/*.mjs
  public/{index.html,bloom.js,bloom.css,icons.svg,icons-license.txt,project-plan.html}
  public/fonts/*.woff2 public/fonts/LICENSE.txt
  tests/*.mjs tests/herdr.sh tests/publish.sh
  docs/*.md docs/design/language.md
  docs/design/screens/{tuning-before,tuning-quick,tuning-order,tuning-template,tuning-extras,tuning-json}.png
  docs/design/screens/{stopped-before,stopped-prompt,stopped-answer,interrupted-answer}.png
  docs/design/screens/{keyboard-before,keyboard-after,draft-restored}.png
  docs/design/screens/{branch-prompt,branch-star,chat-title,summary-applied,summary-preview,summary-source,tree-named}.png
  docs/design/screens/{chat-menu,context-auto,context-edit,context-preview,context-warning,home-scroll,message-markers,message-version,model-favorites,run-settings,switch-model,tree-backup}.png
  docs/design/screens/{contents,docked,editor,feedback,home,home-half,model-stats,plan,plan-desktop,recents,stats,tree}.png
)
if $list; then
  printf '%s\n' "${files[@]}"
  exit 0
fi

stage=$(mktemp -d "$root/.publish.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
existing=false
if [[ -e .git || -L .git ]]; then
  existing=true
  [[ -z $visibility ]] || fail 'Visibility flags are for first publication only.'
  [[ $(git symbolic-ref -q HEAD) == refs/heads/main ]] || fail 'Switch to main before publishing.'
  head=$(git rev-parse --verify 'HEAD^{commit}') || fail 'Commit your work on main first.'
  destination=$(git remote get-url --push --all origin) || fail 'Configure origin before publishing.'
  [[ $destination != *$'\n'* ]] || fail 'Expected one push destination for origin.'
  [[ $(git config --bool --get remote.origin.mirror || true) != true ]] || fail 'Refusing a mirror push.'
  printf 'Push main to origin (%s)\n' "$(git rev-parse --short "$head")"
  if [[ -n $(git status --porcelain --untracked-files=normal -- . ":(exclude)${stage##*/}") ]]; then
    echo 'Uncommitted changes stay local. Only existing commits will be pushed.'
  fi
  range=$head
  if base=$(git rev-parse --verify -q refs/remotes/origin/main); then
    range="$base..$head"
  fi
  git rev-list "$range" > "$stage/trees"
  if [[ -s $stage/trees ]]; then
    printf 'Outgoing commits: %s\n' "$(wc -l < "$stage/trees")"
    git log --oneline "$range"
  else
    echo 'No new commits relative to the last known origin/main.'
  fi
else
  if [[ -z $visibility ]]; then visibility=--public; fi
  for dir in .agents .agents/skills .agents/skills/herdr src server public public/fonts tests docs docs/design docs/design/screens; do
    [[ -d "$dir" && ! -L "$dir" ]] || fail "Missing or linked directory: $dir"
  done
  for file in "${files[@]}"; do
    [[ -f "$file" && ! -L "$file" ]] || fail "Missing or linked file: $file"
    mkdir -p -- "$stage/$(dirname -- "$file")"
    cp -p -- "$file" "$stage/$file"
  done
  cd -- "$stage"
  git init -q -b main
  git add -f -- "${files[@]}"
  git write-tree > "$stage/trees"
  printf 'Initial files for bloom (%s)\n' "${visibility#--}"
  git diff --cached --stat
fi

# Check every outgoing tree, including merged commits and subsequently deleted files.
# Read immutable blobs once so local edits cannot mask a committed private file.
declare -A allowed_paths=()
for file in "${files[@]}"; do allowed_paths["$file"]=1; done
while read -r tree; do
  git ls-tree -r "$tree"
done < "$stage/trees" | LC_ALL=C sort -u > "$stage/entries"
mkdir "$stage/blobs"
while IFS=$'\t' read -r metadata file; do
  read -r mode _ oid <<< "$metadata"
  [[ $mode == 100644 || $mode == 100755 ]] || fail "Linked or unsupported release entry: $file"
  # Source files from earlier commits may already have been renamed locally.
  if [[ -z ${allowed_paths[$file]:-} && ! $file =~ ^(src/[^./][^/]*[.](tsx?|css)|(server|tests)/[^./][^/]*[.]mjs|docs/[^./][^/]*[.]md)$ ]]; then
    fail "Path outside the release list: $file"
  fi
  if [[ $file != *.png && $file != *.woff2 && ! -e $stage/blobs/$oid ]]; then
    git cat-file blob "$oid" > "$stage/blobs/$oid"
  fi
done < "$stage/entries"

node - "$stage" "$root" <<'NODE'
const { existsSync, readFileSync } = require('node:fs');
const [stage, root] = process.argv.slice(2);
const allowed = new Set(['sakura', 'pi']);
const terms = new Set();
const snapshot = root + '/data/openbloom.json';
if (existsSync(snapshot)) {
  for (const entry of JSON.parse(readFileSync(snapshot, 'utf8'))) {
    if (allowed.has(entry.source)) continue;
    for (const term of [entry.source, entry.card?.name]) {
      if (typeof term === 'string' && term.length >= 3) terms.add(term);
    }
  }
}
const escape = (term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const names = [...terms].map((term) =>
  new RegExp('(?<![\\p{L}\\p{N}])' + escape(term) + '(?![\\p{L}\\p{N}])', 'iu'),
);
const absolute = /(?:^|[\s"'`(=])\/(?:home|Users|mnt)\/[^\s"'`)]+/;
for (const entry of readFileSync(stage + '/entries', 'utf8').split('\n')) {
  if (!entry) continue;
  const [metadata, file] = entry.split('\t');
  if (file.endsWith('.png') || file.endsWith('.woff2')) continue;
  const text = readFileSync(stage + '/blobs/' + metadata.split(' ')[2], 'utf8');
  if (file === 'server/starters.json') {
    const ids = JSON.parse(text).map(p => p.source).sort();
    if (JSON.stringify(ids) !== JSON.stringify(['pi', 'sakura']))
      throw Error('Only the Pi and Sakura starters may be published.');
  }
  for (const test of names) {
    if (test.test(text)) {
      console.error(`Private character name appears in ${file}.`);
      process.exit(1);
    }
  }
  if (absolute.test(text)) {
    console.error(`Absolute home path appears in ${file}.`);
    process.exit(1);
  }
}
NODE
if $dry; then
  echo 'Dry run complete. No changes to your checkout or GitHub.'
  exit 0
fi

if $existing; then
  # Pin the exact commit checked above, even if another process moves the branch.
  git push --no-follow-tags origin "$head:refs/heads/main"
  exit 0
fi

command -v gh >/dev/null || fail 'Install GitHub CLI (gh) first.'
export GH_HOST=github.com
if ! gh auth status --hostname github.com --active >/dev/null 2>&1; then
  gh auth login --hostname github.com --git-protocol https --web
fi
identity=$(gh api user --jq '[.login, .id] | @tsv')
IFS=$'\t' read -r owner account_id <<< "$identity"
[[ $owner =~ ^[A-Za-z0-9-]+$ && $account_id =~ ^[0-9]+$ ]] || fail 'Could not identify your GitHub account.'
repo="$owner/bloom"
git config user.name "$owner"
git config user.email "$account_id+$owner@users.noreply.github.com"
git config credential.https://github.com.helper ''
git config --add credential.https://github.com.helper '!gh auth git-credential'
git commit -q -m 'Initial Bloom release'
git remote add origin "https://github.com/$repo.git"

# Create must succeed before we install Git metadata or attempt any push.
printf 'Creating %s (%s)\n' "$repo" "${visibility#--}"
gh repo create "$visibility" "$repo" || fail 'Creation failed. No push attempted. Check the account, name and permissions.'
mv -T -- "$stage/.git" "$root/.git"
cd -- "$root"
git push --set-upstream origin main || fail "Created $repo. Retry from $root with ./publish-github.sh."
printf 'Published https://github.com/%s\n' "$repo"
