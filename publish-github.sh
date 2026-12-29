#!/usr/bin/env bash
# Check, commit and push release files, or create Bloom on first publication.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
root=$(pwd -P)
fail() { printf '%s\n' "$*" >&2; exit 1; }
usage() {
  echo 'Usage: ./publish-github.sh [--dry-run] [--committed-only] [--list] [--public | --private]'
  echo 'Existing checkout: check release changes, commit them and push main to origin.'
  echo '--committed-only pushes existing commits without including local edits.'
  echo 'New folder: create bloom under your active GitHub account (public by default).'
  echo '--dry-run checks the build and previews locally. --list prints the release file list.'
}

dry=false
committed_only=false
list=false
visibility=
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry=true ;;
    --committed-only) committed_only=true ;;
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
command -v node >/dev/null && node -e 'const [M,m]=process.versions.node.split(".").map(Number); if (M<22||(M===22&&m<13)) process.exit(1);' 2>/dev/null || fail 'Install Node.js 22.13 or newer first.'

# First release and later updates share the same release paths.
files=(
  .gitignore AGENTS.md README.md package.json tsconfig.json build.mjs build-manifest.json plan-html.mjs
  start.sh start-herdr.sh test-bloom.sh publish-github.sh fetch-prs.sh
  .agents/skills/herdr/SKILL.md
  src/*.{ts,tsx,css,mjs} server/*.mjs server/starters.json server/sakura.html scripts/*.mjs
  public/{index.html,bloom.js,bloom.css,icons.svg,icons-license.txt,project-plan.html,bloom-study.html}
  public/{app-access,desktop-styles,ten-steps,try-bloom,workspace-review}.html
  public/long-replies.{html,css,js} public/reading-{phone,wide,sakura}.jpg
  public/sample-{darkroom,moonrise,starfall,wayfarer}.jpg
  public/fonts/*.woff2 public/fonts/LICENSE.txt
  docs/design/desktop-styles.html docs/design/owner-access.html docs/mockups/themes.html
  docs/design/screens/owner/{allowed,login,reset-persona,restored-persona,security,setup-360,short,signed-out}.png
  docs/examples/{checklist,driftwood-bay,night-watch}.html
  docs/examples/{darkroom,moonrise,starfall,wayfarer}/{index.html,styles.css,app.js}
  docs/examples/freedoom/{index.html,style.css,app.js}
  scripts/seed-bloom-b.py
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

declare -A allowed_paths=()
for file in "${files[@]}"; do allowed_paths["$file"]=1; done
release_path() {
  # Deleted or renamed source files no longer appear in the shell globs.
  [[ -n ${allowed_paths[$1]:-} || $1 =~ ^(src/[^./][^/]*[.](tsx?|css|mjs)|(server|tests|scripts)/[^./][^/]*[.]mjs|docs/[^./][^/]*[.]md|public/fonts/[^./][^/]*[.]woff2)$ ]]
}

stage=$(mktemp -d "$root/.publish.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
existing=false
proposed=
changes=()
additions=()
if [[ -e .git || -L .git ]]; then
  existing=true
  [[ -z $visibility ]] || fail 'Visibility flags are for first publication only.'
  [[ $(git symbolic-ref -q HEAD) == refs/heads/main ]] || fail 'Switch to main before publishing.'
  head=$(git rev-parse --verify 'HEAD^{commit}') || fail 'Commit your work on main first.'
  destination=$(git remote get-url --push --all origin) || fail 'Configure origin before publishing.'
  [[ $destination != *$'\n'* ]] || fail 'Expected one push destination for origin.'
  [[ $(git config --bool --get remote.origin.mirror || true) != true ]] || fail 'Refusing a mirror push.'
  printf 'Checking local main (%s) for publication to origin/main\n' "$(git rev-parse --short "$head")"
  if $committed_only; then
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
  fi
  if ! $committed_only; then
    # Collect exact names only. Never stage the whole working directory.
    git diff --no-renames --name-only -z "$head" > "$stage/tracked"
    git ls-files --others --exclude-standard -z -- . ":(exclude)${stage##*/}" > "$stage/new"
    git diff --cached --no-renames --name-only -z "$head" > "$stage/staged"
    declare -A staged=()
    while IFS= read -r -d '' file; do staged["$file"]=1; done < "$stage/staged"
    for group in tracked new; do
      while IFS= read -r -d '' file; do
        release_path "$file" || continue
        if [[ -n ${staged[$file]:-} ]] && ! git --literal-pathspecs diff --quiet -- "$file"; then
          fail "Partially staged release file: $file. Finish staging it or use --committed-only."
        fi
        changes+=("$file")
        if [[ $group == new ]]; then additions+=("$file"); fi
      done < "$stage/$group"
    done
    if (( ${#changes[@]} )); then
      # Build the exact proposed tree without touching the user's index.
      export GIT_INDEX_FILE="$stage/index"
      git read-tree "$head"
      git --literal-pathspecs add -A -- "${changes[@]}"
      proposed=$(git write-tree)
      printf '%s\n' "$proposed" >> "$stage/trees"
      echo 'Release changes to commit:'
      git diff --cached --stat "$head"
      unset GIT_INDEX_FILE
    fi
  fi
  if [[ ! -s $stage/trees ]]; then
    echo 'No new commits or release changes selected since the last known origin/main.'
  fi
else
  if $committed_only; then fail '--committed-only needs an existing checkout.'; fi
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

# Verify the proposed tip even when there are no new commits.
if $existing; then
  tip=${proposed:-$head}
else
  tip=$(cat "$stage/trees")
fi
git ls-tree -r "$tip" > "$stage/tip"

# Check every outgoing tree, including merged commits and subsequently deleted files.
# Read immutable blobs once so local edits cannot mask a committed private file.
{
  cat "$stage/tip"
  while read -r tree; do
    git ls-tree -r "$tree"
  done < "$stage/trees"
} | LC_ALL=C sort -u > "$stage/entries"
mkdir "$stage/blobs"
while IFS=$'\t' read -r metadata file; do
  read -r mode _ oid <<< "$metadata"
  [[ $mode == 100644 || $mode == 100755 ]] || fail "Linked or unsupported release entry: $file"
  release_path "$file" || fail "Path outside the release list: $file"
  if [[ $file != *.png && $file != *.woff2 && ! -e $stage/blobs/$oid ]]; then
    git cat-file blob "$oid" > "$stage/blobs/$oid"
  fi
done < "$stage/entries"

node - "$stage" "$root" "$committed_only" <<'NODE'
const { existsSync, readFileSync } = require('node:fs');
const [stage, root, committedOnly] = process.argv.slice(2);
const { createHash } = require('node:crypto');
const files = new Map(readFileSync(stage + '/tip', 'utf8').trimEnd().split('\n').map(line => {
  const [meta, name] = line.split('\t');
  return [name, meta.split(' ')[2]];
}));
const blob = name => readFileSync(stage + '/blobs/' + files.get(name));
function fail(message) {
  console.error(message);
  process.exit(1);
}
function checkBuild() {
  if (committedOnly === 'true' && !files.has('build-manifest.json') &&
      files.has('build.mjs') && !blob('build.mjs').includes('build-manifest.json')) {
    console.log('Older committed build has no manifest. Only release privacy checks apply.');
    return;
  }
  for (const name of [
    'README.md', 'AGENTS.md', 'docs/HANDOFF.md', 'docs/ROADMAP.md', 'docs/design/language.md',
    'docs/APPLICATION-CONTROLS.md', 'docs/MENU-PARITY.md', 'server/starters.json',
    'server/index.mjs', 'server/core.mjs', 'public/index.html', 'start.sh', 'publish-github.sh',
  ]) {
    if (!files.has(name)) fail('Missing release file: ' + name);
  }
  if (!files.has('build-manifest.json')) fail('Missing build-manifest.json. Run npm run build before publishing.');
  const hashes = JSON.parse(blob('build-manifest.json'));
  const required = ['build.mjs', 'package.json', 'tsconfig.json', 'plan-html.mjs', 'server/plan.mjs',
    'docs/PROJECT-PLAN.md', 'src/main.tsx', 'public/project-plan.html', 'public/bloom.js', 'public/bloom.css'];
  const stale = new Set(required.filter(file => !Object.hasOwn(hashes, file)));
  for (const [file, digest] of Object.entries(hashes)) {
    if (!files.has(file) || createHash('sha256').update(blob(file)).digest('hex') !== digest)
      stale.add(file);
  }
  if (stale.size) fail('Stale build: ' + [...stale].join(', ') + '. Run npm run build and retry.');
  console.log('Verified the packaged client, project plan and handoff.');
}
checkBuild();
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
const absolute = /(?<![A-Za-z0-9_.-])\/(?:home|Users|mnt)\/[^\s"'`),:]+/;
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
  if (( ${#changes[@]} )); then
    [[ $(git symbolic-ref -q HEAD) == refs/heads/main && $(git rev-parse HEAD) == "$head" ]] ||
      fail 'Branch changed during checks. Run the script again.'
    # --only keeps unrelated staged files out of the commit and in the index.
    if (( ${#additions[@]} )); then
      git --literal-pathspecs add --intent-to-add -- "${additions[@]}"
    fi
    git --literal-pathspecs commit --only -m "Update Bloom ($(date -u '+%Y-%m-%d %H:%M UTC'))" -- "${changes[@]}"
    updated=$(git rev-parse HEAD)
    [[ $(git rev-parse "$updated^{tree}") == "$proposed" && $(git show -s --format=%P "$updated") == "$head" ]] ||
      fail 'The commit changed during publishing. Nothing pushed. Check git status and retry.'
    head=$updated
  fi
  # Pin the exact commit checked above, even if another process moves the branch.
  short=$(git rev-parse --short "$head")
  if ! git push --porcelain --no-follow-tags origin "$head:refs/heads/main" > "$stage/push"; then
    cat "$stage/push" >&2
    fail "Push failed. Commit $short is saved locally. Check the Git error above before retrying."
  fi
  if grep -q $'^=\t' "$stage/push"; then
    printf 'Already up to date. origin/main is at %s.\n' "$short"
  else
    printf 'Published %s to origin/main.\n' "$short"
  fi
  if [[ $destination =~ ^(https://github\.com/|git@github\.com:)([a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+)$ ]]; then
    printf 'https://github.com/%s/commit/%s\n' "${BASH_REMATCH[2]%.git}" "$head"
  fi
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
