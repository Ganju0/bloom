# Bloom integration audit findings

Audited SHA: `9f16ce52e7ad27344c14b0f9bdb00d8e9c061a8d` (`9f16ce5`, `main`) on 19 December 2026. The disposable test copy was `/tmp/bloom-audit/src` (from `git archive HEAD`, no Git metadata). All probes used synthetic cards, notes, workflows, endpoints and SQLite databases.

The working checkout contains user edits outside this HEAD snapshot: `build-manifest.json`, `docs/HANDOFF.md`, `docs/PROJECT-PLAN.md`, `docs/ROADMAP.md`, `docs/design/language.md`, `public/bloom.js`, `public/project-plan.html`, untracked `docs/INTEGRATION-AUDIT.md`, and this new `docs/INTEGRATION-FINDINGS.md`. Product code, generated assets, Git history and live services were not modified.

## 1. Owner summary

**Release advice: do not publish or treat this checkpoint as ready for phone use yet.** Four high-priority issues affect permissions/safety and release delivery:

1. **F-02 — Pause does nothing.** Pausing Notes or any other built-in tool changes only the `installed_apps.paused` flag. The model is still offered the tool and can still execute it with an existing grant. Explicit revoke works. Temporary workaround: use the explicit **Notes access / character editing / live view / memory / Media Studio** revoke or disable controls and confirm the Permissions panel and Inspect; do not rely on **Pause**.
2. **F-01 — The floating Popup Assistant Ask button covers phone Hard Stop.** At phone widths the fixed Ask pill sits over the bottom-right taskbar button, so tapping Hard Stop is intercepted. This also makes `CHECK_RECOVERY=1` and `npm run test:reconnect` fail. Temporary workaround: use the laptop/desktop taskbar for Hard Stop, or temporarily hide/move the Ask trigger before phone use; Stop reply is not affected at the tested step.
3. **F-03 — Reactive event rules and installed-tool rules are not connected to real events.** Only a manual `eventRuleFire` action runs the dispatcher. An ordinary chat message containing the rule phrase creates no note, no run and no provider change; there is no authoring UI, timer scheduler, app event producer or notice delivery. Installed-tool rules are display-only. Temporary workaround: treat rules as non-functional and use manual Notes/actions.
4. **F-05 — Publishing is blocked.** `publish-github.sh --dry-run` rejects `src/desktop-layout.mjs` as outside the release list, and `bash tests/publish.sh` fails with `Stale build: src/desktop-layout.mjs`. After temporarily allowing that file, the privacy scan rejects synthetic user-home absolute paths in `tests/diagnostics.test.mjs` (and `tests/diagnostics.mjs` has the same fixture pattern). Do not publish until both are fixed.

A fifth issue causes data loss in recovery: **F-07 — Restoring a tree backup keeps the current Canvas save but drops all Canvas save-version history** (`VERSIONS_BEFORE 2`, `VERSIONS_AFTER 0`). Keep current backups for emergency use, but do not treat restore as preserving Canvas undo history until fixed.

The detailed findings, coverage table, verification log and repair order follow.

## 2. Findings

Findings are ordered by priority, with stable IDs. “Observed” means reproduced or read directly in the audited tree; suspected causes are labelled separately.

### F-02 · Pausing an installed tool does not stop it

- **Severity:** high (permission enforcement / false UI promise).
- **Confidence:** observed.
- **PRs:** #21 (pause UI/store), #7 (Notes grants), #8, #28, #21 built-ins.
- **User impact:** Owner taps Pause expecting a tool to stop. The tool stays Active in provider requests and can still read or act under existing grants. This violates the design promise that a paused tool stays stopped across devices and restarts.
- **Expected behavior and source:** `docs/design/language.md` Installed apps row says “Verify that … a paused tool stays stopped across devices and restarts.” The Installed tools detail shows `Paused` vs `Active` and a Pause/Resume control; built-in descriptions say built-ins can be paused.
- **Reproduction (brief probe A, disposable copy):**

  ```bash
  node --input-type=module <<'NODE'
  import { fixture, call, tools, reply, results } from './tests/app-fixture.mjs';
  // Same probe as docs/INTEGRATION-AUDIT.md section 2A: check off, grant, pause, resume, revoke.
  NODE
  ```

  Output:

  ```text
  off     { paused: false, preview: false, offered: false, received: false }
  granted { paused: false, preview: true,  offered: true,  received: true  }
  paused  { paused: true,  preview: true,  offered: true,  received: true  }
  resumed { paused: false, preview: true,  offered: true,  received: true  }
  revoked { paused: false, preview: false, offered: false, received: false }
  ```

- **Actual result:** `appPause` updates only `installed_apps.paused` (`server/installed-apps.mjs:236-243`, dispatched at `server/core.mjs:2488`). No runtime path reads that column. `promptTools` gates solely on grant objects (`server/prompt.mjs:32-36`); grant resolution in `server/core.mjs:1037-1050` never checks `installed_apps`; Notes dispatch in `server/app-access.mjs` and the other built-in dispatch paths never check it. Paused Notes still appears in Inspect, is offered to the provider and returns note text. Explicit revoke does remove access, so hiding an icon or pausing a registry row is not revocation.
- **Files/lines:** `src/apps-manager.tsx:123,145,187-189`; `server/installed-apps.mjs:236-243`; `server/prompt.mjs:32-36`; `server/core.mjs:1037-1050`.
- **Smallest correction:** Add one server-side paused lookup by built-in app ID (`builtin-notes-tools`, `builtin-character-edit`, `builtin-live-views`, `builtin-canvas`, `builtin-media-studio`, `builtin-memory`). Gate both tool declarations and dispatch/execution for every built-in; recheck queued work before it runs; keep existing grants intact so Resume works. Reflect paused state in Inspect and the Permissions panel. Do not equate Pause with Revoke.
- **Regression test:** Extend the Notes probe: paused with an active grant must show `preview:false`, no tool in the provider payload and no execution; resume must restore it; explicit revoke must delete the grant; repeat for character/memory/live-view/Media Studio/Canvas; cover a queued request, a pause during generation, restart and a second client.

### F-01 · Popup Assistant Ask button overlaps phone Hard Stop (and desktop taskbar)

- **Severity:** high (phone safety / Stop control inaccessible).
- **Confidence:** observed.
- **PR:** #29.
- **User impact:** On phones, the always-present fixed Ask pill sits on top of the mobile taskbar. When a reply is running, a touch on **Hard Stop** hits Ask instead, so the owner cannot reliably cancel all work. It also overlaps desktop taskbar controls at 1280×800.
- **Expected behavior and source:** Phone-first requirement in `AGENTS.md`; Stop/Hard Stop must remain reachable while a reply is running. The audit brief section 2E explicitly checks helper layout; recovery/reconnect checks require Hard Stop on phone.
- **Reproduction:**
  - `CHECK_RECOVERY=1 npm run test:browser` at 390×844 fails at `tests/recovery.mjs:41` tapping Hard Stop: `button[aria-label="Ask assistant (Alt+K)"] intercepts pointer events`. Screenshot: `/tmp/bloom-audit/shots/RECOVERY/failed.png`.
  - `npm run test:reconnect` fails 1/1 at `tests/reconnect.mjs:138` with the same Ask interception; the test reached its LAN HTTPS listener and did not fail on network setup.
  - Geometry probe output:

    ```text
    PROBE desktop {"vp":[1280,800],"ask":[1224,757,1268,788],"nav":[0,766,1280,800],"hits":["Side by side"]}
    PROBE 320     {"vp":[320,640],"ask":[264,597,308,628],"nav":[0,606,320,640],"hits":["Send","Hard Stop"]}
    PROBE 390     {"vp":[320,640],"ask":[264,597,308,628],"nav":[0,606,320,640],"hits":["Send","Hard Stop"]}
    ```

- **Actual result:** `src/popup-assistant.tsx:111-121` renders the trigger with inline `position: fixed; right: 12px; bottom: 12px; z-index: 80`. Mobile and desktop `nav` has `position: absolute; bottom: 0; height: 34px; z-index: 10` (`src/style.css:1047-1058`), and the phone Hard Stop is the rightmost item in `nav.mobile` (`src/main.tsx:1193-1219`, with `stop` at 1218). The Ask hit box covers the right side of the bar and its pointer events win.
- **Files/lines:** `src/popup-assistant.tsx:111-121`; `src/main.tsx:1193-1219`; `src/style.css:1047-1058,1681-1694`; `tests/recovery.mjs:41`; `tests/reconnect.mjs:138`.
- **Smallest correction:** Move the Ask trigger out of the taskbar hit area (e.g. into the app/header chrome or above the nav with safe-area inset), or hide it while a reply is running; ensure its hit box never overlaps Send/Stop/Hard Stop or taskbar buttons. Prefer one placement in the shared chrome rather than a fixed pill.
- **Regression test:** Geometric non-overlap assertion at 320/360/390/1280 px; recovery scenario taps Hard Stop while Ask is present; reconnect scenario passes its Hard Stop tap; verify desktop taskbar buttons remain clickable.

### F-03 · Event rules and installed-tool rules are disconnected from real events

- **Severity:** high (advertised automation/permission feature is not wired; UI/plan claims effects that never happen).
- **Confidence:** observed.
- **PRs:** #21, #28.
- **User impact:** The owner and design docs expect a chat phrase, timer or app event to trigger a local effect (e.g. add a note) without a model call. In the actual app, ordinary chat activity never invokes the dispatcher, and there is no UI to author or inspect rules. Installed-tool rules are free text shown in Settings but never executed.
- **Expected behavior and source:** `docs/design/language.md` App triggers and access row claims durable `phrase_match`, `timer` and `app_event` rules “run local `add_note`/`queue_notice` effects with pause, cooldown, reply limits and budgets”; `docs/PROJECT-PLAN.md` app-boundaries Today says the same; Installed tools shows Rules for each built-in.
- **Reproduction:** Created a synthetic `phrase_match` rule (`pattern: "I promise"`, effect `add_note`), sent an ordinary chat message containing that phrase, then called `eventRuleFire` manually:

  ```text
  ORDINARY_CHAT { requests: 1, notes: 0, runs: 0 }
  MANUAL_FIRE  { matched: 1, notes: 1 }
  ```

  Search across `src`, `server` and `tests`: `eventRuleFire` exists only as a core action (`server/core.mjs:2533-2534`); no chat send, timer, app-event or scheduler calls `eventRules.fire`; no `src/` file references `eventRule*`; `event_rules` rows have no event-ID deduplication column; `queue_notice` output is only stored in `event_rule_runs.output_json`, with no delivery path. `installed_apps.rules_json` is seeded/displayed but no runtime reads it.
- **Actual result:** Dispatcher logic (pause, cooldown, budget, reply limit, room isolation) works only when called manually. Ordinary chat produced zero effects and zero runs. There is no authoring UI, receipts UI, timer scheduler or app-event source.
- **Files/lines:** `server/event-rules.mjs:360-465`; `server/core.mjs:2523-2534`; `server/installed-apps.mjs:24-129`; `src/apps-manager.tsx:145-183`.
- **Smallest correction:** Choose one path:
  - Wire the promised minimum: call `eventRules.fire` for committed user messages (`phrase_match`), add a server timer scheduler for `timer`, expose an app-event producer for `app_event`, deliver `queue_notice`, persist event IDs for dedupe, and add owner authoring/receipt UI. Connect installed-tool rules to real executable records or label them descriptive. **Or**
  - If deferred, remove/relabel the claims in design, plan, Installed tools and docs so the UI does not imply rules run. Keep dispatcher tests as unit coverage only.
- **Regression test:** If wired: create phrase rule, send ordinary chat, assert one note and zero extra provider calls; repeat for timer/app event; test preview/send/edit/retry/branch/reload/pause/Stop, cooldown/budget/dedupe and room isolation. If deferred: UI must say “not active” and docs must not claim execution.

### F-05 · Publication is blocked by the desktop-layout module and synthetic absolute paths

- **Severity:** high (release blocker).
- **Confidence:** observed.
- **PRs:** #19 (adds `src/desktop-layout.mjs`), #9 (adds diagnostics fixtures).
- **User impact:** The publisher cannot produce or push the current build. A fresh clone from the current release list would also lack a module imported by the client bundle.
- **Expected behavior and source:** `publish-github.sh` must include every tracked release source, verify the build manifest, reject private data and accept a fresh clone; `tests/publish.sh` exercises the same path with a local bare remote.
- **Reproduction and actual result:**
  - In the original checkout: `./publish-github.sh --dry-run` → `Path outside the release list: src/desktop-layout.mjs` (exit 1).
  - In the disposable copy: `bash tests/publish.sh` → `Stale build: src/desktop-layout.mjs. Run npm run build and retry.` (exit 1).
  - `LC_ALL=C comm -3 <(git ls-files | LC_ALL=C sort) <(./publish-github.sh --list | LC_ALL=C sort)` reports `src/desktop-layout.mjs` (plus untracked audit/findings docs in the working tree). `build-manifest.json` includes `src/desktop-layout.mjs`; `src/main.tsx:10` and `tests/desktop-grid.test.mjs:3` import it.
  - Temporary disposable experiment: allowing `src/*.mjs` in the release list made the build check pass, then the privacy scan failed with `Absolute home path appears in tests/diagnostics.test.mjs`. The same fixture style is in `tests/diagnostics.mjs`. These are synthetic test paths, not real leaks, but the scan intentionally covers every published text file. After constructing those fixtures at runtime in the disposable copy as well, `bash tests/publish.sh` printed `Publish checks passed`.
- **Files/lines:** `publish-github.sh:38-46` (`src/*.{ts,tsx,css}` omits `.mjs`), `publish-github.sh:61-63` (release_path regex omits `.mjs` under `src`), `publish-github.sh:223-235` (absolute-path privacy regex); `src/desktop-layout.mjs`; `tests/diagnostics.test.mjs:49-97,167,315,395,484,519`; `tests/diagnostics.mjs:25,33,61,160`.
- **Smallest correction:** Include `src/desktop-layout.mjs` explicitly (or allow `src/*.mjs` in the release list/glob and `release_path` regex), and update `tests/publish.sh` to assert it is listed. In the diagnostics fixtures, build the synthetic absolute paths from pieces at runtime (e.g. joining path segments) so source text no longer matches the privacy regex while redaction assertions still run. Do not weaken the privacy check, outgoing-history checks or starter-only check.
- **Regression test:** `bash tests/publish.sh`; `./publish-github.sh --dry-run`; fresh clone from the simulated remote loads `server/index.mjs` and plan; starters remain only Sakura/Pi; modified build files still fail as stale.

### F-07 · Tree backup restore drops Canvas save-version history

- **Severity:** medium-high (data loss in recovery; current save survives, undo/restore history does not).
- **Confidence:** observed.
- **PRs:** #10 (versioned Canvas saves), #33 (backup preview/restore).
- **User impact:** After backing up a conversation, playing a Canvas with several saves, and restoring the backup into a new chat, the current Canvas state is present but every earlier save version is gone. Undo/restore in the restored chat cannot recover earlier states.
- **Expected behavior and source:** `docs/design/language.md` says each canvas turn retains up to 50 state snapshots copied independently on branch forks; `docs/PROJECT-PLAN.md` backup/restore workflow expects the whole conversation tree to be recoverable. A restored chat should preserve the Canvas save history along with the current save.
- **Reproduction (synthetic Canvas turn, two saves, backup, restore):**

  ```text
  VERSIONS_BEFORE 2 CURRENT {"n":2}
  VERSIONS_AFTER  0 CURRENT {"n":2}
  ```

- **Actual result:** `server/trees.mjs:310-340` backups `games.state` per turn but does not query `canvas_save_versions`; `server/trees.mjs:392-480` restores `games` but never inserts into `canvas_save_versions`. `server/canvas.mjs:353-371` has `copySaveHistory` for branch forks (called from `server/core.mjs:446`), but tree backup/restore never uses it. `previewBackup` counts `saves` as turns with state (`server/trees.mjs:365-388`), so preview does not expose missing versions. Backup also does not preserve `canvas_hidden` library removal state.
- **Files/lines:** `server/trees.mjs:310-340,365-388,392-480`; `server/canvas.mjs:14-23,353-371`; `server/core.mjs:443-446`.
- **Smallest correction:** Include `canvas_save_versions` rows per backed-up turn in the backup JSON (state, summary, kind, created_at, order), remap turn/chat IDs on restore and insert them in order so the latest version/current state relationship is preserved. Consider including `canvas_hidden` for library visibility. Add a version count to preview if useful.
- **Regression test:** Save two or more Canvas states, fork one copy and change it, backup, restore into a new chat, and assert current state, ordered version list, summaries/kinds and undo/restore work; verify branch isolation and that a preview still returns counts only (no state text). Include legacy unversioned save migration if applicable.

### F-04 · Popup Assistant is a canned keyword matcher; instructions and recent-actions claims are misleading

- **Severity:** medium (capability mismatch; owner may believe custom instructions or real history are used).
- **Confidence:** observed.
- **PR:** #29.
- **User impact:** The popup looks like a customizable assistant but never calls a model, ignores custom instructions, and returns server-wide action type names for “recent actions”/“history”. It cannot answer real settings or chat history.
- **Expected behavior and source:** `docs/PROJECT-PLAN.md` popup-assistant Today says it has customizable name/instructions and answers settings/shortcut/recent-action questions; the popup UI offers **Customize** with Instructions and says “Ask about Bloom settings, shortcuts, permissions, or recent actions.” The design row describes a fresh anonymous assistant that can load app skills on demand (planned extension).
- **Reproduction:** Saved instructions `ALWAYS reply with the single word BANANA.` via `assistantConfig`, then asked “How do Settings and connections work?”:

  ```text
  POPUP_INSTRUCTIONS { containsBanana: false, answerStart: 'Open Settings to configure API connections, discover models,' }
  ```

- **Actual result:** `server/assistant-help.mjs:65-118` lowercases the question, matches a short keyword list to fixed strings, and returns `normalizedConfig.instructions` in the response without using it. No provider request is made. `wantsRecent` includes the substring `history` and returns up to 8 in-memory `{type, scope, at}` action names recorded server-wide (`server/core.mjs:145-150,1974-1975,2535-2548`), not the redacted per-chat Activity history. A chat-history request therefore gets action type names. The popup UI (`src/popup-assistant.tsx:24-238`) presents Customize/instructions as if they shape answers.
- **Files/lines:** `server/assistant-help.mjs:53-118`; `server/core.mjs:145-150,1974-1975,2535-2548`; `src/popup-assistant.tsx:56-75,155-180`.
- **Smallest correction:** Either (a) wire a real model-backed assistant path using the selected connection/model, honoring instructions and reading only explicitly scoped redacted Activity/app data, or (b) if this remains lightweight local help, relabel it as keyword help, remove/hide the Instructions field or make it actually alter local output, remove “history” from recent-actions triggers, and replace the recent-actions list with real redacted per-chat Activity (or clearly label it as session action types). Update plan/design claims to match.
- **Regression test:** Custom instructions visibly affect an answer; settings answer reflects actual connection/room state; recent actions match only the current chat's redacted Activity; a chat-history question does not pretend to load chat; no provider call unless the chosen implementation intends one.

### F-09 · Job diagnostics sends neither its intended max_tokens nor temperature

- **Severity:** medium-low (cost/latency/behavior drift; provider defaults apply to an approved request).
- **Confidence:** observed.
- **PR:** #9.
- **User impact:** The approved diagnostic explanation request is sent without the intended `max_tokens: 450` and `temperature: 0.2`. A provider default can return a much longer or more expensive reply, and the 60-second timeout is the only bound.
- **Expected behavior and source:** The diagnostics action passes `{ model: claimed.modelId, maxTokens: 450, temperature: 0.2 }` as the profile to `complete`; tests describe a single bounded redacted request and no tool access.
- **Reproduction:** Calling `complete` with that profile and a mock fetcher captured only:

  ```text
  SENT_KEYS [ 'messages', 'model', 'stream', 'stream_options' ]
  HAS_MAX false HAS_TEMP false
  ```

- **Actual result:** `complete` builds the request from `profile.params` (`server/inference.mjs:325`, via `completionBody` at 270-278). The diagnostics caller passes `maxTokens` and `temperature` as top-level profile keys, not inside `params`, and `profile.params` is `undefined`, so the spread contributes nothing. The existing diagnostics test asserts no tools, two messages and redaction, but never asserts `max_tokens` or `temperature`.
- **Files/lines:** `server/core.mjs:2378-2389`; `server/inference.mjs:270-278,325`.
- **Smallest correction:** Pass `{ model: claimed.modelId, params: { max_tokens: 450, temperature: 0.2 } }` (using the provider's expected field names) to `complete`. Add an assertion on the captured outgoing payload.
- **Regression test:** Assert `sent.max_tokens === 450`, `sent.temperature === 0.2`, no tools, exactly system + report messages, and no synthetic secrets/paths in the wire payload.

### F-10 · Job diagnostics disclosures are global inside per-character settings; Activity does not label/filter them

- **Severity:** medium-low (cross-room disclosure metadata in the wrong character context; incomplete Activity).
- **Confidence:** observed (code path; browser DIAGNOSTICS scenario passes because it uses one room).
- **PRs:** #9, #7.
- **User impact:** Settings → Apps is rendered under `AI access · <character>`, but **Job diagnostics → Disclosure activity** lists the latest 30 disclosures from all rooms, including workflow names and destination labels from other characters. In Chat menu → Activity, `job_diagnostic` entries have no app label and no filter option.
- **Expected behavior and source:** `docs/design/language.md` room/app isolation and `docs/PROJECT-PLAN.md` Settings → Apps per-character permission inspection; Activity filters should cover all recorded app actions.
- **Actual result:** `diagnostics.listDisclosures(30)` queries all `diagnostic_disclosures` rows without a room filter (`server/diagnostics.mjs:509-527`) and is returned in state and `diagnosticSettings` (`server/core.mjs:636-639,2319-2325`). `JobDiagnosticsSettings` is rendered inside `AppPermissions` for the current character (`src/notes-access.tsx:41,57-105`). In `src/activity.tsx:19-22`, the names map has notes/character/view/memory/comfy/canvas/unknown but no `job` entry; `job_diagnostic.split('_')[0]` is `job`, so the filter dropdown has no option and the label is blank. The disclosure summary itself does not include the workflow name, but the disclosure list shows it.
- **Files/lines:** `server/diagnostics.mjs:509-527`; `server/core.mjs:636-639,2319-2325`; `src/notes-access.tsx:37-41,57-105`; `src/activity.tsx:19-22,85-98,115`.
- **Smallest correction:** Scope disclosure listing to the current room (pass room to the settings action or add a room-scoped list), and show only that character's disclosures in the character settings UI. Add `job` / `Job diagnostics` to Activity's names map and filter options, and verify the redacted summary is displayed.
- **Regression test:** Create failed jobs/disclosures in two rooms; assert each character's settings shows only its room's disclosures; assert Activity filter lists Job diagnostics and filters its entries; keep redaction assertions.

### F-08 · CHARX export drops a `ccdefault:` main icon asset when no portrait is present

- **Severity:** low-medium (V3 asset metadata loss on export; metadata round-trip claim).
- **Confidence:** observed.
- **PRs:** #24, #30.
- **User impact:** A V3 card that declares a default main icon asset (`ccdefault:`) loses that asset entry on CHARX export if no portrait bytes are stored. Other assets survive. The V3 asset editor promises preservation of extra fields and asset metadata.
- **Expected behavior and source:** `docs/design/language.md` Cards row: “Preserve extra fields including advanced book and asset data”; CHARX import/export round-trip claim.
- **Reproduction:**

  ```text
  CHARX_CCDEFAULT [{"type":"background","name":"bg","uri":"https://example.invalid/bg.png","ext":"png"}]
  ```

  (Input card also had `{type:'icon', name:'main', uri:'ccdefault:', ext:'png'}`; it was removed.)
- **Actual result:** `server/charx.mjs:145` filters out every main icon when `portrait || path || a.uri === 'ccdefault:'`. With no portrait and a `ccdefault:` URI, the asset is dropped even though it needs no embedded file. When a portrait is supplied, replacing it is intended.
- **Files/lines:** `server/charx.mjs:137-164` (condition at 145).
- **Smallest correction:** Drop/replace a main icon only when a portrait is supplied or when its embedded path is being handled; preserve a `ccdefault:` main icon when there is no portrait. Keep the existing behavior for real embedded main icons and portrait replacement.
- **Regression test:** Round-trip a V3 card with `ccdefault:` main icon and another remote asset with no portrait and assert both remain; round-trip with a portrait and assert the old main icon is replaced by the embedded one; continue checking asset bounds and missing-embedded-asset rejection.

### F-11 · Installed tools “Last run” shows Never run for every built-in except Notes

- **Severity:** low (UI accuracy; owner cannot see tool usage).
- **Confidence:** observed.
- **PR:** #21.
- **User impact:** After using Character editing, Memory, Live views, Media Studio or Canvas, the installed tool detail still shows **Never run**. Notes does show a timestamp. This contradicts the plan’s “last run” claim and the design’s “last activity”.
- **Expected behavior and source:** `docs/PROJECT-PLAN.md` Today says Settings → Apps lists installed tools with “last run”; `docs/design/language.md` Installed apps row says “Show current rules, access and last activity.”
- **Reproduction:** Ran a synthetic memory tool call through the fixture, then read `core.state().installedApps`:

  ```text
  LAST_RUN {
    memoryActivity: [ 'memory_search' ],
    memoryLastRunAt: null,
    notesLastRunAt: 1797707272195
  }
  ```

- **Actual result:** `server/installed-apps.mjs:197-206` overrides `lastRunAt` only for `builtin-notes-tools` using `MAX(app_activity.at)`; `recordRun` at lines 244-248 is never called anywhere. Other built-ins and custom installations have `last_run_at` NULL. The UI at `src/apps-manager.tsx:143-145` renders `Never run`.
- **Files/lines:** `server/installed-apps.mjs:191,197-206,244-248`; `src/apps-manager.tsx:143-145`.
- **Smallest correction:** Update `last_run_at` (or derive it from the redacted `app_activity` table) for each built-in when its tool actually runs; map tool prefixes to installed app IDs. Keep timestamps redacted and room-independent as appropriate. Update tests.
- **Regression test:** Trigger memory/character/view/comfy/notes tool activity and assert each corresponding installed app reports a recent `lastRunAt`; confirm a paused/never-used tool stays null and restart preserves timestamps.

### F-06 · Live view helper phone scroll failure is a test timing race, not an update regression

- **Severity:** low (test bug; product scroll preservation works once focus scrolling settles).
- **Confidence:** observed.
- **PR:** #8.
- **User impact:** `CHECK_VIEWS=1 npm run test:browser` fails on phone, obscuring whether the one-control helper preserves scroll; the product behavior is not broken by the update itself.
- **Expected behavior and source:** The helper test at `tests/views.mjs:165-172` expects `scrollTop` 80 to stay 80 across the update, while field focus and draft/composer state remain. `docs/HANDOFF.md` mentions this as a pre-existing failure in PR #8.
- **Reproduction and actual result:**
  - `CHECK_VIEWS=1` fails at `tests/views.mjs:172`: `238 !== 80` at 320×568.
  - `CHECK_VIEWS=1 VIEW_MOUSE=1` passes on repeated runs (1280px), including `views-1/2/3`, `views.log` and probe runs.
  - Instrumented probe: before dispatch scrollTop 80, field focused, viewport 320×568, view top 311 height 154, field top 591. After a 600 ms idle **before** the helper response resolves, scrollTop is already 238 because focusing the field scrolled it into view. Setting scrollTop back to 80 after that idle wait and then resolving the update leaves scrollTop at 80 after the update and after 250 ms settle; field remains focused, value preserved, DOM node not remounted. Running-bar removal shifts the view top 311→333 but is not the jump.
- **Actual result:** The test sets `scrollTop=80` immediately after `field.focus()` and before the browser's focus scroll settles; the observed 238 is focus scrolling, not an update/remount. The helper payload isolation, draft, selected branch and cancellation tests remain valid.
- **Files/lines:** `tests/views.mjs:165-172`; `src/live-view.tsx:231-260`; `src/chat.tsx:1245-1250` (layout/running bar).
- **Smallest correction:** In the test, after `field.focus()`, wait for the scroll position/layout to settle before setting `scrollTop=80` and resolving the update; keep the equality assertion and all payload/focus/draft checks. Optionally add a product-level assertion that a helper update does not change scrollTop once focus scrolling has completed.
- **Regression test:** Phone and desktop views scenarios both pass; keep `VIEW_MOUSE` variant; assert field focus, draft, composer text and non-remount.

## 3. Coverage of PRs #7–#37

Status terms: **verified within scope** (checked code/tests/browser with no material integration defect found), **partially wired** (some path works but a documented/connected path is missing or blocked), **confirmed regression** (current behavior contradicts the promise), **planned extension** (not part of this audit), **unverified** (not reached).

| PR | Merge | Status | Evidence / notes |
| --- | --- | --- | --- |
| #7 | Unify permission inspection and redacted app activity | Verified within scope | ACCESS/ACTIVITY browser scenarios and probe A: explicit grant/revoke works, provider tools match Permissions panel, Activity groups by reply/branch and redacts inputs/results. Pause gap is F-02; diagnostics label/filter gap is F-10. |
| #8 | One-time model updates for Live view | Verified within scope (test timing issue F-06) | Backend `views.test.mjs` covers isolation, stale/revoked/queued/Stop/restart/backup; `CHECK_VIEWS=1 VIEW_MOUSE=1` passes. Phone `CHECK_VIEWS=1` fails due focus-scroll timing race F-06, not helper update regression. |
| #9 | Redacted diagnostics for one failed Media Studio job | Partially wired | DIAGNOSTICS browser and backend redaction/cross-room approval tests pass. F-09: intended max_tokens/temperature dropped. F-10: disclosure list global in per-character settings; Activity label/filter missing. |
| #10 | Versioned Canvas saves, room history, download/trash, HTML Vault | Verified within scope (backup gap F-07) | CANVAS and CANVAS_VAULT browser pass; backend covers branch isolation, save privacy, versions, Vault rollback/trash. Tree backup restore loses Canvas version history (F-07). |
| #11 | Branch-specific pinning, reordering, role overrides | Verified within scope | CONTEXT/PROMPT browser and backend tests pass; Inspect matches captured request; sibling isolation covered. No new defect found. |
| #12 | Remembered descendants and split-view branch cursors | Verified within scope | BRANCHES browser and `branch-cursors` tests pass; descendants persist through reload/backup; independent cursors covered. No new defect found. |
| #13 | Theme presets, Wallpaper Gallery picker, per-display crop/fit | Verified within scope | THEME browser and wallpaper/gallery tests pass at phone/laptop widths; crop/fit and reset checked. No new defect found. |
| #14 | Add API action, in-place connection editing, local engine detection | Verified within scope | CONNECTIONS browser and `connection-editing` tests pass; provider/identity and key edits checked. No new defect found. |
| #15 | Time/date/weekday/ISO/dice prompt macros | Verified within scope | PROMPT browser and `prompt-macros` tests pass; stable recorded rolls and sibling isolation covered. No new defect found. |
| #16 | Scoped JSON schema, logit bias, banned-string sampler controls | Verified within scope | SAMPLERS/PROVIDERS browser and `sampler-constraints` tests pass; capability filtering and outgoing payloads checked. No new defect found. |
| #17 | Optional Atmosphere treatments (Vignette, Hearth, Paper, CRT) | Verified within scope | ATMOSPHERE browser and `atmosphere` tests pass; reduced motion/contrast checked. No new defect found. |
| #18 | Automatic card versioning with source tracking | Verified within scope | CHARACTER browser and `card-versioning` tests pass; restore snapshots previous state intentionally so restore is undoable (verified in `core.test.mjs` around lines 600-607; not a bug). |
| #19 | 2×2 four-window desktop grid and Alt+` focus cycling | Partially wired (release blocker F-05) | GRID browser and `desktop-grid.test.mjs` pass; focus cycling and geometry work. `src/desktop-layout.mjs` is omitted from publish list/regex, blocking release. |
| #20 | 256 px gallery thumbnails in update-safe cache | Verified within scope | `gallery-thumbnails` tests, COMFY/ASSETS browser and thumbnail routes checked; cache invalidation and original fallback covered. No new defect found. |
| #21 | Settings → Apps installed tools manager | Confirmed regression / partially wired | APPS browser passes for list/filter/pause persistence, but F-02 pause does not stop tools; F-03 rules are display-only; F-11 last run only updates for Notes. |
| #22 | Stream Gallery media from disk and handle byte ranges | Verified within scope | `media-response` tests and COMFY/ASSETS browser pass; range/206/416/HEAD and file streaming checked. No new defect found. |
| #23 | Compare saved character fields and artwork before restoring | Verified within scope | CHARACTER browser and card/version tests pass; restore review and stale checks covered. No new defect found. |
| #24 | Import/export CHARX cards with embedded assets | Partially wired | CHARX browser and `charx` tests pass for normal assets and portrait replacement. F-08: `ccdefault:` main icon asset dropped when no portrait exists. |
| #25 | Page long conversations and fetch generation settings on demand | Verified within scope | PAGES browser and `pages` tests pass; branch filtering/search before paging and restored history checked. No new defect found. |
| #26 | Move characters to Trash and restore chats/permissions | Verified within scope | TRASH browser and `trash.test.mjs` pass; busy-room rejection, stale token, restart and grant retention checked. No new defect found. |
| #27 | Branch-scoped conditional context rules and inspector explanations | Verified within scope | CONTEXT/BRANCHES browser and `conditional-context-rules` tests pass; Inspect matches effective rules and siblings stay isolated. No new defect found. |
| #28 | Durable reactive event rules with local zero-model effects | Partially wired (dispatcher only; F-03) | `reactive-event-rules.test.mjs` passes manual `eventRuleFire`; runtime probe shows ordinary chat never fires; no timer/app producers, UI, receipts or dedupe. |
| #29 | Lightweight Popup Assistant (Alt+K) | Confirmed regression | POPUP browser passes only its canned-answer assertions; F-01 Ask overlaps phone Hard Stop and reconnect; F-04 instructions ignored and recent actions are not real redacted Activity. |
| #30 | Edit V3 card asset metadata with phone-friendly fields | Verified within scope (F-08 export edge) | ASSETS/CHARX browser and asset validation tests pass; metadata editor preserves fields/order and rejects invalid entries. CHARX export edge is F-08. |
| #31 | Preview chat imports locally before adding a conversation | Verified within scope | TRANSCRIPT browser and `transcript` tests pass; cancel discards preview without import; malformed paths and selected-path import covered. No new defect found. |
| #32 | Protect saved memories from stale edits/deletions | Verified within scope | MEMGUARD/MEMORY browser and `memory` tests pass; two-session conflict, stale delete and rollback covered. No new defect found. |
| #33 | Keep backup picker distinct from generation history | Verified within scope (restore gap F-07) | BACKUP browser and `backup.test.mjs` pass; preview counts only, separate picker and repeated restore covered. Canvas save-version history is lost on restore (F-07). |
| #34 | Keep model favorites stable across overlapping refreshes | Verified within scope | FAVORITES browser and favorites tests pass; delayed refresh, two clients, explicit unstar precedence and local import covered. No new defect found. |
| #35 | Preview and download selected conversation path as text | Verified within scope | PLAINTEXT browser and `plaintext` tests pass; branch change, omitted siblings/reasoning/attachments/state checked. No new defect found. |
| #36 | Keep unsaved Notes drafts private per room and browser tab | Verified within scope | NOTEDRAFTS browser and `notedrafts` tests pass; two rooms/tabs, reload loss and no provider leakage checked. No new defect found. |
| #37 | Keep saved Media Studio outputs linked after failure/interruption | Verified within scope | OUTPUTS/COMFY browser and `outputs.test.mjs` pass; first output retained, Stop/failure, restart recovery and no duplicate download/generation checked. No new defect found. |

### Corrections to the earlier review / assumptions checked

- **Pause vs revoke:** Explicit revocation works and withholds tools; only Pause is ineffective (F-02). Do not treat explicit revoke as broken.
- **Media Studio Queue cross-room suspicion disproved:** `src/media.tsx:794` filters jobs to `j.room === room.id`, so the Queue does not pass another room's failed job to `JobFailureDiagnostic`. The cross-room diagnostic defect found is in the disclosure list (F-10), not the Queue.
- **Card restore versions are intentional:** Card version rows store the state before a change; restoring an old version snapshots the state being left so the restore itself can be undone. This is consistent with `tests/core.test.mjs` around lines 600-607 and is not a data-loss bug. The Canvas backup gap (F-07) is different: save-version rows are never backed up.
- **Live view phone failure is a test timing race:** Focus scrolling already moved the pane before the helper response; after settling, the update preserves scroll position (F-06). Do not weaken the assertion.
- **Reconnect is not blocked by the environment here:** `npm run test:reconnect` bound its LAN HTTPS listener and failed at the phone Hard Stop tap because of the Ask overlap (F-01). The handoff/design claim that the two-session HTTPS reconnect test passed needs rechecking at this SHA.
- **Publish blockers are narrow:** `src/desktop-layout.mjs` and synthetic absolute path fixtures are the two observed blockers; a temporary disposable patch made `bash tests/publish.sh` pass without changing the privacy checks. No real secrets or private data were found in the release scan.

### Claims in handoff/design/plan that need updating at this SHA

- `docs/design/language.md` Installed apps row (approx. line 106): “paused tool stays stopped across devices and restarts” is false (F-02); “last activity” is only true for Notes (F-11).
- `docs/design/language.md` App triggers row (approx. line 107) and `docs/PROJECT-PLAN.md` app-boundaries Today (approx. line 217): “rules run”/“owner-visible … enforcing pause, cooldown…” overstates; dispatcher exists but no producers/UI/notice delivery (F-03).
- `docs/design/language.md` Popup assistant row (approx. line 113) still says **Planned** while PR #29 is merged; `docs/PROJECT-PLAN.md` popup-assistant Today says customizable name/instructions, but instructions are ignored and recent actions are action-type names (F-04). Clarify local keyword help vs planned model-backed assistant.
- `docs/design/language.md` Canvas/backup and `docs/PROJECT-PLAN.md` backup restore text: mention that tree backup restore currently preserves current Canvas save but not save-version history (F-07).
- `docs/design/language.md` Cards row (approx. line 100): CHARX metadata round-trip claim should note `ccdefault:` main icon handling (F-08) until fixed.
- `docs/HANDOFF.md` verification claims: “HTTPS reconnect passed” and “publishing checks passed” do not hold at this SHA (F-01, F-05); the known `CHECK_VIEWS` scroll failure should be described as the focus-scroll timing race in F-06, not a helper update regression.
- `docs/PROJECT-PLAN.md` popup/apps Next text still says to add reusable apps and popup assistant although a lightweight popup exists; align with F-04 status.

## 4. Verification log

### Environment

- Linux `6.12.118+deb13-amd64` (Debian), Node `v22.23.2`, npm scripts from `package.json`, Playwright Firefox `1.58.2`, esbuild `0.28.2`, TypeScript `5.9.3`.
- Disposable copy: `/tmp/bloom-audit/src` from `git archive HEAD`, with `node_modules` copied from the checkout; `BLOOM_A_DATA` pointed to temporary directories under `/tmp/bloom-audit/`; `BLOOM_A_IMPORT_LOCAL` unset.
- All runtime probes used synthetic data and fake providers/ComfyUI endpoints. No physical phone or laptop, no live llama-swap/ComfyUI, no paid requests, no Herdr/live-installation operations. `CHECK_OPENBLOOM` was not run (requires private import). Screenshots/logs live under `/tmp/bloom-audit/`, outside the checkout.

### Baseline commands and results

| Check | Command | Result |
| --- | --- | --- |
| Repo state | `git status -sb`, `git rev-parse HEAD`, `git log --first-parent --oneline e467b7e..HEAD`, `git diff --stat e467b7e HEAD` | HEAD `9f16ce5`; 31 PR merges + 2 reconciliation commits; 126 files changed, 14042 insertions, 842 deletions. Working-tree user edits listed above. |
| Plan feedback | `npm run plan:comments` | `0 open plan comments.` |
| Build | `npm run build`; `diff -u committed-manifest.json build-manifest.json` | Passed; manifest identical (`MANIFEST_MATCH`). |
| Type check | `npm run check` | Passed. |
| Server tests | `npm test` | 239 tests, 239 pass, 0 fail, 0 skipped (duration ~6.4s). |
| Isolated tests | `node --test --experimental-test-isolation=none tests/*.test.mjs > suite.log 2>&1`; grep counts | `# tests 239`, `# pass 239`, `# fail 0`, `# skipped 0`; 239 `ok`, 0 `not ok`. |
| Publish test | `bash tests/publish.sh` in disposable copy | Fail: `Stale build: src/desktop-layout.mjs. Run npm run build and retry.` |
| Publish dry-run (original) | `./publish-github.sh --dry-run` in original checkout | Fail: `Path outside the release list: src/desktop-layout.mjs` (exit 1). |
| Publish list diff | `LC_ALL=C comm -3 <(git ls-files | LC_ALL=C sort) <(./publish-github.sh --list | LC_ALL=C sort)` | `src/desktop-layout.mjs` missing; plus untracked audit/findings docs in working tree. |
| Publish temporary experiment | Disposable patch allowing `src/*.mjs`, then runtime-joined synthetic diagnostic paths; `bash tests/publish.sh` | First run failed `Absolute home path appears in tests/diagnostics.test.mjs`; after both disposable patches printed `Publish checks passed`. Patches restored afterward; no product files changed. |
| Default browser | `npm run test:browser` | Passed (Firefox, simulated providers). |
| Plan browser | `CHECK_PLAN=1 npm run test:browser` | Passed; plan/print/recents screenshots at 320–1920 px. |
| Browser scenario loop | `run-browsers.sh` (38 scenarios, one per invocation) | 36 pass, 2 fail: `VIEWS` (F-06), `RECOVERY` (F-01). Each log confirms the expected scenario ran and printed `Browser checks passed` on pass. |
| Mouse views | `CHECK_VIEWS=1 VIEW_MOUSE=1 npm run test:browser` | Passed on repeated runs (`views-1/2/3`, `views.log`, probe runs). |
| Reconnect | `npm run test:reconnect` | 1 test, 0 pass, 1 fail at `tests/reconnect.mjs:138`: phone Hard Stop tap intercepted by Ask (F-01). LAN HTTPS listener ran; not an environment failure. |
| Pause probe A | Node fixture probe from brief | `off`/`revoked` withhold; `granted` allows; `paused` still allows (F-02). |
| Event-rule probe B | Node fixture probe with synthetic phrase rule | `ORDINARY_CHAT { requests: 1, notes: 0, runs: 0 }`; `MANUAL_FIRE { matched: 1, notes: 1 }` (F-03). |
| Popup probe C | Core action with custom instructions | `POPUP_INSTRUCTIONS { containsBanana: false, ... }`; no provider call; fixed answer (F-04). |
| Views probe E | Instrumented `tests/views.mjs` probe (logs `views-probe*.log`) | Focus scroll moved scrollTop 80→238 before response; resetting to 80 after idle then resolving kept 80; DOM not remounted; focus/value preserved (F-06). |
| Backup/Canvas probe | Fixture: two saves, `backupTree`, `restoreTree`, `canvasSaveVersions` | `VERSIONS_BEFORE 2`, `VERSIONS_AFTER 0`, current state preserved (F-07). |
| CHARX probe | Node `writeCharx`/`readCharx` with synthetic `ccdefault:` main icon | Main icon asset dropped; background asset preserved (F-08). |
| Diagnostics probe | Node `complete` with diagnostics profile shape | `SENT_KEYS [messages, model, stream, stream_options]`; no `max_tokens`/`temperature` (F-09). |
| Installed apps probe | Fixture memory search then `installedApps` | Memory activity recorded; `memoryLastRunAt: null`; Notes timestamp present (F-11). |

**Counts summary:** 239/239 Node tests pass; 40 browser invocations: 38 pass, 2 fail; plus mouse-views runs pass and reconnect 0/1 fail. Physical-device checks: 0 run (no devices attached). Live-provider/ComfyUI/llama-swap checks: 0 run (no live services touched). Policy limitations are recorded rather than counted as passes.

## 5. Repair order

Small, independently testable changes; dependencies are noted. The first repair is deliberately narrow and testable on its own.

1. **F-02 — Gate paused built-in tools (first repair).** Add one server-side paused lookup for the six built-in app IDs and apply it to `promptTools`, dispatch/execution, and queued work before dispatch. Keep grants intact so Resume restores access; do not make Pause delete grants. Update Inspect/Permissions to show paused. **Dependencies:** none; do before event-rule or popup work so permission UI is truthful. **Definition of done:** with Notes grant active and `builtin-notes-tools` paused, Inspect preview and provider payload contain no Notes tools and a forced tool call cannot read; Resume restores the same grant; explicit revoke removes it; the same assertion passes for character editing, live views, memory, Media Studio and Canvas; restart and second client agree; existing 239 tests plus new paused-tool regression tests pass. **Owner decision to confirm:** whether Pause should only block new/queued work (recommended) or also cancel an in-flight request; Stop/Hard Stop remain explicit cancellation.
2. **F-01 — Move the Ask trigger out of taskbar hit area.** Reposition into shared chrome or above the mobile nav/safe-area and verify non-overlap; **depends on nothing.** Done when recovery and reconnect pass their phone Hard Stop taps and geometry assertions pass at 320/360/390/1280 px.
3. **F-05 — Fix release list and fixture paths.** Add `src/desktop-layout.mjs` to the publish list/regex and `tests/publish.sh` assertions; construct synthetic diagnostic absolute paths at runtime without weakening privacy checks. **Depends on nothing.** Done when `bash tests/publish.sh`, original `./publish-github.sh --dry-run`, and fresh-clone checks pass, with only Sakura/Pi starters and no private data.
4. **F-03 — Decide and implement or relabel event rules/installed-tool rules.** **Owner decision required** (wire producers/UI/dedupe/notices vs mark planned and remove execution claims). If wiring, start with `phrase_match` on committed user messages plus a server timer scheduler; app events need a concrete producer. Depends on F-02 for consistent permission gating. Done when ordinary chat triggers exactly one local effect with zero extra provider calls, or when UI/docs explicitly say rules are not active and tests cover the dispatcher only as a unit.
5. **F-07 — Preserve Canvas save versions in tree backups.** Include ordered `canvas_save_versions` rows in backup JSON and remap/insert on restore (and consider `canvas_hidden`). Depends on no other repair; touches backup/restore tests. Done when two saves + fork survive backup/restore with undo/restore working and preview remains counts-only.
6. **F-04 — Decide Popup Assistant scope.** **Owner decision required:** real model-backed assistant (choose connection/model and scoped data reads) vs local keyword help. At minimum make custom instructions effective or remove the misleading field/claims, and replace fake recent-actions/history behavior with real redacted Activity or clear labels. Done when tests demonstrate instructions affect answers (or UI no longer offers them), no private chat data loads, and claims in plan/design match.
7. **F-09 and F-10 — Diagnostics fixes.** Pass `params: { max_tokens: 450, temperature: 0.2 }` to `complete`; scope disclosure list to the current room and add `job`/Job diagnostics to Activity labels/filters. **Owner decision:** whether disclosure history should remain global in a global Settings location or be per-character (recommend per-character, matching the screen). Done when outgoing payload assertions include limits/temperature and two-room disclosure/Activity tests pass.
8. **F-08 — CHARX `ccdefault:` preservation.** Preserve a default main icon when no portrait is supplied; keep replacement behavior with a portrait. Done with round-trip tests both ways.
9. **F-11 — Installed-tool last-run tracking.** Update/derive last run for every built-in from actual tool activity; test memory/character/view/comfy/notes and restart.
10. **F-06 — Fix views test timing.** Wait for focus scroll/layout to settle before setting `scrollTop=80`; keep the assertion and payload checks; verify phone and mouse runs pass.

**Pending owner decisions only where expected behavior is genuinely ambiguous:** Pause scope for in-flight requests (F-02); whether event rules are implemented now or relabelled planned (F-03); Popup Assistant model-backed vs local help and any data scope (F-04); diagnostics disclosure list per-room vs global (F-10); whether tree backups should retain all Canvas save versions or only current state (recommended: all, F-07). All other corrections are unambiguous defects or test/release blockers.
