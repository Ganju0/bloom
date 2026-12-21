# Bloom integration audit for PRs #7–37

**Assignment for the next model · 19 December 2026**

Audit the merged application. Find out which features work together, which controls give the owner a false impression, and what could cause data loss or unintended model calls. Deliver a prioritized report with reproducible evidence. Start the work immediately and continue through the independent checks if one fails. No previous conversation is needed.

**Scope** — Review and report only. Write `docs/INTEGRATION-FINDINGS.md` and return a short owner summary. Keep temporary probes, logs and screenshots outside the checkout. Leave tracked product code, generated assets, user edits, Git history and live services untouched. Do not push, open PRs, publish, trigger paid requests or change the running model. Separate follow-up fixes from this audit.

## 1. Establish the baseline

Bloom is a single-owner, phone-first browser OS for character and game chats, model testing and creative apps. The owner wants AI to see specific information, perform specific actions and respond to permitted events. The central question is whether the backend enforces what the UI promises.

- Work at the Bloom repository root, called `bloom-a` on the original host. If this brief arrived separately, use the supplied checkout of `Ganju0/bloom`. Read `AGENTS.md`, `docs/HANDOFF.md`, `docs/design/language.md`, `docs/PROJECT-PLAN.md`, `docs/MENU-PARITY.md`, `docs/APPLICATION-CONTROLS.md` and `docs/ROADMAP.md`. Read long documents by relevant section. In the plan, distinguish **Today** from **Next** and preserve topic IDs. The original implementation and sibling repositories are unnecessary.
- Run `git status -sb`, `git rev-parse HEAD` and `npm run plan:comments`. Keep feedback private. The last reviewed base was `e467b7e`, with 31 merges and two reconciliation commits through `9f16ce5`. Audit the current checkout, including later fixes. If history is available, use `git log --first-parent --oneline e467b7e..HEAD` and `git diff --stat e467b7e HEAD`. If shallow, record that and proceed. Never reset or pull over user work.
- Use synthetic cards, notes, workflows and endpoints. Never copy the owner's database, credentials, actual chats, Ovis transcripts or imported artwork. Do not operate Herdr panes, terminals or the live installation. Ordinary characters, the Assistant preset and the Pi starter have no operator privileges.
- Use Node 22.13+, OpenSSL and Playwright Firefox. For a clean test copy, run the commands below from the repo root in Bash. If uncommitted changes affect behavior, list them as outside this HEAD snapshot. The copied tree has no Git metadata, so inspect history and run the publisher dry run in the original checkout. If dependencies already exist, copying them avoids a network install. Otherwise use `npm install` and `npx playwright install firefox` in the disposable checkout as needed.

```bash
repo=$PWD
work=$(mktemp -d)
mkdir "$work/src"
git archive HEAD | tar -x -C "$work/src"
if [ -d node_modules ]; then cp -a node_modules "$work/src/"; fi
cd "$work/src"
export BLOOM_A_DATA="$work/data"
unset BLOOM_A_IMPORT_LOCAL
cp build-manifest.json "$work/committed-manifest.json"
npm run build
diff -u "$work/committed-manifest.json" build-manifest.json
npm run check
npm test
node --test --experimental-test-isolation=none tests/*.test.mjs >"$work/suite.log" 2>&1
grep -E '^not ok|^# (tests|pass|fail|skipped)' "$work/suite.log"
```

Record each result independently. A matching manifest shows build consistency. The second test invocation gives individual test counts. The merge notes report 239 passes. A restricted rerun got 238 passes and one Canvas Vault HTTP listener failure with `EPERM`. A denied socket is an environment limitation. Recheck on a suitable host instead of disabling assertions. Run `npm run test:reconnect` only where the temporary LAN test listener is allowed.

## 2. Reproduce the high-priority findings first

These observations apply to `9f16ce5`. Retest before counting them as current defects.

### A. Does Pause actually stop a tool?

Trace `src/apps-manager.tsx` → `appPause` in `server/core.mjs` → `server/installed-apps.mjs`. Follow the state into `server/prompt.mjs`, `server/app-access.mjs`, dispatch, final writes and `server/activity.mjs`. The catalog previously showed Notes as paused while the model could still read an already authorized note. Explicit revocation did remove access. Test both separately.

Run this from the disposable repo root. It uses the project's fake provider and a temporary SQLite database. The output contains booleans only.

```bash
node --input-type=module <<'NODE'
import { fixture, call, tools, reply, results } from './tests/app-fixture.mjs';
let cleanup;
const f = await fixture({after: fn => { cleanup = fn; }});
const id = 'builtin-notes-tools';
async function check(step) {
  const from = f.requests.length;
  const preview = await f.act('inspect', f.prompt());
  f.script(body => {
    const offered = body.tools?.some(t => t.function.name === 'notes_list');
    const r = results(body);
    if (!r.length && offered) return tools(call('notes_list', {query:'gate'}, 'list'));
    if (r.length === 1 && r[0]?.notes?.length) {
      const {id, revision} = r[0].notes[0];
      return tools(call('notes_read', {id, revision}, 'read'));
    }
    return reply;
  });
  await f.send();
  await f.done();
  const sent = f.requests.slice(from);
  console.log(step, {
    paused: f.core().state().installedApps.find(a => a.id === id)?.paused,
    preview: !!preview.notesEnabled,
    offered: !!sent[0]?.tools?.some(t => t.function.name === 'notes_read'),
    received: sent.some(body => JSON.stringify(results(body)).includes('Moon gate')),
  });
}
try {
  await check('off');
  await f.grant('chat');
  await check('granted');
  await f.act('appPause', {id, paused:true});
  await check('paused');
  await f.act('appPause', {id, paused:false});
  await check('resumed');
  await f.grant('off', []);
  await check('revoked');
} finally { await cleanup(); }
NODE
```

The granted control must succeed. Off and revoked must withhold the tool and note. A paused lookup should not run. If pause is intended to affect a narrower scope, cite the exact UI promise and record the mismatch. Never equate hiding an icon with revoking permission. Repeat applicable checks for character edits, memory, media and Live views. Test a queued request, a grant change during generation, restart and a second client. Check that revocation prevents future reads and stale writes. Previously shared information cannot be recalled.

### B. Are rules and installed apps actually connected?

Search for `eventRuleCreate`, `eventRuleFire`, `eventRules.fire`, `appInstall` and `appPause` across `src`, `server` and `tests`. Compare `server/event-rules.mjs` with `server/installed-apps.mjs`. Determine whether the installed tool's displayed rules are executable records. Trace an ordinary chat phrase, timer and app event from a real producer to a recorded effect. Calling the fire action manually proves only the dispatcher.

Use a synthetic phrase that should create one local note. Count effects and provider requests. Repeat on preview, send, edit, retry, branch switch, reload, pause and Stop. Check cooldown, budget, duplicate delivery and room isolation. Document missing authoring UI, timer scheduling, event sources or owner-visible receipts individually. Treat unimplemented automatic model follow-ups as deferred unless explicitly promised.

### C. How capable is the popup assistant?

Trace Ask / Alt+K from `src/popup-assistant.tsx` through `assistantAsk` to `server/assistant-help.mjs`. Try a known topic, a paraphrase, recent actions, a settings change and a request for chat history. Change its name and instructions. Check which settings affect the answer, whether a provider is called and exactly what information is read. Distinguish local help and recent action summaries from model-powered assistance, cross-app actions and history editing. Keep the one-time Live view model helper separate.

### D. Can the current build be published?

In the original checkout run only `(cd "$repo" && ./publish-github.sh --dry-run)` and compare tracked paths with `(cd "$repo" && LC_ALL=C comm -3 <(git ls-files | LC_ALL=C sort) <(./publish-github.sh --list | LC_ALL=C sort))` under Bash. In the disposable copy use `bash tests/publish.sh`, which uses a simulated GitHub CLI and local bare remote. No real pushes.

At the baseline, `src/desktop-layout.mjs` was tracked and used by the bundle but absent from the publish list. A temporary experiment including that file exposed another blocker. The privacy check flags synthetic absolute paths in `tests/diagnostics.test.mjs`. Check `tests/diagnostics.mjs` too. Distinguish fixture data from real leaks. Recommend a narrow fix that preserves the redaction assertions and outgoing-history checks. Require a fresh clone, matching build, both starters only, and exclusion of local reports, keys, cards and databases.

### E. Does a helper update preserve the phone layout?

Run `CHECK_VIEWS=1 npm run test:browser` and repeat with `VIEW_MOUSE=1` also set. At the baseline, `tests/views.mjs` expected scrollTop 80 and observed 238 after the one-control update. The destination field remained focused. Record scroll position, visible anchor, focus, keyboard/viewport size and field bounds before dispatch, before response and after layout settles. Distinguish browser focus scrolling, a remount, layout shift and test timing. Check `src/live-view.tsx` and `src/chat.tsx`. Preserve the helper’s payload isolation, draft, selected branch and cancellation checks. Do not weaken the assertion to obtain a pass.

## 3. Cover the whole merge batch

For each group, trace the owner action through UI state, request, server checks, storage, reload and second client where relevant. Check the data actually sent and displayed, including failures. Cite the first point where behavior diverges. A green unit test for one layer cannot establish end-to-end behavior.

| PRs | Integration journey | What to verify |
| --- | --- | --- |
| #7, #8, #21, #28, #29 | Permissions, helper, installed apps, rules, popup | Run A–C and E. Compare the permission display, active grant, offered tools, provider payload, effects and redacted Activity. A tool result must stay bound to its original chat and branch. |
| #9, #20, #22, #37 | Media diagnostics, thumbnails, range reads, partial recovery | Simulate one saved output followed by a failure or Stop. Restart. Check Queue, Gallery and original chat agree. Verify no duplicate download or generation, a new seek works, and owner-approved diagnostics for one failed job exclude paths and secrets. |
| #10, #33 | Canvas, HTML Vault and tree backups | Save, fork, change one copy, restore a version, send one approved result and reload. Verify branch isolation, no duplicate turn and private saves outside prompts. Distinguish Vault rollback, backup restoration and character Trash. Confirm the backup picker stays separate from generation history. |
| #11, #12, #15, #25, #27 | Context editing, split cursors, macros, paging and rules | Open divergent branches of one long chat. Pin, reorder, override a role, add a conditional rule and a dice macro. Compare Inspect to the captured request. Check page boundaries, stable recorded rolls, sibling isolation and remembered descendants after reload. |
| #13, #17, #19 | Appearance, wallpaper crop, effects and desktop grid | Switch rooms and displays. Check crop/fit, reduced motion, contrast, keyboard clearance, app switching, four-window focus and attached menus. Check touchscreen scrolling over list items. |
| #14, #16, #34 | Connection editing, sampler constraints and model stars | Use delayed refreshes and two clients. Check the last star choice, exact connection identity, model capability filtering and actual outgoing settings. Overlap comparisons across chats. Verify ready-base grouping, same seed per round, Stop, preserved results and later model additions. |
| #18, #23, #24, #26, #30 | Card versions, history preview, CHARX, Trash and V3 assets | Round-trip synthetic artwork and metadata. Compare revisions, restore, trash and recover. Try a competing edit on another client. Check active grants and pending approvals against the documented restore policy. Verify room and chat identity. |
| #31, #35 | Transcript preview and selected-path export | Cancel before import and inspect network traffic. Confirm just the selected path imports. Test a malformed path. Export after a branch change. Check omitted siblings, private reasoning, attachments and app state. |
| #32, #36 | Memory conflicts and Notes drafts | Edit the same memory in two sessions and attempt a stale save and delete. Keep different unsaved notes in two rooms and tabs, then reload. Verify drafts do not leak to the other client, saved note, provider or another room. |

### Browser checks

Use the disposable copy. Run one scenario per invocation. Start with the default, Plan and the high-priority checks, then cover the remaining groups. Run in Bash without fail-fast mode so one failure does not end the loop. The runner chooses one matching scenario. Confirm the expected scenario actually ran in its log. Avoid `CHECK_OPENBLOOM`, which requires a private import.

```bash
npm run test:browser
CHECK_PLAN=1 npm run test:browser
CHECK_VIEWS=1 VIEW_MOUSE=1 npm run test:browser
for name in APPS ACCESS ACTIVITY VIEWS POPUP CANVAS CANVAS_VAULT BACKUP \
  DIAGNOSTICS COMFY OUTPUTS CONTEXT BRANCHES PROMPT PAGES THEME ATMOSPHERE \
  GRID MENUS CONNECTIONS PROVIDERS SAMPLERS FAVORITES COMPARE REGEN LLAMASWAP \
  CHARACTER ASSETS CHARX TRASH TRANSCRIPT PLAINTEXT MEMORY MEMGUARD NOTEDRAFTS \
  FILES RECOVERY COMPOSER; do
  env "CHECK_${name}=1" SHOTS="$work/shots/$name" npm run test:browser >"$work/$name.log" 2>&1
  printf '%s exit=%s\n' "$name" "$?"
done
```

Prioritize 320, 360 and 390 px widths, then tablet and laptop. With physical devices available, verify a long reply while the phone keyboard opens, lock and reconnect, simultaneous phone and laptop edits, touchscreen swipes, rotation, safe areas, Stop and real provider behavior. Use an isolated installation on a free port on a trusted LAN. Preserve HTTPS on 0.0.0.0 and the existing development login policy. Never interrupt the owner's server. If devices or providers are unavailable, give precise pending steps. Count simulated Firefox sessions separately.

## 4. Deliver a resumable report

Write to `$repo/docs/INTEGRATION-FINDINGS.md` in the original checkout. If that location is read-only, return the Markdown report directly. After each group, save the current findings, coverage and next check so a different model can resume. Use only synthetic examples and redact any sensitive output.

1. **Owner summary** — State the audited SHA, whether a release is advisable, the three most consequential findings and a safe temporary workaround for each where available.
2. **Findings** — Give every finding a stable ID, severity, confidence, affected PRs, user impact, expected behavior and its source, reproduction steps, actual result, relevant file and line at the audited SHA, smallest proposed correction and regression test. Mark observed facts separately from suspected causes. Prioritize unintended disclosure, unauthorized effects and data loss, then broken workflows and release blockers, then usability and polish.
3. **Coverage** — Account for each PR from #7 through #37 once in a summary table. Classify each as verified within scope, partially wired, confirmed regression, planned extension or unverified. Include contrary evidence and corrections to the earlier review. Record which claims in the handoff or in-app plan need updating.
4. **Verification log** — Include exact commands, pass/fail/blocked counts, environment, simulated versus physical checks and reproducible evidence. Report policy or environment limitations without treating them as passes. Never include raw secrets, private card names or user transcripts.
5. **Repair order** — Recommend small, independently testable changes. Explain dependencies and give a concrete definition of done for the first repair. End with pending owner decisions only where expected behavior is genuinely ambiguous.

Do not stop at the known findings. Finish the other groups even if one suite is blocked. Leave automatic delegation, privileged Pi operation and broad new features outside this audit.
