# Continuing Bloom

**25 December · Practical Pi Web App builder & character delegation** · Connected Pi Agent ([server/pi-agent.mjs](../server/pi-agent.mjs), [src/pi-agent.tsx](../src/pi-agent.tsx)) directly to Bloom’s multi-file **Web Apps** (`vault_apps` + `vault_app_files`) and added opt-in per-character delegation in main chat (**Settings → Apps → Pi web app builder**):
- **Standalone Pi Web App creation, code map & surgical patching:** Target a room (`New web app in <Room>`) to create new single- or multi-file Web Apps (`webapp_propose_create`), or target an installed Web App to inspect its structural code map (`webapp_map`: DOM IDs, script/style links, `data-bloom` bindings, CSS variables/classes, JS function/class/export symbols), read/write/delete bundle files (`webapp_read_file`, `webapp_write_file`, `webapp_delete_file`), and apply exact `find`/`replace` patches (`webapp_patch_file`) alongside `vault_inspect_app` and `vault_propose_edit`. Proposals stage `index.html` + bundle assets (`pi_proposals.files_json`, `kind = 'create' | 'edit'`), serve multi-file previews at `/pi-proposal-preview` + `/pi-proposal-asset/`, and install/update atomically with version rollback.
- **Character delegation (`pi_list_webapps`, `pi_build_webapp`):** Off by default per character (`room_tool_options.pi_webapps`). When enabled in **Settings → Apps → Pi web app builder** (and Canvas is not paused), the character can delegate Web App creation or updates to an isolated `0.2`-temperature Pi subagent turn that reuses the active turn’s held endpoint slot (preventing `llama-swap` queue deadlocks and honoring chat **Stop**), records the coding session in Pi Agent (`<Character> · Web Apps`), renders an inline Preview / Install / Open card on the assistant reply ([src/chat.tsx](../src/chat.tsx)), and returns only a compact metadata receipt so raw HTML never enters roleplay context. Also escaped `reloadToken` (`<` → `\u003c`) in `/vault-app` `revBridge` ([server/index.mjs](../server/index.mjs)).
- **Verified (simulated):** `npm run plan:comments` (0 open), `npm run check`, `npm run build`, `npm test` (75 files, 398 tests passed, including multi-file creation, `webapp_map`, `webapp_patch_file`, `/pi-proposal-asset/`, and `llama-swap` delegated chat runs in [tests/pi-agent.test.mjs](../tests/pi-agent.test.mjs)), and Firefox Playwright runs for `CHECK_PI=1` (320, 390, 844 × 390 and 1280 px + Settings toggle + inline delegated Web App install), `CHECK_PLAN=1`, `CHECK_ACTIVITY=1`, and default `npm run test:browser`. Physical phone/laptop LAN and live-model checks remain due.

## Earlier 25 December 2026 · Pi Agent (PR #77)

PR #77 landed in the #68–87 integration at `98c6090`. [Pi Agent](PI-AGENT.md) already has independent sessions and a real agent loop. The initial tool list is empty until a saved Vault app is attached. Then it can inspect that item and propose a reviewed edit. Broader Bloom tools remain unimplemented. The original implementation prompt is historical.

Checked `node --test tests/pi-agent.test.mjs` and `CHECK_PI=1 npm run test:browser` with simulated provider responses at 320, 390, 844 × 390 and 1280 px. A live model, phone and laptop were not exercised in this check.

## Start here · 24 December 2026 · Compact desktop chat

- **Implemented (`docs/REMOTE-AGENT.md`)**: Compact desktop chat (`CompactLiveView` in `src/live-view.tsx`, compact mode in `src/chat.tsx` & `src/main.tsx`, responsive styles in `src/chat-mobile.css`) keeps the illustrated desktop visible alongside the latest assistant reply, native `LiveView` meters/choices (append-to-draft, respects `Hide on this device`), and the single native composer with 1-action switching to **Full chat** and **Hide chat**.
- **Verified (simulated)**: `npm run build`, `npm run check`, `npm test`, `git diff --check`, and separate Firefox browser runs for `CHECK_VALUES` (two unrelated fixtures at 320/390/landscape/1280 + stream/Stop + reference pane), `CHECK_COMPOSER`, `CHECK_RECOVERY`, `CHECK_DESKTOP_APPEARANCE`, `CHECK_VIEWS`, and `CHECK_PLAN`. Physical phone/laptop LAN and live-model checks remain due.

## Start here · 23 December 2026, evening

**Pi Agent** · The original assignment shipped in PR #77. See the 25 December checkpoint above.

**For a remote coding agent** · Choose the [implementation assignment](REMOTE-AGENT.md) to build compact desktop chat, or the [audit prompt](PR-GUIDE.md#prompt-for-a-fresh-agent) to verify current behavior only. When assigned the implementation, use its finish line. The local checkout notes below describe the pre-publication state. A GitHub clone containing these files can work independently.

**Release rehearsal** · Built an isolated copy of the publish list. TypeScript, all 72 test files, display diagnostic and Firefox VALUES, COMPOSER, RECOVERY, DESKTOP_APPEARANCE, VIEWS and PLAN passed before the proposed implementation. npm registry DNS was unavailable. Used a copy of the installed modules matching the declared direct versions and the installed Firefox runtime. A network install on a fresh runner remains unverified.

**Resume in this working tree.** Local `main` is based on `8adaa8e` after PRs #59–67. Desktop appearance, shared values, model feedback and browser recording include uncommitted changes and new files. Run `git status -sb` and check for `server/values.mjs`, `src/decoration-frame.tsx`, `scripts/check-display-feedback.mjs` and `tests/shared-values.mjs`. A clean checkout of that commit alone lacks this work. Preserve local edits. Keep reports, audit archives, captures and personal data out of commits.

**Next task** · Verify what the user actually sees when the chat window closes. Read [the fresh-agent prompt](PR-GUIDE.md#prompt-for-a-fresh-agent), [desktop brief](INTERACTIVE-DESKTOP.md) and [roadmap](ROADMAP.md#next-pr). Shared values and display feedback are already implemented. The goal is a character-designed desktop that still works when the transcript is tucked away. Keep the native composer, history, Canvas and independent applications. Do not revive Scene mode or hard-code a visual novel.

1. **Reproduce the missing meters.** The [earlier Firefox reproduction](TOOL-FEEDBACK-REVIEW.md#when-the-desktop-stays-open-and-chat-closes) matched the owner screenshot. Desktop **Toggle chat** unmounts the native Live view inside `ChatPane`. The decoration remains. Only narration, dialogue and chapter were bound there. The meters and choices belonged exclusively to the panel. A painted “tap to continue” had no action. Reopening chat restored the meters.
2. **Make that case repeatable.** The current `CHECK_VALUES` example binds a value on both surfaces. Add a separate panel-only meter case to `tests/shared-values.mjs`. Check open, hidden and reopened chat, plus the phone sheet down and raised. Record what remains visible and usable on each device. Distinguish the current behavior from a future design decision about keeping controls on the desktop.
3. **Check the real model separately.** Restart the updated server and refresh both clients before testing. Keep LAN HTTPS on `0.0.0.0:3003` per AGENTS.md. Use fresh test chats for a radio booth and an unrelated workspace. Give the model a goal without naming tools. Compare Activity and Inspect with each actual screen after an update, a branch switch and a reload. Record errors, retries and elapsed time. Do not modify the original app or its saves.
4. **Before touch and events (PR 2)** review value clearing and lifetime, what a tap does locally, and when it may fill a draft or send to the character. These choices are open. Keep the full-screen decoration inert and use bounded host controls for interactions. Preserve ordinary taps without repeated permission prompts. Screen inspection and AI capture are separate proposals.

### Quick verification

Run in `bloom-a` with Node 22.13 or newer and Playwright Firefox installed. The browser harness uses a disposable profile and simulated model. Keep recordings outside the repo.

```sh
npm run plan:comments
npm run build
npm run check
npm test
node scripts/check-display-feedback.mjs
shots=$(mktemp -d)
SHOTS="$shots" RECORD_VIDEO=1 CHECK_VALUES=1 npm run test:browser
printf 'Screenshots and video in %s\n' "$shots"
```

**Results of this handoff check** · Zero open plan comments. In an isolated copy, build matched the existing manifest, TypeScript passed, all 72 test files passed and the [diagnostic](TOOL-FEEDBACK-REVIEW.md) showed resolved values, a structured rejection and the final-pass warning. Firefox passed at 320 and 1280 px. A 1280 × 720 WebM was confirmed with ffprobe. This run did not test a live provider, physical devices or screen readers. The hidden-chat reproduction above was a separate earlier experiment.

**What the AI knows** · Reads distinguish authored defaults from resolved values. `values_read` reports targets and the last display action on the selected path. `visibility: "unknown"` is literal. The server cannot see the user's pixels. `stats.timings` gives aggregate provider and tool times with counts. Playwright records the test browser. Bloom’s manual screenshot saves to Files. Neither gives the character automatic screen access.

**Separate unresolved report** · A Cloud Shell user reported “Waiting for the model” until Stop. No reproduction or cause confirmed. If investigating, compare a direct session and the proxied session, then trace provider completion, `/api/events` delivery, `src/events.ts` and pending text in `src/chat.tsx`. Keep this separate from the desktop issue.

## Implementation details and previous checks

**Checkpoint · Shared display values (interactive desktop PR 1)** · Implemented branch-scoped named display values (`server/values.mjs`, `display_values`, one snapshot per assistant turn), explicit `data-bloom="name"` decoration bindings with a validated sandbox postMessage session (`server/index.mjs`, `src/decoration-frame.tsx`, `src/desktop-appearance.mjs`), Live view `bind` rendering for `text`/`stat`/`meter` blocks (`server/views.mjs`, `src/live-view.tsx`), and the default-on `values_read`/`values_set` model tools staged with the reply (`server/app-tools.mjs`, `server/prompt.mjs`, `server/core.mjs`, `server/activity.mjs`, `server/trees.mjs`, `server/installed-apps.mjs`). Values inherit at forks, clones and tree backups, start empty in new chats, and block under Live views or Desktop styling Pause. Unbound names are stored and reported honestly; value changes never rewrite decoration HTML, change its revision, replace the iframe or alter the view scene. Verified with `node --test tests/shared-values.test.mjs`, `CHECK_VALUES=1 npm run test:browser`, `CHECK_VIEWS`, `CHECK_DESKTOP_APPEARANCE`, `CHECK_PLAN`, `CHECK_ACTIVITY`, `CHECK_APPS`, `CHECK_THEME`, `CHECK_MENUS`, `CHECK_LINKS`, `CHECK_CANVAS_VAULT`, `npm run plan:comments` (0 open), `npm run check`, `npm run build`, `npm test` (71 files, 356 tests passed) and `git diff --check`; simulated Firefox only. Live model tool choice, physical phone and laptop checks and screen-reader review remain due. PR 2 (touch and events) awaits owner decisions on value lifetime, click behavior and automatic delivery.

**Desktop and Live view receipts** · Check Activity for the exact reply. Reading desktop settings and reading HTML have separate labels on new calls. Inspect shows when a reply made no desktop update request. Existing receipts still use the old labels. A panel-only change is valid and never implies a decoration write. Keep the two layers independent. Do not auto-apply changes inferred from prose.

**Editing an existing decoration** · The current prompt indicates whether a decoration exists. `desktop_read` with `decoration="chat"` returns scoped HTML, revision and an optional next offset. `desktop_update` accepts `decorationRevision` and an array of literal `decorationEdits` with `find` and `replace`. The scoped write goes through Desktop history. Test with `node tests/decoration-tools.test.mjs` and `CHECK_DESKTOP_APPEARANCE=1 npm run test:browser`. Verify on a real provider that the character actually requested an edit. A natural-language confirmation alone cannot change rendered HTML.

**Live view and Desktop styling** · Use the prompt changes in `server/prompt.mjs` and tool descriptions in `server/app-tools.mjs`. Restart the server and refresh clients before testing a local model. A Live view is a branch panel, Canvas is reply HTML and a desktop decoration is a separate noninteractive overlay. The panel uses the chat’s still wallpaper, falling back to the portrait for HTML backgrounds. Verify combined actions with `node tests/views.test.mjs` and `CHECK_VIEWS=1 npm run test:browser`. Use the owner’s request without feeding the model an exact script. Record which actions it chose. Keep the normal Stop button and automatic placement.

**Checkpoint · Desktop appearance inheritance & default-on AI desktop styling** · Implemented scoped desktop appearance (`This chat → Room default → automatic glass`), chat/room wallpapers, transparent ambient HTML decorations (`/api/decoration`), default-on AI cosmetic styling tools (`desktop_read`, `desktop_update`, no per-character permission gate, globally pausable via **Settings → Apps → Desktop styling**), and lossless versioned **Theme & desktop history** (in the main **Wallpaper** popup and **Settings → Theme → Desktop history**; **Chat menu → Appearance** stays focused on user chat theming) with 1-tap **Undo** and **Restore** (`server/desktop-appearance.mjs`, `src/desktop-appearance.mjs`, `server/app-tools.mjs`, `server/core.mjs`, `server/index.mjs`, `src/theme.tsx`, `src/apps.tsx`, `src/main.tsx`). Per owner decisions, Appearance, Theme and Wallpaper expose only **This chat | Room default** (no Bloom-level default selector and no Bloom-wide wallpaper scope). Verified with `node --test tests/desktop-appearance.test.mjs` and `CHECK_DESKTOP_APPEARANCE=1 npm run test:browser` (320 px phone, 1280 px desktop split-view isolation, 3+1 chat inheritance, reload persistence, ambient decoration overlay, Desktop history Undo, and draft/turn preservation). Restart the server and refresh clients after pulling. Physical phone, laptop, and live model verification remains due. The owner retired Neon’s Scene mode and paused the recovery audit. The [radio booth](CHAT-PRESENTATION.md) remains a future acceptance test of general desktop features.

**Local integration** · All nine PR heads in the 23 December fetch (#59–67) are ancestors of local main through `b6a6a56`. The final #67 merge preserves speaker-aware comparisons, retry identity, branch links, valid summary references, group arrival boundaries, app copies and empty group starts. Check `git status -sb` and `git log -1 --oneline` before starting. Confirm the target checkout has `server/vault-edit.mjs` and `tests/vault-bound-chat.test.mjs` before relying on the local app work. Never overwrite pending work. GitHub publication is separate.

**Preserve** · The existing composer, branch history, Live view, Canvas, Edit app, app-specific chats, Vault versions and saves must keep working. Read [the desktop code map](ROADMAP.md#virtual-desktop-audit) and [permission boundaries](APPLICATION-CONTROLS.md#chat-presentation-and-canvas). Keep new desktop settings independent of the user’s app data and permissions. Do not restore a Transcript / Scene switch.

**Verify** · Start with `npm run plan:comments`, then `npm run check`, `npm run build` and `npm test`. Run `CHECK_DESKTOP_APPEARANCE=1 npm run test:browser` and `CHECK_PLAN=1 npm run test:browser` and repeat separately with `CHECK_MENUS`, `CHECK_THEME`, `CHECK_CANVAS_VAULT`, `CHECK_LINKS`, `CHECK_VIEWS` and `CHECK_VALUES`. Use disposable data. Keep LAN testing on the phone and laptop distinct from simulated Firefox checks.

**22 December · Integration review** · The [roadmap](ROADMAP.md#december-integration-review) covers all 18 PRs, including #55, #57 and #58. Use [the new controls](APPLICATION-CONTROLS.md#media-and-tool-access) and run the HORDE, COMFY and ACCESS browser scenarios with simulated services before testing real providers. The base was `4f3e5eb`. Run `npm run check`, `npm run build`, `npm test` and `bash tests/publish.sh`. Run browser checks individually, starting with LINKS, CANVAS_VAULT, APPS, THEME and DIAGNOSTICS. Pause a task from another device, reconnect and compare Last run. Restart the server and refresh both clients together.

**22 December · App links** · Read [the event contract](APPLICATION-CONTROLS.md#app-links). Run `node --test tests/vault-links.test.mjs` and `CHECK_LINKS=1 npm run test:browser`. The letter and map in `tests/vault-links.mjs` demonstrate separate approvals for sharing a location and asking the character about it. Restart the server and refresh both clients for the new bridge. Live provider and device checks remain due.

**22 December · App recovery and publishing** · Run `node --test tests/vault-chat.test.mjs` and `CHECK_CANVAS_VAULT=1 npm run test:browser` for conversation recovery after app removal. For [independent model tasks](APPLICATION-CONTROLS.md#independent-model-tasks), check `server/vault-tasks.mjs`, `src/vault-task.tsx` and `node --test tests/vault-tasks.test.mjs tests/swap-queue.test.mjs`. Restart the server for the task table and refresh the client for the new bridge. The publisher reports the accepted commit after Git succeeds. Use `bash tests/publish.sh` to exercise it against a disposable local remote.

**22 December · Local rules and Ask** · PRs #42 and #43 add sent phrases, timer checks and redacted chat activity in local help. Run `node --test tests/reactive-event-rules.test.mjs tests/popup-assistant.test.mjs` and the Apps and Popup browser checks. Older rule receipts have no event ID. Upgrade adds that column before creating the deduplication index. Keep catalog descriptions separate from executable rules.

**22 December · HTML recovery** · A shared reader in `server/canvas-html.mjs` handles fenced documents and complete raw HTML in existing replies. No migration or regeneration is needed. Restart the Node server and refresh the client together. Test with `node --test tests/canvas-html.test.mjs` and `CHECK_CANVAS_VAULT=1 npm run test:browser`.

**22 December · App chat** · Ask for a standalone chat app using the [reply bridge](APPLICATION-CONTROLS.md#model-access-for-html-apps). Test with `node --test tests/vault-chat.test.mjs tests/swap-queue.test.mjs` and `CHECK_CANVAS_VAULT=1 npm run test:browser`. This shares one reply at a time with the installed app. User-initiated sends can use a dedicated blank chat. Background proposals go to review. Pause covers this bridge. Assignment A now covers all six built-ins. Test LAN reconnect and real models before extending access.

**22 December · HTML apps and wallpapers** · Ask for a single self-contained HTML document in chat. Install app adds a room-local Vault window to Home and desktop Apps. Set wallpaper applies the preview to phone, desktop or both. Use Wallpaper → Reset wallpaper for the current display. Run `node --test tests/html-apps.test.mjs tests/canvas-vault.test.mjs` and `CHECK_CANVAS_VAULT=1 npm run test:browser`. If loopback is denied the HTTP test exercises the same handler in process. Verify real phone, laptop and provider separately. CHARX (B) and Live view test (C) are fixed here. Check the remote base before assigning those PRs. A remains first in the repair queue.

**22 December · Working on a PR?** Start with the [fresh-agent guide](PR-GUIDE.md). F-07 (backups), F-08 (CHARX), F-06 (Live view phone test), and F-02 (built-in Pause enforcement) are repaired in this checkout. Diagnostics (D, F-09/F-10) and Last run activity (E, F-11) are also repaired. Check the current source before relying on older status notes.

**Start with the [current repair queue](ROADMAP.md#current-tasks--21-december-2026).** The [integration findings](INTEGRATION-FINDINGS.md) cover PRs #7–37 at `9f16ce5`. Reuse the [audit brief](INTEGRATION-AUDIT.md) to reproduce findings. Later changes through `903e3b4` supersede parts of the report. The publisher is repaired locally and Ask has moved clear of phone Hard Stop. Verify Pause enforcement first. Use explicit grant revocation until that works.

**21 December update** · The latest flow starts comparisons on an assistant reply. Stage a variant, then tap Start. Switch model is single-select. Use the model detail pages for full sampler controls. Also check buffered streaming, per-model author’s notes and direct uploads. The [Pi and Aider evaluation](ROADMAP.md#app-builder-with-interchangeable-coding-tools) is planned after app access and backup repairs. Neither tool is required to develop Bloom.

**Earlier checkpoint · 19 December 2026** · PRs #7–37 delivered these changes, with gaps documented in the findings. They include unified permission inspection and activity, the one-time Live view helper, Canvas versions and HTML Vault, CHARX cards, character Trash, chat paging, job diagnostics, gallery thumbnails and media range streaming, theme presets, Atmosphere, desktop grid, prompt macros, sampler constraints, conditional context rules, reactive event rules, Popup Assistant, V3 asset metadata editing, transcript import preview, memory edit conflicts, backup preview, stable model favorites, selected path text export, room note drafts and media output recovery. The original host's private folders, cards, screenshots, reports and other repositories are unnecessary for development.

Bloom is a single-owner browser desktop for character and game conversations, local model testing and creative tools. Prioritize real phone use, with laptop support throughout. Keep the full-width taskbar, the phone launcher under the raised chat and desktop menus attached to their chat window. Preserve native chat, drafts, permission controls and Stop when a character changes the interface.

**Owner direction · 21 December** · See [Living desktop and shared models](ROADMAP.md#living-desktop-and-shared-models). Independent HTML apps, reversible desktop changes and shared model access are planned. Verify the runtime with a small saved app before judging how well a model can build one. The repair queue still comes first.

Keep standard chat readable after a custom interface disappears. See [rooms, apps and world saves](ROADMAP.md#rooms-apps-and-world-saves) before changing Vault storage. App availability and save sharing are separate choices. Only participating apps should follow a story branch. The first proposed test uses one private save. Reset and live shared worlds remain open.

## PRs 59–67 · 23 December

See [December integration review](ROADMAP.md#december-integration-review). The combined regression in `tests/group-chat.test.mjs` covers newcomer prompts, model comparisons, repeated regenerations, cloned group history and paged speaker attribution. `tests/pages.test.mjs` checks that summary preview includes older dialogue even when it is off screen. Check these on the phone and laptop with a real provider. Voice & continuity currently targets solo chats. Group rooms use manual speakers and keep tools off.

## Other workstreams

Read the [chat extension review](CHAT-EXTENSIONS.md) before changing prompt assembly or comparison storage. One mock model with two temperature variants already works. Arbitrary context variants and per-run extension execution remain proposals. Preserve old comparison snapshots and verify Pause for every new execution path.

New group members see events from arrival by default. Apply per-participant visibility before assembling prompts or retrieving earlier events. The [character consistency experiment](ROADMAP.md#character-consistency-experiment) is exploratory. Keep the existing model-directed memory behavior during the experiment.

For [group chat](ROADMAP.md#group-chat), preserve the original rooms when creating an independent group or changing its cast. Review how `server/core.mjs` resolves the room card and how `server/prompt.mjs` attributes earlier dialogue. Configurable session cloning is planned. Default to copying the current experience and let the user fine-tune the new room afterward. The existing restore path in `server/trees.mjs` stays in the original room.

1. Read [AGENTS.md](../AGENTS.md), the [living design](design/language.md) and the [plan](PROJECT-PLAN.md). The plan's **Today** and **Next** paragraphs distinguish shipped behavior and goals. Historical test counts and old parity notes describe individual milestones. See [menu placement](MENU-PARITY.md) and [application permissions](APPLICATION-CONTROLS.md) when touching either.
2. Run `npm run plan:comments` on the installation you are working on. A fresh clone has no owner feedback. Preserve topic IDs. Update the design, plan and relevant companion docs when decisions change, then regenerate the client and printable plan.
3. Use Node 22.13+ and OpenSSL. The shipped client runs with `./start.sh`. For an isolated test installation use `BLOOM_A_DATA="$(mktemp -d)" PORT=3004 ./start.sh`. Both bind HTTPS on 0.0.0.0. The usual port is 3003. Restart the running server after backend changes. Rebuild and reload after changing client code or the plan.
4. Use a trusted LAN. Every permitted client can control the installation, including human-operated Ovis panes when configured. There is no development password. Keep the server off public networks. The default database is in `~/.bloom-a` and includes provider secrets. Stop the server before copying the data directory. Backups inside the database only protect against changes within that database.
5. Start a chat with Sakura and a tool-capable model (Live views are on by default, pausable in **Settings → Apps → Live views**). Ask for a journey with four map stops, a lantern meter and two choices. Take a route, regenerate, then revisit the first answer. Check the marker, meter and draft. Use the simulated test below if a model is unavailable.
6. Open **Settings → Apps → Permissions & activity** and expand the relevant permission. Compare the offered tools with a normal send. In **Chat menu → Activity**, check the outcome, filter by app or branch and verify that an unsent draft survives. Use Notes access for original lookup receipts and the source reply for reviews. The current history shows the last 30 actions per chat. Restart the server and reload the generated client together.
7. For a DeepSeek V4.1 Flash vLLM stream that only appears after Stop, follow [VLLM-DEBUG.md](VLLM-DEBUG.md) and run `node scripts/diagnose-vllm.mjs bloom` before testing the real endpoint.

## One-time view helper

Tap the view title → **Update with a helper**. Choose a tool-capable base model and one control. Ask to reduce the lantern meter by two. **Update once** applies the result directly and leaves the conversation and draft in place. The model choice lasts one request. Local swaps may unload a large dialogue model. Automatic delegation and persistent helper preferences remain open decisions.

- `updateView` in [core](../server/core.mjs) shares scheduling, cancellation and generation history. The [Live view module](../server/views.mjs) restricts input, validates the response and appends a revision only at a childless assistant tip. Fork earlier turns first. [Tree backups](../server/trees.mjs) preserve revisions and omit permissions.
- Use [server tests](../tests/views.test.mjs) for payload isolation, stale targets, duplicate calls, Stop, queue revocation and restore. [Browser checks](../tests/views.mjs) cover picker sizing, focus, scroll, private fields, draft and reload. Verify a real tool-capable provider, local swap, lock and Stop on both devices.

## Earlier verification backlog

Verify Pause across devices during a queued and a running model task. Confirm that a cancelled task leaves Last run unchanged, then resume and run once. Check the new Canvas history restore regression in `tests/backup.test.mjs` when changing recovery. Follow up on the physical phone and laptop with tool-capable provider calls and helper updates, large video playback and seeks, restart and Trash recovery, and the newer rule and diagnostics surfaces. Record model, devices and remaining gaps before proposing more automatic behavior.

## Implementation backlog

The order below is a recommendation. The [roadmap](ROADMAP.md) keeps the original phases and earlier checks.

| Area | Already in the checkout | Remaining work |
| --- | --- | --- |
| Views and app access | Scoped Notes reads, reviewed card and artwork proposals, one reviewed Canvas result, host-rendered views, unified permissions and redacted activity, enforced built-in Pause across devices (F-02), the one-time helper with local state, and opt-in single-job diagnostics (`server/diagnostics.mjs`) | Verify diagnostic disclosure scope, per-job cancellation across rooms, and scoped file edits (read-only, reviewed proposals, and direct edits with history) on two devices. |
| Canvas and reusable apps | Inline and expanded HTML, versioned per-turn saves with undo/restore/clear, branch-isolated save history, room-wide picker, download, soft delete/Trash, Save to Apps (single-file HTML Vault with versions and rollback), installed tools manager, durable event rules and a reviewed result bridge | Verify restored Canvas histories on both devices, connect approved app events, then add multi-file bundles, package import/export and background execution. |
| Assistant and memory | Character and Assistant presets, editable prompts, per-character cross-chat memories, search, deletion and stale edit protection, lightweight Popup Assistant | Sakura onboarding, assistant history lookups, previewable edits, optional custom memory providers. Chunked rolling summaries for oversized prompts (up to 16 sequential chunks with Stop support) are implemented; verify quality on live models. |
| Chat and prompt | Branch tree, remembered descendants, independent split-view branch cursors, versions separate from swipes, context-only edits (including pinning, reordering, role changes and conditional context rules), transcript import preview, selected path text export, summaries, inspector, backups with on-demand preview and persistent run statistics | Finer token counts and large-history performance. |
| Cards and lore | V2/V3 editing, CHARX import/export, V3 asset metadata editor, portraits and separate wallpapers, history, personas, card lore, standalone books and character Trash | Check imported lore placement and round trips. Visual before-and-after artwork comparisons and CHARX default main icon preservation are in this checkout. |
| Models and Studio | Shared stars with stable ordering across refreshes, presets, top-level Add API, in-place connection editing, direct local engine detection, provider translations, staged reply comparisons with shared seeds, cross-chat local scheduling, llama-swap controls, ComfyUI workflows, Gallery and media output recovery | Remaining engine-specific constraints. Local server config editing and stage audio, video and Live2D are later goals. |
| Notes and Files · blueprint §6.3 | Room Notes → Keep draft, Update draft, Discard or Copy to Files. Shared Files → New file, Upload, Import, Search, Preview, Save, History, Download, Save a copy and Trash. | Physical device checks and verified model edits after scoped access |
| Shell and release | Mobile and desktop layouts, two chat windows, theme controls, curated theme presets, wallpaper Gallery picker with independent crop and fit, server jobs, event replay and SQLite | Verify grid focus, notifications and room isolation, server paging for message bodies, physical playback checks, migration preview and rollback, backup drills and PWA checks. Electron is optional. |

**Owner boundaries** · Ship only Sakura and Pi. Keep imported characters private. Start comparisons from saved replies and avoid a dedicated RPG switch. No generic shell or Ovis tools for models. Elevated operation is deferred to one owner-designated Pi profile behind authenticated, restricted access. Character names and Assistant presets confer no such privilege. The reference project's filler apps are out of scope.

## Code map

| Work | Entry points |
| --- | --- |
| Startup, sync and jobs | `server/index.mjs`, `server/lan.mjs`, `server/core.mjs`, `server/events.mjs`, `src/main.tsx`, `src/events.ts` |
| Chat state, snapshots and prompts | `server/trees.mjs`, `server/context.mjs`, `server/prompt.mjs`, `server/memory.mjs`, `src/chat.tsx`, `src/inspector.tsx`, `src/drafts.ts` |
| Apps and view rendering | `server/activity.mjs`, `src/activity.tsx`, `server/app-access.mjs`, `server/app-tools.mjs`, `server/character-edits.mjs`, `server/canvas.mjs`, `server/views.mjs`, `server/values.mjs`, `server/desktop-appearance.mjs`, `src/live-view.tsx`, `src/live-view.css`, `src/decoration-frame.tsx` |
| Comparison and routing | `server/comparisons.mjs`, `server/swap-queue.mjs`, `server/inference.mjs`, `server/providers.mjs`, `server/engines.mjs`, `src/compare.tsx` |
| Media and local services | `server/media.mjs`, `server/comfy.mjs`, `server/diagnostics.mjs`, `server/llamaswap.mjs`, `server/ovis.mjs` |
| Project Plan | `docs/PROJECT-PLAN.md`, `server/plan.mjs`, `plan-html.mjs`, `src/plan.tsx`, `build.mjs` |

## Verification

21 December · The build, type check, release dry run and local publish tests passed. Firefox passed Project Plan, comparison, job diagnostics and recovery. Of 243 automated tests, 242 passed. The Canvas Vault HTTP test could not bind loopback in the restricted environment. Rerun it on a host with listener access. Live endpoints, physical devices and the current GitHub tip remain unverified.

The following results are historical snapshots from separate milestones. Check the current repair queue above for later corrections.

Merged feature branch (all open PRs) · Production build, TypeScript and 239 automated tests passed. Firefox default, Project Plan and the Activity, Access, Canvas, Apps, Diagnostics, Pages, Trash, CHARX, Atmosphere, Grid, Theme, Connections, Character, Compare, Popup, Assets, Transcript, Memguard, Backup, Favorites, Plaintext, Notedrafts and Outputs scenarios passed. `CHECK_VIEWS=1` fails at the helper scroll assertion (scrollTop 80 → 238) and fails identically on PR #8 alone, so it is pre-existing in that PR. Physical devices and live providers still need verification.

Character Trash · Characters → Edit → Data moves a character to Trash after confirmation. Characters → Trash restores the same room, including chats, artwork, history and permissions. Keep one active character and block busy rooms. Test restart, competing changes and recovery on both devices.

Verified · 173 automated tests, TypeScript, production build, launcher and publish checks, Firefox scenarios including `CHECK_TRASH=1 npm run test:browser` at 320, 390 and 1280 px, and HTTPS reconnect passed. Restart, stale revision and restore token, pending generation, last active character and recovery checks passed. Trash hides rooms without erasing data or revoking access. Verify competing edits and lock-screen recovery on a physical phone and laptop.

Paging long chats · Chat opens at the newest messages. Load earlier messages in batches without changing the active branch or prompt. Chats → Stats requests generation details in pages of 20. Search and branch filtering apply before paging. Test scroll position, restored history and device reconnects.

Verified · 173 automated tests, TypeScript, production build, launcher and publish checks, Firefox scenarios including `CHECK_PAGES=1 npm run test:browser` at 320, 390 and 1280 px, and HTTPS reconnect passed. The 122-message fixture loads 50 messages initially and keeps the reading position while adding earlier messages. Stats requests up to 20 records per page. Export retained all 21 sets of generation settings. Compact threads now page full message bodies from the server (`pageSize`, default 50, configurable in Settings → System & Media), hydrate earlier pages via `turnPage`, and search all stored messages server-side via `searchTurns`. Profile larger libraries on a physical phone and laptop.

CHARX cards · Characters → Import accepts V3 CHARX archives with card.json and embedded assets. Edit → Data downloads the saved V3 card, portrait and referenced embedded files. Never fetch remote references or unpack paths on disk. Test round trips, invalid archives and downloads on both devices.

Verified · 175 automated tests, TypeScript, production build, launcher and publish checks, Firefox scenarios including `CHECK_CHARX=1 npm run test:browser` at 320, 390 and 1280 px, and HTTPS reconnect passed. The round trip covers stored and deflated ZIP entries, current artwork, inert remote links, missing assets and unsafe paths. Limit both archive and expanded size to 24 MiB, entries to 512 and portraits to 8 MiB. Check more third-party archives and native file pickers on a physical phone and laptop.

Compare a saved card before restoring · TypeScript, build, 172 automated tests, simulated Herdr, local publication and Firefox (default, character editing and plan) passed. Card history proposal implemented. Characters → Edit → History → Compare loads only the selected comparison. Read changed fields as text, check affected artwork slots and return without losing the editor draft. Restore requires confirmation and the reviewed revision. Firefox checked widths from 320 to 1920 px, draft retention, long text, cancellation and a remote edit that required another comparison. Check the keyboard, artwork and conflicting edits on a physical phone and laptop.

Gallery media streaming · TypeScript, build, 174 automated tests, simulated Herdr, local publication and Firefox (default, Studio, character editing and plan) passed. Release plan proposal implemented for original media. GET streams from one open file and supports a single closed, open-ended or suffix byte range. HEAD returns metadata only. Firefox verified a suffix read in Gallery. Disposable HTTPS checks covered ten cancelled streams followed by seeks, HEAD and unsatisfiable ranges. Malformed or multipart requests fall back to full downloads. Check large video playback and repeated seeks on the physical phone and laptop.

Unified permissions and activity · TypeScript, the production build, 173 automated tests, 29 Firefox scenarios, the two-session HTTPS reconnect test, simulated Herdr and local publishing checks passed. The import scenario used the two shipped starters. Firefox covered widths from 320 to 1920 px, including an extra 125% UI scale check at 320 and 390 px. A disposable database created on the previous main revision (`e467b7e`) retained its chat, grants and Notes receipt after upgrade. Physical devices and live providers still need verification.

The one-time helper · Build, manifest verification, TypeScript, 177 Node tests, Firefox Project Plan, comparison and both Live view scenarios, plus the two-session HTTPS reconnect test passed. On a proxied host, include the host’s own private test address in both `NO_PROXY` and `no_proxy` for reconnect testing. The helper still needs live model and hardware checks.

V3 asset metadata · Characters → Edit → Data shows one V3 asset at a time. Edit name, type, extension and URI, reorder entries or confirm removal. Keep extra fields and raw JSON. Never fetch asset URLs. Verify invalid JSON repair and phone navigation.

Verified · 172 automated tests, TypeScript, production build, launcher and publish checks, Firefox scenarios including `CHECK_ASSETS=1 npm run test:browser` at 320, 390 and 1280 px, and HTTPS reconnect passed. The visual editor preserved extra keys, ordering and custom URI text across a save. Invalid JSON remains available for repair. Check long metadata, the native selector and keyboard on a physical phone and laptop.

Transcript preview · Chats → Import chat previews JSON on this device. Review the selected path, edit the title and confirm a new chat for the current character. Keep only message text, roles and timestamps. Cancel discards the preview. Check invalid paths, repeated imports and phone layout.

Verified · 174 automated tests, TypeScript, production build, launcher and publish checks, Firefox scenarios including `CHECK_TRANSCRIPT=1 npm run test:browser` at 320, 390 and 1280 px, and HTTPS reconnect passed. Cancellation sent no transcript request. The selected path alone was imported. Missing parents, duplicate IDs and cycles were rejected. Native file selection and keyboard behavior still need a physical phone and laptop check.

Memory edit conflicts · Characters → Edit → Memory and Prompt inspector → Memory preserve a draft when the saved entry changes elsewhere. Review the latest text or move the draft to a new entry. A changed entry needs a new delete confirmation. Check simultaneous changes on phone and laptop.

Verified · 173 automated tests, TypeScript, production build, launcher and publish checks, Firefox scenarios including `CHECK_MEMGUARD=1 npm run test:browser` at 320, 390 and 1280 px, and HTTPS reconnect passed. Two independent Firefox sessions over local HTTPS kept the draft separate from a competing edit. Tests covered competing changes, deletion during editing, draft recovery, restart, equal timestamps and cross-room attempts. Reload older clients before editing. Verify simultaneous edits on a physical phone and laptop.

Backup preview · Chats → Stats → Local backups previews saved counts on demand. No dialogue, prompts, image bytes or game state leave the server in the preview. Restore still creates a separate chat. Keep the backup picker separate from generation history so a Stats refresh cannot duplicate it. Check selection changes, removal on another device and scrolling at 320 px.

Verified · 174 automated tests, TypeScript, production build, launcher and publish checks, Firefox scenarios including `CHECK_BACKUP=1 npm run test:browser` at 320, 390 and 1280 px, and HTTPS reconnect passed. The disposable three-ending test edited every alternative, restarted and restored two independent copies with labels, revisions, image, context overrides and generation settings intact. Two Firefox sessions over local HTTPS verified that a delayed response cannot replace another selection. Check a large disposable tree on a physical phone and laptop.

Model favorite ordering · Owner follow-up on shared stars. Keep the latest tap visible in Models and Switch model while the server saves it, even when another refresh starts. Check delayed responses, quick repeated taps and a change from another device at phone and laptop sizes.

Verified · 171 automated tests, TypeScript, production build, launcher and publish checks, Firefox scenarios including `CHECK_FAVORITES=1 npm run test:browser` at 320, 390 and 1280 px, and HTTPS reconnect passed. The 320 px overlap test failed on main and passed here. Three rapid taps preserved the latest intent and a rejected write reverted. Two Firefox contexts exchanged ten changes over local HTTPS. Verify touch input and live model swaps on a physical phone and laptop.

Selected path text export · Chats → Stats → Text previews just the selected path for a plain text download. Review a snapshot before downloading conversation.txt. Use generic speakers, keep message text and literal placeholders, and omit other branches, separate reasoning, assistant Canvas blocks, pictures and settings. The text itself may contain personal details. JSON still exports the full thread. Check the exact download, edits, cancellation and narrow screens.

Verified · 174 automated tests, TypeScript, production build, launcher and publish checks, Firefox scenarios including `CHECK_PLAINTEXT=1 npm run test:browser` at 320, 390 and 1280 px, and HTTPS reconnect passed. Firefox verified cancellation, a competing edit, exact text download and the existing full JSON export. The formatter preserved 10,000 messages in order. Check native downloads and large previews on a physical phone and laptop.

Room note drafts · Notes → Keep draft holds the current edit in this tab for its room and note, including one new note per room. Reopening Notes resumes the last kept draft. Save writes to the server, while Discard asks before removing a kept draft. Check room switches, conflicting saves and reload. Reloading or closing the tab clears kept drafts.

Verified · 171 automated tests, TypeScript, production build, launcher and publish checks, Firefox scenarios including `CHECK_NOTEDRAFTS=1 npm run test:browser` at 320, 390 and 1280 px, and HTTPS reconnect passed. The browser test covered two rooms, kept edits, discard, reload, storage and outgoing requests. Two Firefox sessions over local HTTPS verified that a competing save left both versions recoverable. Check keyboard, tab eviction and reload warnings on a physical phone and laptop.

Media output recovery · Media Studio keeps saved outputs with their original job when later downloads fail, Stop wins or Bloom restarts. Check Queue and the originating chat for the saved count and the failure state. Recovery uses local records only. It never reruns the workflow, approves a request or applies a wallpaper.

Verified · 174 automated tests, TypeScript, production build, launcher and publish checks, Firefox scenarios including `CHECK_OUTPUTS=1 npm run test:browser` at 320, 390 and 1280 px, and HTTPS reconnect passed. A simulated third download failure left both earlier outputs linked. Stop, deletion during a batch, room isolation and pending approval checks passed. A forced shutdown during the second download preserved the first file through two restarts without remote calls or wallpaper changes. A disposable database recovered 20,000 ordered links across 10,000 jobs. Check live workflows and touch behavior on a physical phone and laptop.

The earlier December 18 release file set rebuilt identically with the installed dependencies and passed TypeScript, 171 automated tests and the Project Plan and Live view browser scenarios. The publish test also loaded the backend and checked documentation links in a fresh local clone.

Run from the repository root. The default browser scenario and each named scenario run separately. Firefox uses a disposable database and simulated endpoints. The publishing test uses a local Git remote.

```sh
npm install
npx playwright install firefox
npm run build
npm run check
npm test
npm run test:browser
CHECK_PLAN=1 npm run test:browser
CHECK_ACTIVITY=1 npm run test:browser
CHECK_VIEWS=1 npm run test:browser
CHECK_VIEWS=1 VIEW_MOUSE=1 npm run test:browser
bash tests/herdr.sh
bash tests/publish.sh
./publish-github.sh --dry-run
```

For related changes, use one flag at a time with `npm run test:browser`. Examples include `CHECK_ACCESS=1`, `CHECK_CHARACTER=1`, `CHECK_CANVAS=1`, `CHECK_CANVAS_VAULT=1`, `CHECK_COMPARE=1`, `CHECK_SSE=1`, `CHECK_LLAMASWAP=1`, `CHECK_COMFY=1` and `CHECK_DIAGNOSTICS=1`. Run `npm run test:reconnect` on a host able to bind a LAN port. See [publishing](../README.md#publishing) for the owner's push command.

### Still needs live verification

The owner confirmed synchronized streaming from either device and working Codex chat in Ovis. Record model, devices, result and remaining gaps for the following checks.

- **Phone and laptop** — Open the keyboard halfway through a long reply. Check reading position, safe areas, mobile drag, rotation, app switching, split chat, lock, reconnect and Stop. Drafts are local to a browser and chat. The selected branch is currently shared.
- **Tool-capable provider** — Try a permitted Note, stale artwork proposal, preference recall after deleting the source chat, one Canvas result and ten view updates. Revoke during a request and check Activity, the provider payload and the restored branch. A restored chat starts with empty activity and no chat grants. Room grants still apply.
- **Local GPU** — Overlap comparisons in two chats. Start with the loaded base and presets, then a large cold model. Check shared seeds, repeats, failure recovery, queue order, settings, speed and Stop against the provider. Test a real ComfyUI image and video, interrupt and reconnect.
- **Recovery** — Use disposable data. Check a conflicting Files edit, repeated import, a whole-tree restore and a separate data-directory restore. Confirm chat grants stay off and room grants still apply on a restored chat. Verify normal generation statistics and saved comparison inputs after a restart.
