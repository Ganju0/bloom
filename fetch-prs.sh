#!/usr/bin/env bash
# Fetch Bloom pull requests for offline review. No checkout, merge, or push.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
umask 077
git remote get-url origin >/dev/null
mkdir -p data/pr-review
out=$(mktemp -d data/pr-review/run.XXXXXXXX)
trap 'rm -rf -- "$out"' EXIT

# The head refs are available via Git even when the GitHub API is offline.
if ! command -v jq >/dev/null || ! command -v gh >/dev/null ||
   ! gh api --paginate 'repos/{owner}/{repo}/pulls?state=open&per_page=100' >"$out/pages.json"; then
  echo 'GitHub metadata unavailable. Fetching all visible PR heads, including closed PRs.' >&2
  git fetch --atomic --no-tags --no-recurse-submodules --no-write-fetch-head --refmap='' origin \
    '+refs/pull/*/head:refs/remotes/origin/pr/*'
  git for-each-ref --format='%(refname:short) %(objectname:short) %(subject)' refs/remotes/origin/pr/
  echo 'For descriptions and diffs, check gh auth status and jq, then rerun.'
  exit 0
fi

jq -s '[.[][] | {number,title,url:.html_url,author:.user.login,draft,body,
  base:.base.ref,base_sha:.base.sha,head:.head.ref,head_sha:.head.sha}] | sort_by(.number)' \
  "$out/pages.json" >"$out/open.json"
rm -- "$out/pages.json"
jq -r '.[] | [.number,.base,.base_sha,.head_sha] | @tsv' "$out/open.json" >"$out/refs.tsv"

specs=()
while IFS=$'\t' read -r n base base_sha head_sha; do
  [[ $n =~ ^[0-9]+$ ]] && git check-ref-format "refs/heads/$base" || exit 1
  specs+=("+refs/pull/$n/head:refs/remotes/origin/pr/$n" "+refs/heads/$base:refs/bloom/pr-base/$n")
done <"$out/refs.tsv"

if (( ${#specs[@]} )); then
  git fetch --atomic --no-tags --no-recurse-submodules --no-write-fetch-head --refmap='' origin "${specs[@]}"
fi

while IFS=$'\t' read -r n base base_sha head_sha; do
  if [[ $(git rev-parse "refs/remotes/origin/pr/$n") != "$head_sha" ||
        $(git rev-parse "refs/bloom/pr-base/$n") != "$base_sha" ]]; then
    echo "PR #$n or its base changed during fetch. Rerun ./fetch-prs.sh." >&2
    exit 1
  fi
  git diff --no-ext-diff --no-textconv --name-only --no-renames -z "$base_sha...$head_sha" >"$out/$n.paths"
  git diff --no-ext-diff --no-textconv --stat "$base_sha...$head_sha" >"$out/$n.stat"
  git diff --no-ext-diff --no-textconv "$base_sha...$head_sha" >"$out/$n.diff"
done <"$out/refs.tsv"

# Issues often carry device bug reports without a corresponding pull request.
# Their text stays in ignored data. A repository with issues disabled can still fetch PRs.
if gh api --paginate 'repos/{owner}/{repo}/issues?state=open&per_page=100' >"$out/issue-pages.json" &&
   jq -s '[.[][] | select(has("pull_request") | not) | {number,title,url:.html_url,body,updated_at}] | sort_by(.number)' \
     "$out/issue-pages.json" >"$out/issues.json"; then
  jq -r '"\(length) open issue(s)"' "$out/issues.json"
else
  rm -f -- "$out/issues.json"
  echo 'Issue metadata unavailable. Continuing the PR review.' >&2
fi
rm -f -- "$out/issue-pages.json"

printf '%s\n' "$out" >"$out/latest.txt"
mv -- "$out/latest.txt" data/pr-review/latest.txt
trap - EXIT
jq -r '"\(length) open pull request(s)", (.[] | "#\(.number)  \(.title)  → \(.base)  [origin/pr/\(.number)]")' "$out/open.json"
echo "Descriptions, stats and diffs saved in $out"

if ! command -v node >/dev/null && [[ -x "$HOME/.local/share/pi-node/current/bin/node" ]]; then
  export PATH="$HOME/.local/share/pi-node/current/bin:$PATH"
fi
if ! node server/pr-report.mjs "$out"; then
  echo 'The fetch succeeded, but the Project Plan summary could not be updated.' >&2
fi
