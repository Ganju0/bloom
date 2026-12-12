#!/usr/bin/env bash
# Publish this directory as a new, independent GitHub repository.
# Only the files listed below leave the machine. Nothing under data/ or node_modules/ is staged.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
root=$(pwd -P)
fail() { printf '%s\n' "$*" >&2; exit 1; }
usage() {
  echo 'Usage: ./publish-github.sh [--dry-run] [--list] [--public | --private]'
  echo 'Creates a new repository named bloom under your active github.com account. Defaults to public.'
}

dry=false
list=false
visibility=--public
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
if ! $dry && ! $list && [[ -e .git || -L .git ]]; then
  fail 'This directory already has Git metadata. For an existing checkout, use git status and git push.'
fi
command -v git >/dev/null || fail 'Install Git first.'
if ! command -v node >/dev/null; then
  export PATH="$HOME/.local/share/pi-node/current/bin:$PATH"
fi
command -v node >/dev/null || fail 'Install Node.js 22.13 or newer first.'

# Never stage the whole working tree or import existing history.
files=(
  .gitignore AGENTS.md README.md package.json tsconfig.json build.mjs plan-html.mjs
  start.sh start-herdr.sh publish-github.sh
  .agents/skills/herdr/SKILL.md
  src/*.{ts,tsx,css} server/*.mjs server/starters.json
  public/{index.html,bloom.js,bloom.css,icons.svg,icons-license.txt,project-plan.html}
  tests/*.mjs tests/herdr.sh tests/publish.sh
  docs/*.md docs/design/language.md
  docs/design/screens/{contents,docked,editor,feedback,home,home-half,model-stats,plan,plan-desktop,recents,stats,tree}.png
)
for dir in .agents .agents/skills .agents/skills/herdr src server public tests docs docs/design docs/design/screens; do
  [[ -d "$dir" && ! -L "$dir" ]] || fail "Missing or linked directory: $dir"
done
for file in "${files[@]}"; do
  [[ -f "$file" && ! -L "$file" ]] || fail "Missing or linked file: $file"
done
if $list; then
  printf '%s\n' "${files[@]}"
  exit 0
fi

stage=$(mktemp -d "$root/.publish.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
for file in "${files[@]}"; do
  mkdir -p -- "$stage/$(dirname -- "$file")"
  cp -p -- "$file" "$stage/$file"
done

cd -- "$stage"
node -e '
  const ids = require("./server/starters.json").map(p => p.source).sort();
  if (JSON.stringify(ids) !== JSON.stringify(["pi","sakura"])) {
    throw Error("Only the Pi and Sakura starters may be published.");
  }'

git init -q -b main
git add -f -- "${files[@]}"
# Reject private character names from the ignored snapshot and absolute home paths.
node - <<'NODE'
const { existsSync, readFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const allowed = new Set(['sakura', 'pi']);
const terms = new Set();
const snapshot = '../data/openbloom.json';
if (existsSync(snapshot)) {
  for (const entry of JSON.parse(readFileSync(snapshot, 'utf8'))) {
    if (allowed.has(entry.source)) continue;
    for (const term of [entry.source, entry.card?.name]) {
      if (typeof term === 'string' && term.length >= 3) terms.add(term);
    }
  }
}
const escape = (term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const names = [...terms].map((term) => ({
  term,
  test: new RegExp('(?<![\\p{L}\\p{N}])' + escape(term) + '(?![\\p{L}\\p{N}])', 'iu'),
}));
const absolute = /(?:^|[\s"'`(=])\/(?:home|Users|mnt)\/[^\s"'`)]+/;
for (const file of files) {
  if (/\.(png|jpe?g|gif|ico|woff2?)$/i.test(file)) continue;
  const text = readFileSync(file, 'utf8');
  for (const { term, test } of names) {
    if (test.test(text)) {
      console.error(`Private character name "${term}" appears in ${file}.`);
      process.exit(1);
    }
  }
  if (absolute.test(text)) {
    console.error(`Absolute home path appears in ${file}.`);
    process.exit(1);
  }
}
NODE

printf 'Initial files for bloom (%s)\n' "${visibility#--}"
git diff --cached --stat
if $dry; then
  echo 'Dry run complete. No changes to your checkout or GitHub.'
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
git push --set-upstream origin main || fail "Created $repo. Retry from $root with git push -u origin main."
printf 'Published https://github.com/%s\n' "$repo"
