# Bloom goal ledger · 26 December cleanup

**41 stable topics, 56 pin numbers and 13 distinct gaps at audit. All 13 now have implementations.** The last eleven reached the combined build after PR #88. This count measures specific user outcomes. Full parity and release readiness require separate verification. Review the remaining limits in each row and run the live and device checks in the handoff.

The [plan](PROJECT-PLAN.md) supplies each row’s original goal, blueprint sections and pin references. Later owner decisions in the [design](design/language.md), [application controls](APPLICATION-CONTROLS.md) and [Pi assignment](PI-AGENT.md) take precedence. The [menu map](MENU-PARITY.md), [handoff](HANDOFF.md) and [roadmap](ROADMAP.md) contain earlier snapshots. Keep those records. Four **Planned** labels at the start of this audit understated working code in `thinking-levels`, `popup-assistant`, `world-saves` and `custom-apps`. The older `operator` decision and compact chat assignment also predate working features.

## Outcomes at audit and current status

| Gap | Source and acceptance check | Current evidence and next action |
| --- | --- | --- |
| 1 | Thinking levels · Inspect a draft and sent prompt and see the actual effort. | **Fixed.** The same provider-shaped parameters now drive Inspect and the request, including saved comparison candidates. Extensions preserve OpenRouter effort and Ollama Off. See `inspect-thinking.test.mjs` and Firefox PROMPT. |
| 2 | Thinking levels · Two branches using one model retain different levels through reload and restore. | **Fixed.** The host saves thinking mode, named effort and budget per branch and exact model or preset. Descendants inherit settings. Reset restores model defaults. `branch-thinking.test.mjs` covers independent branches, stale writes, restart, historical settings and restore. Firefox PROMPT and SAMPLERS verify request behavior. |
| 3 | Thinking levels · A catalog naming a parameter without allowed values should avoid unsupported choices. | **Fixed.** `server/inference.mjs` previously inferred three or five levels. `src/samplers.tsx` now offers Auto, On, Off and a probe. A saved effort absent from the catalog stays visible as Unverified. Check a partial response with `thinking-levels.test.mjs` and `samplers.mjs`. |
| 4 | Popup assistant · Apply saved instructions and app guidance for a model answer with no implicit transcript reads. | **Implemented.** Customize saves instructions. Model answers use those and relevant help pages. The default Local mode stays offline. The model receives no tools or implicit transcript. See assistant-model.test.mjs and POPUP. |
| 5 | Popup assistant · On first launch Sakura demonstrates Bloom and offers to help. Declining preserves anonymous help. | **Implemented.** First opening of Ask offers a small interactive Sakura example and an opt-in choice. Existing customizations skip it. Check both CHECK_POPUP=1 and CHECK_POPUP=SAKURA through a reload. |
| 6 | Application controls → Popup assistant · Approve a bounded history read, preview a targeted correction, apply and undo. | **Implemented.** Review messages allows a one-use preview of up to eight eligible plain dialogue messages in visible text or model context. Choose an answer or one correction. Recheck the branch before disclosure and after generation, Apply and Undo. See assistant-model.test.mjs and POPUP. |
| 7 | Group chat · Cloning appearance recreates the selected desktop without modifying its source. | **Implemented.** Group appearance snapshots include room and chat art, framing, styles and decoration even without conversation copy. Test source and clone independently in desktop-workflows.test.mjs. |
| 8 | Design → Named desktop configurations · Style one window, composer or taskbar independently while preserving reset. | **Implemented.** Theme separates all windows, one app, composer, taskbar and popups with scope and reset. ATMOSPHERE now checks the replacement surface controls and existing styles, alongside DESKTOP_APPEARANCE and THEME. Check contrast with real art. |
| 9 | Same decision · An authorized character can name, save and switch configurations, then the owner can undo. | **Implemented.** desktop_config saves a new name or applies an existing same-room look on a matching revision. Owner Undo covers both. Only a manual configuration can rearrange windows. See desktop-workflows.test.mjs. |
| 10 | Design → Desktop inheritance · Two campaigns in one room can inherit and override different visible apps. | **Implemented.** Visible apps persists on the host for This chat or Room default. Restore inheritance without touching grants. See desktop-workflows.test.mjs, DESKTOP_APPEARANCE and ACCESS. |
| 11 | Pi assignment → Canvas · Pi presents two independent canvases, receives a selection and revises the right one. | **Implemented.** Unpinned Pi can list, create, inspect and revise session canvases. Review a selection before Send result, then restore or save to Apps. PI and pi-workspace.test.mjs check two canvases and stale results. |
| 12 | Pi assignment → Workspace · Find and fork a session, manage its context, use project instructions and skills, steer a run and inspect progress. | **Implemented.** Pi session search, transcript and settings forks, manual recap with full history restore, instructions, text skills, steering, follow-ups and a 50-run display are implemented. See PI and pi-workspace.test.mjs. Test a real model separately. |
| 13 | Media · Review a reaction prompt, preview its loop and save it to the stage. | **Implemented.** Gallery → Reactions drafts prompts, previews an imported or generated clip, saves a cue, hides it or restores an older version. STAGE plays a synthetic WebM in Firefox and checks reduced motion. stage.test.mjs verifies ownership and version conflicts. Live ComfyUI, real phone codecs, local audio and optional Live2D remain open. |

## Topic checks

**Shipped** means the named behavior has a reachable implementation. **Partial** points to a gap or a narrower delivered scope. **Unverified** needs observed results. Source names below refer to modules under `src/` or `server/`. Test names refer to `tests/` and identify evidence or a way to repeat the check. Every row still needs real-device verification where applicable.

| Plan ID | Status | Observable behavior, evidence and next check |
| --- | --- | --- |
| `vision` | Unverified | Keep chat visible while editing a card and checking System. `main.tsx`, `apps.tsx`, `browser.mjs`. Repeat the full phone/laptop journey, respecting device-local drafts. |
| `planning` | Shipped | Search a topic, view a report, return to the draft, resolve and reopen feedback. `plan.tsx`, `plan.mjs`, `plan.test.mjs`. Check private comments stay out of print. |
| `boundaries` | Shipped | Fresh database seeds Sakura and Pi. LAN HTTPS binds without login. `starters.json`, `lan.mjs`, `lan.test.mjs`. Check private imports stay local. See the host decision below. |
| `phone` | Shipped | Drag Peek, Half and Full, scroll Home, minimize and close separately, reach Hard Stop. `chat.tsx`, `main.tsx`, `composer.mjs`. Check keyboard, safe areas and reversed gestures on a phone. |
| `windows` | Shipped | Keep one working layout per device and room. Tile four windows, cycle focus, open a hidden reply from its notification. `desktop-layout.mjs`, `main.tsx`, `desktop-grid.mjs`. Test left-edge menus in split view. |
| `ergonomics` | Unverified | Cards use full-width prose and quick controls keep Auto and limits accessible. `chat.tsx`, `menus.tsx`, `samplers.mjs`. Measure visible prose, swipe/slider conflicts and iOS input zoom. |
| `atmosphere` | Shipped | Crop phone and laptop separately, save a visual default without wallpaper, then reset. `theme.tsx`, `desktop-appearance.mjs`, `glass.test.mjs`. Measure contrast on varied art. |
| `isolation` | Shipped | Switch rooms while generating and recover only the original notes, drafts and apps. `drafts.ts`, `main.tsx`, `notedrafts.mjs`. Verify explicit sharing separately. |
| `group-chat` | Shipped | Clone or start fresh, select a member or use round-robin/least recent, compare with member models, check newcomer cutoff. `group.tsx`, `core.mjs`, `group-chat.test.mjs`. Keep group tools off. |
| `character-continuity` | Shipped | Refine, trial and discard or keep one voice change for a solo chat or cast member. `consistency.tsx`, `consistency.test.mjs`. Check voice cue and dialogue budget on siblings. |
| `memory-scope` | Shipped | Recall a preference only on permitted search after deleting its source chat. `memory.mjs`, `memory.tsx`, `memguard.test.mjs`. Race two edits and check role defaults. |
| `branches` | Shipped | Name, star, search and reopen an ending in split view. `history.tsx`, `trees.mjs`, `branch-cursors.test.mjs`. Restore descendants, model and speed previews from backup. |
| `writing` | Shipped | Edit in place, restore a version and compare correction, guidance and raw continuation. `chat.tsx`, `prompt.mjs`, `core.test.mjs`. Verify the suffix on a supporting model. |
| `thinking-levels` | Shipped | Chat and Samplers offer detected levels, a probe and fallback. `inference.mjs`, `providers.mjs`, `thinking-levels.test.mjs`. Check branch inheritance against shared Models defaults, backup restore and comparison runs. |
| `cards` | Shipped | Find one card among hundreds, edit art and metadata, compare and restore, round-trip CHARX. `editor.tsx`, `character-edit.tsx`, `charx.test.mjs`. Test a concurrent save. |
| `lore` | Shipped | Apply a persona to one branch and overlap room, chat and global books without duplicate text. `personas.tsx`, `lore.mjs`, `books.test.mjs`. Compare timer and placement in Inspect and send. |
| `prompt` | Shipped | Exclude, replace, pin, reorder and conditionally insert content without changing transcript. `context-editor.tsx`, `prompt.mjs`, `context-advanced.test.mjs`. Check positioned lore and recorded dice. |
| `context-limits` | Shipped | Confirm Auto fallback, warning, manual override and optional oldest-half summary. `summary.tsx`, `prompt.mjs`, `chunked-summaries.test.mjs`. Stop a chunk and undo without losing dialogue. |
| `statistics` | Shipped | Disconnect an API and reopen a continuation’s saved settings and usage. `history.tsx`, `metrics.mjs`, `core.test.mjs`. Check estimates and unknowns against provider counters. |
| `models` | Shipped | Edit a connection, star a model and reopen its custom preset. `apps.tsx`, `model-detail.tsx`, `connection-editing.test.mjs`. Test two devices and overlapping refreshes. |
| `tuning` | Shipped | Change sampling without reload and compare redacted JSON with sent parameters. `samplers.tsx`, `providers.mjs`, `samplers.mjs`. Verify explicit settings on mixed engines. |
| `compare` | Shipped | Stage variants from a saved reply, start once, repeat with shared round seeds and reopen frozen inputs. `compare.tsx`, `comparisons.mjs`, `swap-queue.test.mjs`. Stop one of two queued chats. |
| `router` | Shipped | Watch a cold load, view VRAM/logs and cancel or unload. `chat.tsx`, `llamaswap.mjs`, `llamaswap.test.mjs`. Verify a failed load preserves the message. Config editing is later work. |
| `chat-presentation` | Shipped | Switch Compact, Full and Hide mid-stream with one native draft and Stop. `chat.tsx`, `live-view.tsx`, `shared-values.mjs`. Check a panel-only meter and a choice that fills the draft. |
| `canvas` | Shipped | Open two turn windows, close to inline on phone, restore state and promote to Apps. `main.tsx`, `canvas.tsx`, `canvas-vault.test.mjs`. Bundle exchange has server actions, verify user-facing import/export separately. |
| `living-desktop` | Shipped | Save and restore a named desktop, undo and reopen another chat. `theme.tsx`, `main.tsx`, `desktop-appearance.test.mjs`. Revisit with room defaults, restore a saved theme explicitly, then pause it again. See chat-theme.ts and desktop-appearance.mjs. |
| `world-saves` | Shipped | Fork an inventory, share code with independent room state, link a live world separately and reject a stale save. `vault-chat.tsx`, `canvas.mjs`, `canvas-vault.test.mjs`. Check conflict recovery on two clients. |
| `app-models` | Shipped | Continue a bound app chat after removing the app. Run a reviewed independent model task. `vault-chat.tsx`, `vault-tasks.mjs`, `vault-bound-chat.test.mjs`. Verify lock, Stop and usage. |
| `transform` | Shipped | Update one value in a native block and HTML decoration without replacing the frame. `values_read` can report unknown, verified or issues from branch-specific layout and binding checks. `values.mjs`, `decoration-frame.tsx`, `shared-values.test.mjs`. Verify stale reports expire on a fork. |
| `popup-assistant` | Shipped | Ask locally or choose Model. Preview messages, apply one correction, undo and verify note-depth checks. `assistant-help.mjs`, `popup-assistant.tsx`, `popup-assistant.test.mjs`. Check another client’s edit. |
| `actions` | Shipped | Revoke a character grant and verify redacted Chat activity. `notes-access.tsx`, `app-tools.mjs`, `app-pause.test.mjs`. Test offers, execution and last successful run separately. |
| `chat-extensions` | Partial | Compare randomized temperature or one Dialogue example, preserving the original preset. `extensions.tsx`, `extensions.mjs`, `chat-extensions.test.mjs`. Verify replay before exploring natural-language setup. |
| `custom-apps` | Partial | Install, pause and roll back a multi-file app. `installed-apps.mjs`, `canvas.mjs`, `apps-manager.tsx`. Nine pausable built-ins differ from the 14 launcher apps. A catalog description cannot run code. |
| `coding-harness` | Shipped | Map, patch and roll back one Web App. `pi-agent.mjs`, `pi-agent.tsx`, `pi-agent.test.mjs`. Compare Direct save with Review first and check delegated receipts. |
| `app-boundaries` | Partial | A phrase or timer writes a note or notice locally. Approve a separate one-time app link. `event-rules.mjs`, `vault-links.mjs`, `reactive-event-rules.test.mjs`. Check restart and deduplication. |
| `files` | Shipped | Keep a Notes draft in this tab, copy to Files, conflict on save and restore history. `files.tsx`, `files.mjs`, `files.test.mjs`. Verify note Trash and fresh-identity restore, file bytes and recovery of text documents. |
| `media` | Shipped | Queue a workflow, approve a Horde request, retain partial outputs and reuse a Gallery image. `media.tsx`, `comfy.mjs`, `outputs.test.mjs`. Check scoped failure diagnostics and live cancellation. |
| `jobs` | Unverified | Checkpoint, replay and polling paths exist. `events.ts`, `core.mjs`, `recovery.mjs`. Lock a phone mid-reply, stop from laptop, reconnect and verify text, reasoning and no resend. |
| `operator` | Shipped | Reopen independent Pi sessions across rooms. Search, fork and steer sessions. Check independent canvases. `pi-agent.tsx`, `ovis.tsx`, `pi-agent.test.mjs`. Check foreground Stop separately from detached jobs. |
| `storage` | Implemented · device check due | Keep 50 Canvas saves per turn. `chat-trash.test.mjs` verifies restart, intact tree recovery, revoked grants, stale clients, job guards and permanent deletion. `chat-trash.mjs` covers the mobile and desktop controls and a remote removal. |
| `release` | Unverified | `build.mjs` and `plan.test.mjs` check generated plan coverage. Rehearse a clean package and data restore separately. Phone PWA and real-device checks remain open. Electron is optional. |

## Superseded decisions and deliberate holds

- **Phone and models.** Full-height Home replaced the half-height launcher. Saved-reply comparisons replaced switcher checkboxes. Keep single selection, quick Samplers and advanced model settings. The standalone sampler app and per-engine hiding were retired.
- **Desktop.** Scene mode, the local speaker selector and a dedicated RPG switch were retired to preserve artwork and one history. Saving a global visual theme does not authorize global wallpaper writes. Manual screenshot to Files exists in `screenshot.ts`. Model capture, touch delivery from inert decoration and automatic reactions await decisions.
- **Access.** The 25–26 December decisions replaced the permissions mirror, item pickers and mandatory Pi attachment. Character Notes and Shared Files switches allow reads, edits and creation across their respective scopes. Global Pause remains separate. Standalone Pi includes host and workspace tools. The opt-in character Pi switch also enables host tools. Direct save defaults on and delegated builds install immediately with version history. The older no-shell milestone and proposed Aider dependency are superseded. Password-free LAN access is consequential. Future authenticated elevation and bulk branch edits remain deferred.
- **Automation.** Reusable event grants, user-defined background execution and automatic model replies remain proposals. Local timers and reviewed app links do not establish these capabilities. Group tool isolation, alternative memory providers and the recovery audit remain separate follow-ups.

## Repairs and verification

- **Room continuity follow-up.** The [latest evidence](CLEANUP-SPRINT.md) covers recovery, a live local model, real ComfyUI transport and three browser engines. Repeat on the physical phone and laptop.
- **Earlier integrated follow-up.** All 86 Node test files passed. The final integrated Firefox run passed all 64 public scenarios in one pass. See [the sprint record](CLEANUP-SPRINT.md) for the two updated scope assertions and [the handoff](HANDOFF.md) for real host, device and CLI checks still due. The live comparison task checks matching wire and stored seeds across two temperatures on one loaded model. It cannot prove a provider honored a parameter.

- **Ask.** With `tests/app-fixture.mjs`, approving an old proposal replaced a newer depth of 7 with 2 at the same leaf. Blank chats also lost edits. The server now checks the branch revision, or the expected depth before the first turn. Help distinguishes Models → APIs, AI Access, global Pause and device defaults. The three new regressions failed before the fix. All six `popup-assistant.test.mjs` cases and Firefox `CHECK_POPUP=1` passed after it, including stale rejection and fresh approval at 390 px.
- **Group clone.** Disabling conversation copy left a disabled box submitting the previous app choice. The form and server now keep that copy off. The label now explains that installed app code is shared and state is copied. Check both choices with `group-chat.test.mjs`.
- **Streaming.** Firefox 146.0.1, `CHECK_STREAM_PERF=1`, 100 simulated chunks with reasoning, 17 checkpoints at 10/s per run. Reusing unchanged prose and skipping duplicate scroll updates cut React commits from 33 to 17 in both active views. At 390 px, history reparses fell from 816 to zero and aggregate React render time from 59 to 52 ms. In a 1280 px split, reparses fell from 1,632 to zero and render time from 106 to 80 ms. Notes took 0–1 ms in total. Background generation caused zero commits in both runs. Timings vary with host load. Check physical scrolling and cross-device delivery separately.
- **Audit run.** Disposable Node fixtures covered thinking levels, desktop appearance/grid, shared values, extensions, groups, continuity, rules, bound chat, links and installed apps. All eight `canvas-vault.test.mjs` cases pass, including branch and world saves. Bundle and paging requests exercised the real handlers in process because the runner denied loopback. Repeat the socket path on a listener-capable host. Browser and fixture results leave physical devices, live providers and external services unverified.

## Pin crosswalk

The 15 topic headers carrying pins yield **89 topic links**. Thirty numbers belong to one topic and 26 span several. This table groups only identical topic sets. Read each number against every matching row above for intent, acceptance, evidence, status and next action. The standalone plan preserves grouped references. Individual annotation text was unavailable in the audit scope and remains **unverified**. These coverage counts leave the fidelity of each individual annotation open.

| Pin numbers | Stable topic IDs |
| --- | --- |
| 1, 3, 7, 10, 11 | `ergonomics` |
| 2, 14, 35 | `ergonomics`, `atmosphere` |
| 4, 16 | `canvas` |
| 5, 6, 15 | `phone` |
| 8, 17, 18 | `writing` |
| 9 | `canvas`, `transform` |
| 12 | `atmosphere`, `transform` |
| 13 | `atmosphere` |
| 19, 21 | `tuning` |
| 20 | `models`, `tuning`, `router` |
| 22, 23 | `ergonomics`, `tuning` |
| 24 | `ergonomics`, `atmosphere`, `tuning` |
| 25 | `models`, `compare` |
| 26, 30 | `models` |
| 27, 29 | `ergonomics`, `models` |
| 28 | `ergonomics`, `models`, `router` |
| 31 | `router` |
| 32, 33 | `models`, `tuning` |
| 34 | `windows` |
| 36, 40, 45, 48 | `cards` |
| 37, 47 | `atmosphere`, `cards` |
| 38 | `ergonomics`, `cards` |
| 39 | `phone`, `ergonomics`, `cards` |
| 41, 49 | `lore` |
| 42, 43 | `cards`, `lore` |
| 44, 46 | `atmosphere`, `cards`, `media` |
| 50 | `cards`, `media` |
| 51, 52 | `media` |
| 53 | `windows`, `models`, `compare` |
| 54, 55 | `branches` |
| 56 | `windows`, `branches` |
