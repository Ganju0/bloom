# Bloom cleanup · 26 December

## Engineering and Canvas · current checkpoint

**Owner direction** · A one-off belongs in Canvas history. On desktop open a movable window beside chat. On phone keep it in the message unless a popup was requested. Dismissal must preserve unsaved input. The assistant can install a standalone app or open a room app. Manual promotion lives in Canvas. [Application controls](APPLICATION-CONTROLS.md) describes the scope of actions and temporary issue reports.

**Reproduce** · Run `npm run bench:library` with Node 22.23.2 for an in-memory fixture of 120 rooms, 2,000 messages and 150 branches. These are samples on the development host before and during the pass. They predict neither physical device latency nor real model speed.

| Measurement | Before | After |
| --- | ---: | ---: |
| Import | 22,581 ms | 10.53 ms |
| Create branches | 3,787 ms | 498 ms |
| Library read, median | 5.42 ms | 1.46 ms |
| Compact thread, median | 44.93 ms | 10.20 ms |
| Previous page, median | 2.38 ms | 0.50 ms |
| Split view with Notes, 17 streaming updates, Chromium total React render time | 39.4 ms | 5.4 ms |
| Split view with Notes, 17 draft changes, Chromium total React render time | 53.8 ms | 5.8 ms |

The two split-view checks went from 17 unrelated window updates to zero. Sample transfer sizes were 1,085,332 bytes raw and 68,108 bytes compressed for a chat snapshot. For 200 streaming checkpoints the full events were 491,872 bytes and the incremental events were 38,641. Reconnect starts from full state. Search now reaches older hits beyond 200 without returning every excerpt up front.

**Storage** · Created a synthetic database with the previous main at `8bdf89b`, including edited chat history, a branch, Notes, memory and a saved app. Opened and reopened it under schema version 2. Compared table contents for all 2,037 rows across 22 populated tables. Integrity and foreign key checks passed at each stage. Covered failed upgrades, retry, process interruption and a newer unsupported schema separately. The owner's database was not used.

**Checks** · Build, client and server type checks and 519 Node tests passed. The Chromium functional baseline passed 64 scenarios. Coverage across Firefox, WebKit and Chromium includes focused reruns on successive builds. All three passed Canvas, installed apps, deep paging, Project Plan, native HTTPS reconnect and Stop, streaming, Agents typing and the legacy Ovis typing fixture. The automated Agents adapter simulates the protocol. No signed-in session was used. Firefox sometimes discarded an intercepted request in the sampler test. Delaying the browser read before dispatch resolved it on all three engines. The isolated Herdr and publisher tests and local GitHub dry run passed. Keep the separate visual review and physical checks open.

**Real model** · Qwen4-35B-A3B-EXL3 through llama-swap exercised a one-off compass, requested phone popup, standalone bell, opening Notes and reopening the installed bell. The first compass had a recursive render loop. After a general failure report, Qwen read the temporary issue category and applied two targeted edits. Checked the needle at 390 and 1366 pixels and verified persisted state. A second test checked a bound tide value, a follow-up change in the same decoration and a theme restore. Two consecutive live runs passed the six checks after an earlier exact-answer mismatch on an otherwise correct Notes write. An additional run exposed a diagnostic error at the four-round action limit. The runner had rejected Bloom’s normal text-only final answer as missing tools. The regression exercises all four rounds, checks the final answer has no declarations and still requires a real display change. Generated code and model responses can still fail. ComfyUI was checked for availability only during this pass.

**Still to verify** · On WebKit a rapid 390 → 1280 resize produced a 296 ms p95 frame delay during typing, compared with 16 ms at each steady size. No characters were lost. Try physical rotation, the on-screen keyboard, background and wake, two-device Stop and a signed-in Agents conversation. Confirm the owner’s actual model follows the intended interaction in a long chat. Check the two host-only screenshot reports in Project Plan. No private reports ship in Git.

## Room continuity and recovery

**Scope** · TypeScript, build and 485 Node tests passed. Recovery tests include a server restart, last chat replacement, attachment and tree backup restoration, stale deletion, restore and purge tokens, a busy reply, separate room Trash, original app ticket expiry and retained memory and model statistics. The cross-device browser scenario changes the server state directly and checks that the original Settings window remains mounted.

**Integrated run** · Firefox passed 65 of 66 public scenarios together. The DEFAULT scenario timed out once at the legacy Ovis remote composer after a workspace switch and passed separately. Retain that caveat. The separate first-use Sakura scenario, simulated Herdr launcher and publish script tests passed. At 10 checkpoints per second, the phone and split views each committed 17 times for 17 checkpoints. Background generation caused no visible commits. The later compatibility check simulates an older server that still permanently deletes chats. The new UI disables the old action, uses archiveChat after restart and accepts previous clients on the upgraded server as soft archive only.

**Browser coverage** · CHAT_TRASH, MEMORY, DESKTOP_APPEARANCE, ATMOSPHERE, VALUES and BUBBLES passed on Firefox 146, Chromium 145 and WebKit 26. WebKit used a temporary Playwright copy with Debian’s missing libwoff1 library. No host package was installed. These were browser viewports. The owner’s previous physical runs predate this change. On the shipped still image, the lowest measured ratio behind a user message across 390 and 1366 px rose from 1.51 to 6.64. This check uses the actual text color and pixels under lines of text. It does not certify all artwork or manual opacity settings.

**Host checks** · Native HTTPS EventSource reconnect and Stop passed with a disposable provider. Five live checks passed against Qwen4-35B-A3B-EXL3 through llama-swap. They covered a reply, scoped Notes read and write, Canvas edit and a same-seed comparison at two temperatures on that one loaded model. The comparison checks what Bloom sent and recorded. It cannot establish how the backend used the seed. A separate two-turn Sakura run used the default card and a plain-language request. Qwen created a shared clock and changed it from 11:47 PM to 11:49 PM in two Chromium clients. The clock was visible in Compact chat and behind the full-height transcript on the phone viewport. An authored desktop decoration stays behind windows. The prompt now explains that distinction. No automatic mode switch.

**Studio** · A live ComfyUI preview and a six-frame MP4 passed through Studio and Gallery. Bloom attached the clip to a Stage cue in a disposable database. The clip used solid-color frames and the ComfyUI output prefix `BloomDiagnostics/Studio-Test`. A full diffusion run, signed-in agent CLIs and physical acceptance remain separate. The live Bloom database and server were left running as found.

**Earlier follow-up verification** · TypeScript, build, 86 Node test files, both first-use paths in Ask and the isolated Herdr and publisher tests passed. The first run passed 62 of 64 public Firefox scenarios. The two updated checks passed in focused reruns. A complete repeat on the same final build passed 64 of 64 in Firefox 146.0.1. The client and plan hashes matched the packaged files on main, and the publish dry run passed. PROVIDERS now checks that a branch can send On while the Models default still reads Off. ACCESS waits for host persistence and checks the exact chat visibility override, the unchanged room list and effective tool grants. STAGE checks a playing synthetic WebM through hide, restore, reduced motion and reload. In the combined streaming profile there were 17 phone commits, 17 split commits and zero background commits for 17 checkpoints. Historical prose was never reparsed in this fixture. The final stream profile recorded 37 ms of phone render time and 80 ms in split view across those checkpoints.

The owner installation has a local screenshot review under Project Plan. The test database, report and screenshots stay out of Git. The earlier session could not run live comparisons, ComfyUI, native reconnect, Chromium or WebKit. The new checks above supersede that limitation. Simulated provider tests exercise Bloom’s handlers. The earlier physical-device reports predate these changes.

## Integrated checkpoint

The [app review](APP-USABILITY.md) covers all 14 built-ins. The [goal ledger](GOAL-LEDGER.md) reconciles 41 plan topics and 56 numbered pin references. The first pass closed two of 13 distinct gaps. The combined follow-up addresses the other eleven. Separate holds and unverified behavior are recorded there. Private screenshots and the interactive before/after report stay local to Project Plan.

Work from A–F is integrated. Standalone Pi supports independent canvases and session controls. The measurements favored targeted rendering changes. Prioritize physical typing, safe areas and keyboard, cross-device Stop and reconnect, local Qwen comparisons, Studio output and model tool receipts. Keep host permissions unchanged during testing.

### Device and Ovis follow-up

Use [Diagnostics](../README.md#test-on-a-phone-tablet-or-laptop) from Home or Apps on a trusted development host. The earlier inset change could grow the bottom bar to 68 px. The first fix still left a strip of root background at the bottom on a simulated inset. Browser fitting now controls the bottom edge. SAFE_AREA verifies the last visible pixel belongs to the 34 px bar. The DEVICE scenario checks the report flow in chat and Ovis, including input privacy, automatic receipts, retry after a failed save, reload during recording, normal launch and download-only operation. The host suite correctly reported Chromium, WebKit and native reconnect as blocked in this runner. Firefox used temporary data and the real in-process handlers. Real provider and ComfyUI trials, live quota reads and tab eviction remain separate checks.

**Physical runs · 26 December** · The phone and laptop each measured a 34 px bar with no gap inside the viewport and received three separate stream updates. The owner reports the visible strip appears gone. The phone scroll sample measured 60.2 fps and the laptop 28.8 fps, each unchanged between glass and solid. The laptop recorded 53 Ovis inputs with median 21.4 ms, p95 76.8 ms and maximum 198.6 ms to the next frame callback. The largest stall ended before the next poll. This trace cannot attribute the delay to a particular handler, GPU work or another browser task. Repeat with the updated editor and check input dispatch and supported long-task metrics. Keep keyboard, rotation and background recovery on the physical checklist.

CODEX reproduced transcript loss on tab return. A temporary fallback, empty native response or 503 now preserves recent dialogue in the mounted Ovis window. Verify the current account's limits and keyboard clearance with the real harness. Browser tests use simulated limits. The usage header supports local Codex and Antigravity.

The typing benchmark initially counted a new poll response flushed during an input event as draft work. That run had one changed row, one poll and one list traversal. The updated probe checks each response array for repeat visits, checks for obsolete row renders and caps total list visits at the number of polls. In an isolated negative control, removing transcript memoization caused 101 repeat list traversals in a 100-key trial and failed the check as intended.

#### Busy Codex conversations

The owner reported intermittent typing delays and the raw terminal appearing before a reply. CODEX reproduced an unstructured scrollback turn hiding parsed dialogue. The check now delays identification to verify that a command field never appears first, verifies clean dialogue before sending anything, and checks the refresh acknowledgement and deeper read. Fallback recovery keeps overlapping excerpts only within an identified pane. A genuine native transcript replaces them.

OVIS_TOOLS renders 244 tool and shell calls with large output across three messages. Closed groups reduced the chat from 986 to 14 DOM elements. The 100-key input p95 was 2 ms in both matched phone-viewport runs. Expanded details survive a poll. The separate OVIS_TYPING rerun retained 1,600 characters, zero historical message renders and a highest per-case p95 of 14 ms inline and 27 ms expanded. These are simulated frame delays. The owner then reproduced the delay on the actual laptop. The development host now saves a recording automatically when it finishes.

#### Follow-up after the laptop recording

In the 16 OVIS_TYPING cases, the two editors preserved 1,600 characters per pass during polls, selection changes and streaming. The native editor eliminated all 3,184 changes to the active textarea’s underlying text nodes. The median of the four inline p95 readings went from 13.5 to 12.5 ms at 1280 px and 4.5 to 4 ms at 390 px. The expanded figures went from 29.5 to 28.5 ms and stayed at 6 ms respectively. Frame gaps of at least 50 ms across all cases went from 9 to 12. There is no clear improvement in elapsed frame time. Check the new recording metrics on the affected browser.

The build, TypeScript, 79 Node test files and Firefox DEVICE, PLAN, CODEX, OVIS_TOOLS, OVIS_TYPING and SAFE_AREA passed after the device report change. The device tests used temporary data with in-process host handlers. Reloading after a simulated failed upload preserved the latest feedback under one receipt. Reloading with a new recording in progress created another receipt. A normal launch with the URL shortcut stayed local. Repeat on hardware after a server restart.

#### Native history arriving while typing

The second physical laptop trace lasted 32.5 seconds. At 18.64 seconds the first full transcript followed ten fallback responses. The first 81 inputs had a median of 8.9 ms and a p95 of 26.2 ms to the next frame callback. For the 71 after that transition the median was 234.9 ms, p95 was 1,395.4 ms and the maximum was 1,547.9 ms. The largest synchronous input dispatch was 1.2 ms. Chrome observed 28 long tasks, the longest 1,037 ms. The trace did not record task attribution or how much history was displayed.

OVIS_ARRIVAL switches from an excerpt to 641 messages plus a group of 100 tools on a 390 px phone and a 1,272 px desktop. Initial transcript elements fell from 4,484 to 215. Earlier rows load on upward scroll or by button, then release at the end. The test checks draft selection, the reader’s location after prepending and receiving another reply, and access to the first message. Browser Find sees only loaded rows. The full received conversation stays in memory. Later recordings include counts with the transcript and reply frame events. The simulator did not reproduce the full hardware delay. Compare a second transition on the laptop before marking typing fixed.

#### Cold start and run status

The owner reported good typing after the history change and missing Codex history before the first send. The installed Ovis plugin can respond with empty scrollback while it cannot identify the thread. OVIS_STARTUP verifies a deeper first read, native replacement, a bounded labeled text preview on same-tab reload, exclusion of tools and drafts, a session change in the same pane, a confirmed empty new history and operation without lifetime evidence. No message is sent by recovery. OVIS_STATUS covers a 320 px Working indicator with usage, Needs input, Antigravity thinking and completion, skipping redundant terminal reads and an explicit terminal switch. The build, type check, 79 Node test files, whitespace check and publish dry run passed. Firefox passed OVIS_STARTUP, OVIS_STATUS, CODEX, OVIS_ARRIVAL, OVIS_TOOLS, OVIS_TYPING, DEVICE, DEFAULT and PLAN. The owner reports the laptop typing improvement. Check startup and working status on hardware after restarting the server. The direct provider proposal lives in [the roadmap](ROADMAP.md).

### Matched measurements

Ovis used four- and 320-turn simulated panes at 390 and 1280 px with 100 measured keys per condition, a 22 ms delay, and one two-second poll per condition. All 1,600 characters arrived in order. Synchronous transcript passes from typing fell from 1,600 to zero, and row renders from 259,200 to zero. A poll can still update a changed row. Times below are milliseconds from input to the next animation frame for 320 turns. Browser scheduling and painting vary. Firefox did not expose long-task entries.

| Pane | Median before → after | p95 before → after |
| --- | --- | --- |
| Phone inline, idle | 7 → 1 | 14 → 5 |
| Phone inline, streaming | 10 → 1 | 17 → 5 |
| Phone expanded, idle | 8 → 1 | 14 → 6 |
| Phone expanded, streaming | 8 → 1 | 15 → 9 |
| Desktop inline, idle | 7 → 1 | 16 → 6 |
| Desktop inline, streaming | 8 → 1 | 15 → 12 |
| Desktop expanded, idle | 9 → 5 | 15 → 25 |
| Desktop expanded, streaming | 11 → 1 | 20 → 26 |

The expanded desktop editor remains variable, with an isolated p95 of 60 ms. Hiding its duplicate inline composer in a separate eight-run experiment had overlapping results, so the visual treatment stays unchanged. Measure actual input delay and frame timing on the laptop before changing the glass.

A separate production profiling build simulated 100 chat chunks with reasoning. The phone and split views received 17 checkpoints each. React commits fell from 33 to 17 in each view. Repeated Markdown parses of unchanged history fell from 816 and 1,632 respectively to zero. Unrelated Notes work totaled about one millisecond. Background generation caused zero root commits. The checks also verify final text, reasoning, drafts and pane isolation.

### Verification

The build, TypeScript check, 79 Node test files, all 58 public Firefox scenarios across the suite and focused reruns, and whitespace check passed. The host recorded 422 individual tests. The revised Ovis benchmark preserved all 1,600 characters with zero repeat list visits or historical row renders. The local comment queue was empty. The existing publishing script includes the new source, tests, script and Markdown documents. It excludes local reports and private files. No push or deployment.

```sh
npm run build
npm run check
npm test
BLOOM_TEST_WORKERS=3 npm run test:matrix
BLOOM_TEST_BROWSER=firefox,chromium,webkit npm run test:matrix -- COMPOSER SAFE_AREA SETTINGS PI
./publish-github.sh --dry-run
```

The matrix prints a new results directory with logs, captures and results.json. It runs benchmarks separately. OPENBLOOM requires a private migration snapshot and is opt-in. Firefox 146.0.1 used simulated providers. The runner denied Chromium startup and WebKit lacked libwoff2dec.so.1.0.2. The native HTTPS reconnect test stopped at network interface enumeration. Two HTTP test suites used the same application handlers in process after loopback binding was denied. Physical phone and laptop checks and live model endpoints still require an accessible installation.

## Original assignments

Proposal for two bursts of agent time. Start from the latest integrated main. Baseline inspected at `81ce624`. Time boxes are scheduling targets, not usage guarantees. Use one coordinator and up to three independent workers when capacity permits. Run the same assignments serially if needed.

## Coordinator prompt

> Coordinate the Bloom cleanup in docs/CLEANUP-SPRINT.md. Record the base commit. Assign each active lane a separate branch or worktree and exclusive file ownership. Use Astra at xhigh where available for the first three investigations and difficult reviews. Give each worker the common prompt and its lane. Keep going through verification, fixes and integration without waiting on routine choices. Checkpoint after each usable change. Do not deploy or push main. If a limit interrupts work, leave the exact next command, current branch and evidence path.

## Common worker prompt

> Read AGENTS.md, your lane here, current design decisions and relevant plan topics. Check actual source before trusting historical milestones. Reproduce with disposable fixtures, implement the smallest coherent change and verify it. Save baseline and result with identical inputs. Report files changed, commands, results, limitations and a proposed plan/design update to the coordinator. Use dedicated test modules and scoped styles. Coordinate shared edits before touching main.tsx, core.mjs, menus.tsx, global CSS or the browser harness. Keep generated assets local for testing. The coordinator owns shared wiring, planner updates and final regenerated outputs. Never use personal sessions, send live agent prompts or exercise host tools against the owner's machine.

## First allowance · protect the last hour for integration

**A · Ovis latency, start first.** Own src/ovis.tsx and Ovis-specific tests/styles. Reproduce typing during a long synthetic Markdown/code transcript and two-second polling. Test inline and expanded editors, idle and streaming, 390 and 1280 px. Measure at least 100 keystrokes after warm-up, input-to-next-frame median/p95, transcript render counts, long tasks and dropped or reordered characters. Compare short and long transcripts. Look at draft state, visibleTurns.map, prose parsing, polling identity and layout effects. Isolate the composer or memoize stable transcript parts as evidence warrants. Never debounce visible typing. Preserve IME composition, selection, pane switching, scroll position, resizing, send exactly once and Codex fallback. Target zero unchanged transcript renders from draft-only edits and p95 under 50 ms on the same test host. Report actual results even if the target is missed.

**B · Recover goals.** Read-only source audit. Own a concise goal ledger. Reconcile all 41 stable IDs and 56 original UI pins with owner overrides, design, controls, handoff, tests and current code. Include later decisions outside the plan. Start with thinking-levels, popup-assistant, custom-apps, operator and compact chat. For each requirement give source, observable acceptance check, evidence, status and next action. Separate shipped, partial, missing, superseded, intentionally deferred and unverified. Report unique confirmed omissions separately from stale labels. Preserve original rationale. Do not delete diaries or infer completion from a passing mock.

**C · Desktop and settings inventory.** Use the 14 appList entries in src/api.ts plus generated apps. Inspect actual window widths at 1280 and 1920 desktop, resized narrow windows, split and 320/390 phone. Record one core task per app, clicks, redundant navigation, clipped actions, wasted space and before captures. Map every setting to its underlying storage and scope. Distinguish shortcuts from duplicate editors and defaults from per-chat overrides. Rank the three highest impact repairs. Deliver the map and concrete changes for lane D. Avoid broad visual rewrites.

Coordinator runs baseline checks, records failures, reviews A first and folds B/C into the existing plan. If there is time, begin D on a clean base. Stop starting new work near a reset.

## Second allowance · assign against the integrated baseline

**D · Navigation and desktop layouts.** One worker owns Settings and shared shell wiring. Keep global defaults, access and jobs in Settings. Models owns connections, presets and model statistics. System owns resource monitoring. Remove redundant launcher rows where Apps already suffices. Preserve useful contextual jumps with a clear way back. Do not merge unrelated scopes. Other workers each own one app from C with separate files. Use window width for adaptive navigation, list/detail panes and resizable content where the task benefits. Preserve mobile swipe and keyboard behavior. Recheck the exact before tasks, click counts and narrow windows.

**E · Streaming performance.** Profile active chat, split view and background generation. Count actual checkpoint frequency, React commits and time spent in unrelated windows. Server writes are already rate-limited. Optimize only demonstrated hotspots. Preserve cross-device sync, final text, reasoning, reconnect, Stop, drafts and branch isolation. Coordinate any shell edits with D. Re-run A's benchmark.

**F · Shared agent actions.** Compare Pi and character tool inventories, schema, execution, room scope, grants, revocation and receipts. Extract one existing action end to end with identical behavior in both, preferably Canvas read and revision-checked edit. Keep Pi sessions independent and require a concrete target. Test stale targets, wrong rooms, Pause, Stop and model-visible results. No expanded host permissions or unrelated core rewrite. If time remains extract the next related action. Leave a tested seam for later work.

## Integration gate

Rebase one lane at a time. Run npm run plan:comments, npm run build, npm run check, npm test, git diff --check and separate CHECK_PLAN=1, CHECK_APPS=1, CHECK_PI=1, CHECK_CANVAS=1 and affected browser scenarios with npm run test:browser. Keep SHOTS outside the repo. Verify the actual Ovis typing scenario independently. Run ./publish-github.sh --dry-run on local main after integration. Review permission and data changes. Record real devices, real providers and simulated results separately. Prioritize phone keyboard, laptop typing, app switching, long chats, cancellation and reconnect. Never publish a password-free host-enabled instance as a public preview.

## Every app gets a usability pass

Owner priority · Clean up existing workflows before adding features. The flags below are starting points. Passing a related test does not establish usability. Inspect populated and empty views, measure taps and input latency, and repeat the same task after edits. Record issues, evidence and fixes or explicit outstanding gaps per app. Use wide, narrow resized, split and phone views. Inspect clipping, wasted space, hierarchy, duplicate settings, keyboard clearance, selection and scroll recovery.

| App | Task to inspect | Related browser coverage |
| --- | --- | --- |
| Media Studio | Find a workflow, adjust parameters, queue, inspect progress, compare outputs and reuse an image without losing inputs | COMFY, OUTPUTS, HORDE, ASSETS |
| Characters | Search 100+ cards, edit card and artwork, switch sections, save and reopen | CHARACTER, CHARX, PERSONAS |
| Chats | Find a named or starred branch in a large tree, preview, switch and return without losing position | BRANCHES, PAGES, BACKUP, TRANSCRIPT |
| Models | Find loaded and favorite models, inspect stats and edit a custom preset | FAVORITES, PROVIDERS, SAMPLERS |
| llama-swap | Locate active model, load status, queue and resource use | LLAMASWAP |
| Canvas | Reopen a previous result, compare versions, promote to an app and recover | CANVAS, CANVAS_VAULT |
| Lorebooks | Find an entry, change its activation and check the prompt | LORE, PROMPT |
| Files | Navigate a large listing, preview, edit and restore | FILES, ACCESS |
| Notes | Switch long drafts and return with edits intact | NOTEDRAFTS, ACCESS |
| System | Find the resource bottleneck and check refresh stability | Inspect manually and add missing assertions |
| Ovis | Type while a long conversation updates, expand and switch panes | Default scenario, CODEX, lane A |
| Pi Agent | Switch sessions, inspect progress and stop a disposable task | PI |
| Project Plan | Find a topic, change document, comment and return | PLAN |
| Settings | Locate a permission, see its scope and undo it | APPS, ACCESS, THEME |

Also check regular and compact chat, the desktop and taskbar, popup assistant, installed Web Apps and shared pickers. Count a surface as reviewed only after completing its task or recording a specific blocker. Use the owner's already loaded Qwen4 EXL3 for live model checks when reachable, with isolated test data, no host actions and no unnecessary model swaps. Label simulated results separately.
