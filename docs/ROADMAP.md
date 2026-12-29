# Bloom B development sequence

**29 December · Step 9 · Owner request** · The conversation itself now has its own review, separate from Chats and Studio. Compare **Chat - Bloom B.html** in Project Plan on the development server. The typing row now uses + and the up arrow. Try the corner editor on a phone, attach HTML and text together, and check reading position on keyboard dismissal. Verify custom styles at your usual text size.

**29 December · Step 9 · Owner priority** · Finish the remaining native apps before changing the connection between Pi and the PC. The development server has the comparison **Native apps - Bloom B.html** in Project Plan. Collect individual feedback while using the full workspace. Optional Diagnostics, legacy Ovis and user-installed apps are separate from the 15 standard launchers.

**29 December · Step 9 · Owner request** · Implemented the second pass on Models, Characters, Settings, Pi Agent and Studio. Review **Five screens - Bloom B.html** in Project Plan on the development server. Check a real cold model start, touch scrolling, keyboard height and locking the phone while Pi runs before extending the changes to more screens.

**28 December · Character tool history · Owner request** · Exercise memory and Pi in one reply. Stop during a later action, reopen the same branch and ask what completed. Verify permission changes, short contexts, and the expanded activity on phone and desktop.

**28 December · UI scale · Owner request** · Check menu spacing, phone touch controls and the reset button at 60% and 150%. Keep chat text independent of interface scale.

**28 December · Chat text** · Owner request · Check independent browser choices in Chat, Studio and Dialogue on phone and laptop, including a reload and reset. Changes should follow the browser across rooms and tabs. Verify an open draft, sent messages, expanded reasoning and the optional iOS input minimum.

**28 December · Offline API setup · Owner request** · Save API settings independently of model discovery. Check a stopped llama-swap port, reload, and a refresh after startup on phone and laptop.

**28 December · Remote access · Implemented** · [One owner account](APPLICATION-CONTROLS.md#remote-owner-access) created by the first successful setup. Sign in on every device, manage sessions, optionally allow selected IPs and use the username as the default persona. Check CRT Blossom legibility and motion before sign-in. Test recovery and revocation on physical devices and a real VPN. The startup key and timer are retired. Defer unattended provisioning.

**28 December · PC connections · Proposed sequence** · Establish trusted owner sessions before enabling automatic installation. Start with a read-only progress display for one download. Verify [the owner’s installation rules](APPLICATION-CONTROLS.md#apps-connected-to-the-pc) before exposing persistent host operations. Test external package review, character access to a shared action, revocation and changes to installed code.

**28 December · Agent history and loop detection** · Keep Pi routing unchanged. Preserve prior calls on the selected path, reduce old output under pressure, and interrupt runaway repetitions. Check recovery and history across phone and laptop.

**28 December · [Interface study](../public/bloom-study.html) · Proposed** · Compare the Chat, Dialogue and Pi Agent examples before changing the live phone controls. Verify a draft can survive switching devices and conflicts before adding any saved status to Notes.

**28 December · Sakura art** · Keep the default live scene legible behind Chat on both devices. Check starter upgrades, custom art, phone battery use and saved copies. The original wallpaper app remains editable.

**27 December · Step 9 ready for device review** · [Compare eight workflows](../public/workspace-review.html) and check the [ten steps](../public/ten-steps.html#navigation). Pi, Agents, Settings, Chat and the common app controls now share readable phone layouts. The next check is a return trip between a phone and a laptop while busy. Try a draft, an approval, Stop and resuming a session. Cross-device draft transfer remains outside this pass.

**27 December · Navigation and Files · Ready for device review** · Recents has three swipeable sections and one vertical scroll area. Home clears the view. Chats, Characters, Files and Lorebooks align actions and search. In [the app audit](APP-CAPABILITIES.md), 13 of 15 standard apps accept open requests. The character sees the difference between an editable HTML App and a folder build. In a test chat Qwen4 read the intended HTML upload through Files without host tools. Physical devices, Pi and Agents controls and the remaining readability pass are next.

**27 December · Step 8 ready for device review** · [Themes](THEMES.md) has 36 editable designs, four base styles, a per-part editor and saved desktops. The owner asked for a separate app. Home and Apps open the same window. Check a busy desktop and live HTML on the physical phone and laptop. Follow with step 9 inside the native apps and the readability review.

**27 December · Recovered scope · In progress** · See [the ten steps](../public/ten-steps.html#steps). Step 8 includes expressive themes, interactive desktops, the taskbar and saved configurations. Step 9 includes navigation from Home, the laptop tray and every native app. Evaluate the launcher and taskbar together with the room palette. Keep Stop and a way back to Chat reachable over interactive HTML. Use the owner’s UI review section 3 during the final readability pass. Automatic app repair and the broader access experience also remain open under steps 1 and 4.

**27 December · Owner direction · Step 7 trial implemented** · Make the desktop responsive through Interactive, Reactive and Proactive. Start with a café order, opening Notes, and a single check-in on a visible desktop. Test Stop, branching and two devices before expanding the event set.

**27 December · Owner clarification · Web Apps from a folder in progress** · Restore the original §6.1 goal of independent local projects. Freedoom runs inside Bloom. Local Qwen 4 set launch options through the app. A separate TypeScript build exercised an approved model task, updates and rollback. [Test the folder route](WEB-APPS.md). Physical phone checks, large persistent saves and archives remain open. The Vault experiments proved installed HTML apps. Keep the final readability pass after this work. See the Project Plan topic **Web Apps from a folder**.

**27 December · Owner priority shipped in B** · Window release and resizing, automatic room colors, branch-aware checklists and one installed app behind Dialogue. Verify the tour on real phone and laptop hardware next. The comparison layout is now available in Studio. Further group chat changes remain deferred.

**Bloom B · Implemented prototype** · Chat, Studio and Dialogue share a conversation and a composer. Each reply has its own browser draft. Comparison, chat switching, preview, recoverable drafts and in-place full screen have browser coverage. See [handoff](HANDOFF.md) for remaining physical checks. General app rewind and changes to the permission model remain outside this work.


**26 December · Owner correction implemented** · Mobile inline Canvas with Hide and optional popup, automatic desktop windows, room-local app installation and opening by the assistant, and manual promotion inside Canvas. Verify new replies, history, dismissal, reload and paused apps. This replaces the chat install button.

**26 December · Engineering pass implemented** · Versioned SQLite upgrades, recovery checks, focused command and generation modules, server type checking, narrower subscriptions, large-tree improvements and measured LAN delivery are in place. See [results and remaining checks](CLEANUP-SPRINT.md). Next verify a physical phone and laptop together, including rotation during a long Agents reply. Keep the owner’s visual review separate.

**26 December · Implemented** · One working desktop per device and room, explicit chat theme restore and recoverable chat deletion. Keep the 50-version Canvas limit. Repeat the [handoff](HANDOFF.md) checks on both physical devices. No broader deletion rollout is implied.

**26 December · Device testing** · [Run Diagnostics on the actual phone and laptop](../README.md#test-on-a-phone-tablet-or-laptop). The owner reports the gap below the 34 px taskbar appears resolved. Verify automatic receipts after refresh, same-tab Ovis history on startup, active work and input requests, the phone keyboard, return to Codex from another Ovis pane and another browser tab, and active harness limits. Check delivery during generation and after reconnect. Run `./test-bloom.sh --checks --matrix DEVICE SAFE_AREA CODEX --reconnect` separately on a provisioned host. Live model requests are always opt-in. [Cleanup checks and remaining gaps](CLEANUP-SPRINT.md) distinguish simulations from physical tests.

### Next verification on a trusted installation

1. Host checks passed on local Qwen4. Repeat the host runner in [the handoff](HANDOFF.md) when changing providers. Check the comparison receipts and the disposable Notes and Canvas tool calls. A ComfyUI status read only confirms reachability. Check a real image, a short video, cancellation and recovery in Studio separately.
2. Try the [combined cleanup](GOAL-LEDGER.md) on the phone and laptop. Start with branch effort, room overrides, reversible changes, selection in two Pi canvases and a video cue that must stay silent when typed by the user.
3. Review physical typing, keyboard, cross-device Stop and reconnect, including a signed-in Agents session. Keep the broad recovery audit and any change to LAN authentication separate from these checks.

### Owner decision · Native Agents replaces the Ovis launcher

Launch Agents by default. Keep the Ovis connection for existing workspaces, shells, remote machines and running agents behind an explicit host option during transition. Keep Pi's own identity and grants. A room character must never inherit access to a coding session. Share the transcript, composer, activity line and tool disclosures. Only expose an action when the connected agent supports it.

For new sessions started in Bloom, let the host own the connection. Keep the provider's session ID, project, pending requests and the last delivered event position independent of browser windows. Relay updates to the phone and laptop through one server connection per active session. Reconnect without resending a turn. Leave authentication with the provider. Do not launch a second writer against an active terminal session.

**Implemented, awaiting signed-in checks** · [Codex App Server](https://developers.openai.com/codex/app-server/) and [Antigravity ACP](https://antigravity.google/docs/ide/extensions/acp/) use host-owned stdio connections and a shared Agents window. Browser disconnects leave work running. Polls carry a revision and a transcript cursor so readers can recover missed changes. Interrupted work requires a decision from the operator. Back returns to Sessions. The title dropdown brings active, recent and saved conversations together and opens each selection in the main pane. The list shows both providers’ remaining usage. A conversation shows its provider. Tap usage to check reset times and refresh. It supersedes the separate Resume screen and typing an ID. Verify first-send persistence, the wide sidebar and browsing across projects on an opted-in host. Read an outside Codex session without adopting a terminal. Continue in the displayed folder only when explicitly chosen. The owner retired deletion in Agents. The old terminal bridge is opt-in during transition. The installed Codex accepted Stop, listed the saved offline thread and restored its prompt in a fresh Bloom host. Check successful live replies separately.

1. Run `npm run test:matrix -- AGENTS` with isolated providers. This covers history, usage, settings, approvals, Stop, phone-sized viewports, draft selection, two browsers and recovery.
2. On a trusted host, use a disposable project with each signed-in CLI. Start on the laptop, switch to the phone mid-turn, answer an approval once, then Stop. Compare the list and in-session usage with the provider before and after a reset. Return from a different folder via Back and confirm the working turn and unsent reply remain. Restart the host after an idle turn, verify saved history and continue. Test an import only after closing the original client.
3. Monitor the next physical typing trace. Remove the legacy Ovis option only after verifying the remaining need for shells and remote workspaces. Herdr stays independent. See [setup and credential boundary](../README.md#agents).

**26 December · Combined cleanup** · [All 13 audit outcomes](GOAL-LEDGER.md) have implementations. Read [14-app usability evidence](APP-USABILITY.md) and [measurements](CLEANUP-SPRINT.md). Next, verify live providers, device continuity and recovery on the private installation. Earlier dated instructions describe their own checkout.

**25 December · Owner direction** · [Full Pi assignment](PI-AGENT.md) supersedes the Vault-only milestone and earlier proposals. Deliver the full coding agent with native Bloom actions, interactive Canvas, sessions and project tools. PR #77 was the starting point. Standalone Pi now has host tools and characters have a separate opt-in grant. The current LAN build has no login. Restrict it to a trusted network.

The [project plan](PROJECT-PLAN.md) is the member of this documentation set displayed in Bloom. Its topics describe what works, why each feature exists and the next check. The [design summary](design/language.md) records the owner’s decisions. The [menu inventory](MENU-PARITY.md) compares the web app. Use the original Bloom blueprint (local `../../bloom/PROJECT.md`) and owner annotations (local `../../bloom/UI_COMMENTS.md`) for rationale.

## Earlier task list · 23 December 2026

This list supersedes the dated milestones below. The [integration findings](INTEGRATION-FINDINGS.md) cover PRs #7–37 through `9f16ce5`. The December review starts at `4f3e5eb` with room app links and independent model tasks. The list describes the checked-out history. A merged PR establishes that code landed. Device checks and the completion conditions below remain separate.

### Next PR

**Pi Agent · first milestone shipped in PR #77** · The [standalone app](PI-AGENT.md) supports general conversations and reviewed edits to one attached HTML Vault app. The example task became the full initial tool list. Follow the full Pi assignment above. The authenticated host operator is a separate future milestone.

**Remote work option** · The [compact desktop chat assignment](REMOTE-AGENT.md) can be assigned separately from the audit. It uses existing native actions and simulated providers. It does not depend on new desktop events. The live checks below remain due before expanding model capabilities.

**Diagnostic review** · [Display tool feedback](TOOL-FEEDBACK-REVIEW.md) includes an offline reproduction and recommendations; the first four are implemented — see [the completed follow-up](#completed-followup--display-tool-feedback). Run `node scripts/check-display-feedback.mjs` to inspect the new snapshot.

**Interactive desktop · review shared values, then PR 2 (touch and events)** · PR 1 (shared display values) is implemented in this checkout — see [the completed PR](#completed-pr--shared-display-values-interactive-desktop-pr-1). Verify it on the physical phone and laptop with a live tool-capable model first. Then use [the next-agent brief](INTERACTIVE-DESKTOP.md) and [copyable assignment](PR-GUIDE.md#prompt-for-a-fresh-agent) for the next slice. PR 2 needs owner decisions on value lifetime, click behavior and automatic delivery; the scope and event defaults in the brief are proposals. Keep the remaining window and styling work queued. The checks below are regression cases for the existing system.

### Completed PR · Shared display values (interactive desktop PR 1)

**One branch-aware value reflected in both an HTML decoration and a native Live view (implemented).** Derived from the [interactive desktop brief](INTERACTIVE-DESKTOP.md); proposal defaults await owner feedback.

1. **Done** — Branch-scoped display values (`server/values.mjs`, `display_values`, one snapshot per assistant turn) hold up to 64 named plain-text (≤200 characters) or finite-number values (8 KiB). The nearest ancestor snapshot applies; a fork, clone or tree backup copies it; a new chat starts empty.
2. **Done** — Explicit bindings: HTML decoration elements use `data-bloom="name"` (frame writes `textContent`, authored content stays as fallback); Live view `text`, `stat` and `meter` blocks accept `bind` (authored `text`/`value` fallback; meter clamped on render). Layout tools never write values and value changes never rewrite decoration HTML, change its revision, replace the iframe or alter the view scene.
3. **Done** — Models discover and update values with `values_read` / `values_set` (`server/app-tools.mjs`, `server/values.mjs`, `server/core.mjs`, `server/prompt.mjs`). Atomic, revision-checked, staged until a successful reply; Stop, failure, interruption and Pause discard staged changes. Both Live views Pause and Desktop styling Pause hide the tools and block late commits. Results report the revision, names bound in the decoration or panel, and names bound nowhere. Activity distinguishes read, staged, saved and discarded. Group rooms, comparisons, batched regenerations, continuations and Canvas results omit the tools like view tools.
4. **Done** — Sandbox disclosure (`server/index.mjs`, `src/decoration-frame.tsx`, `src/live-view.tsx`): `/api/decoration` injects a bootstrap script with a per-load session token; the frame announces a ready message and validates parent window, identity, session, revision shape and its own DOM bindings before writing `textContent`. Only names bound in that decoration's markup are delivered to its window; secrets and unbound values stay out.
5. **Verified (simulated)** — `node --test tests/shared-values.test.mjs` covers one value updating both displays, literal markup, validation, stale revisions, fork/sibling/new-chat isolation, a second workspace with unrelated names, Stop/failure/Pause discards, restart and tree backup/restore. Firefox `CHECK_VALUES=1 npm run test:browser` covers the combined panel and decoration at 320 and 1280 px, unchanged iframe identity across value updates, payload disclosure, branch select, literal markup and reload. Handoff checks: `npm run plan:comments` (0 open), build, `npm run check`, `npm test` (71 files, 356 tests passed), `CHECK_VALUES`, `CHECK_VIEWS`, `CHECK_DESKTOP_APPEARANCE`, `CHECK_PLAN`, `CHECK_ACTIVITY`, `CHECK_APPS`, `CHECK_THEME`, `CHECK_MENUS`, `CHECK_LINKS`, `CHECK_CANVAS_VAULT` and `git diff --check` all passed. No physical device or live model run yet.
6. **Remaining** — Live model tool choice, physical phone and laptop checks, screen-reader review, and PR 2 (touch and events). Open questions for owner review: clearing values, click/touch and automatic delivery to the character, and an explicit room-shared simulation scope.

### Completed follow-up · Display tool feedback

**Actionable display feedback and effective reads (implemented).** Derived from [the review](TOOL-FEEDBACK-REVIEW.md); visual verification and touch remain proposals.

1. **Done — effective state in a single read.** `values_read` reports revision, staged state, per-target resolved displays (fallback sources, clamped meters, invalid reasons), unbound names, `interactive:false`, `visibility:'unknown'` and the last result; `view_read` adds `valuesRevision`/`valuesStaged` plus an `effective` map while keeping authored fallbacks; `values_set` echoes affected targets.
2. **Done — actionable failures and a finish signal.** Rejected `values_set` calls return a stable `code`, `changed:false`, `currentRevision` and every invalid field with type/length/limit (bounded); display tool results carry `budget` remaining counts and a final-pass warning; a server-generated system notice before the tool-less final pass lists staged changes and rejected/blocked calls.
3. **Done — outcomes across turns.** The prompt and `values_read` include a branch-scoped server-generated last display result; Activity keeps safe reasons and distinguishes staged/saved/discarded; blocked calls never count as successes or Last run.
4. **Done — timing.** `mergeUsage` accumulates token counters, nested token details and reported timings across rounds while preserving averages/rates; job stats record `timings: {providerMs, toolMs, rounds, calls}`.
5. **Verified (simulated)** — `node --test tests/shared-values.test.mjs tests/activity.test.mjs tests/metrics.test.mjs`; full suite 72 files, 363 tests passed; `RECORD_VIDEO=1 CHECK_VALUES=1 npm run test:browser` passed with video inspected; terminal-browser against a disposable instance (HTTP bridge for the self-signed origin) showed both displays and literal markup. Physical phone/laptop and live model checks remain due; visual verification remains a proposal.

### Earlier desktop checks

**Latest check** · A real model changed the Live view panel while claiming that the decoration could not be rewritten. There was no desktop write attempt in the reported replies. The updated tool results distinguish the targets. Check the next live attempt in Activity after restarting the server. Use a normal request directed at the existing decoration and verify that a successful edit leaves the panel and other artwork intact.

**Decoration follow-up** · A model described a change without calling a tool. The read and edit path now supports bounded, versioned changes. Test an existing decoration with two labels. Check the model’s tool calls, the actual pixels, the unchanged surrounding layout, taskbar clearance and Undo. Verify the same conversation on the phone and laptop after restarting Bloom. Keep the native composer available when extending choice placement.

**23 December follow-up** · The first regression is covered. Live view images now follow the chat’s still wallpaper. Model guidance describes available tools and how to combine them. Preserve that behavior. Avoid mapping keywords or genres to particular tools. Continue with live model verification below. Compare the model’s actual calls with the displayed result. A missing decoration call and a saved decoration that fails to render need different fixes.

**Verify desktop styling with a real model before adding window controls.** Check that this checkout contains `server/desktop-appearance.mjs`, `src/desktop-appearance.mjs` and both desktop appearance tests. The appearance implementation was local at review time. A checkout missing those files needs the updated base.

1. Reproduce the owner’s reported issue first. Record the chat, target scope, display and expected visible change using disposable data. Compare manual settings to an ordinary solo chat with Desktop styling enabled. Use a tool-capable model. Ask for a distinct accent, an existing Gallery image and transparent rain in this chat only. Repeat in another chat with a different style.
2. Check the offered schema in `server/app-tools.mjs`, instructions in `server/prompt.mjs`, actual call and result in `server/core.mjs`, and the saved snapshot in `server/desktop-appearance.mjs`. Compare that snapshot with `src/desktop-appearance.mjs` and `src/main.tsx`. Separate an absent or rejected tool call from a successful write that the client failed to display. Check reduced motion, display-specific wallpaper, switching chats, reload and Undo. Keep private prompts and tokens out of reports.
3. Fix a reproduced failure with a regression test. Run the [handoff checks](HANDOFF.md). Say which checks used a live provider and physical devices. A mock tool call only verifies the application path.

**Window continuity** · The active device layout follows the room. Only an explicit named restore should change it when moving between conversations. Keep the two panes’ drafts and origins separate.

### Completed PR · Desktop appearance inheritance

**Save and restore desktop appearance per conversation (implemented).** The owner retired Neon’s Scene mode and paused the retention audit. Keep the current composer and transcript functional throughout. [Agent prompt](PR-GUIDE.md) · [Desktop decisions](#named-desktop-configurations) · [Current code](#virtual-desktop-audit).

1. **Done** — Server persistence (`server/desktop-appearance.mjs`, `server/core.mjs`, `server/index.mjs`) stores scoped desktop appearances and chat-scoped wallpapers in SQLite alongside existing room `wallpapers`, resolving `conversation → room → Bloom’s automatically colored glass` (`src/desktop-appearance.mjs`). Enforces room ownership for chats and Gallery artwork, rejects Bloom-wide wallpaper writes (character-specific scenes never apply globally), and rejects stale `expectedRevision` writes from a second client.
2. **Done** — Wired **Chat menu → Appearance** (default `This chat`), **Themes** (starts on the visible chat theme or `Room default`) and **Wallpaper** (default `Room default`) to a two-scope selector (**This chat | Room default**; **Bloom default** omitted per owner decision) with separate **Reset wallpaper** and **Use room default / Reset desktop** controls (reachable via **Chat menu → Appearance** even independently of a themed or hidden taskbar). Switching or resetting never sends a message, reruns an app, changes grants or loses drafts.
3. **Done (Stage 1 · AI desktop styling + Desktop history & Undo)** — Per owner decision (23 December), cosmetic AI desktop styling (`desktop_read`, `desktop_update`) is **enabled by default** on ordinary solo chats with **no per-character permission gate** (globally pausable via **Settings → Apps → Desktop styling**). Models can atomically update palette/theme, font, cards/bubbles, room/shared Gallery or live HTML wallpaper, and a transparent non-interactive ambient HTML decoration overlay (`/api/decoration`, `inert`, `sandbox="allow-scripts"`, `pointer-events: none`, `z-index: -1`, automatically hidden under Reduce motion). Every manual and AI change records lossless versioned snapshots (including binary wallpaper/decoration blobs in `desktop_blobs`) in **Theme & desktop history** (in the main **Wallpaper** popup and **Themes → Saved → Desktop history**) with 1-tap **Undo** and **Restore**. Per owner decision, **Chat menu → Appearance** remains focused on user-controlled chat theming (without a History tab).
4. **Verified (automated)** — `tests/desktop-appearance.test.mjs` covers 3+1 chat inheritance, restart persistence, cross-room chat/media rejection, stale revision conflicts, separate wallpaper vs desktop reset, default-on AI `desktop_read`/`desktop_update` atomic styling, lossless Undo & Restore across restart, and Pause enforcement. Firefox `CHECK_DESKTOP_APPEARANCE=1 npm run test:browser` verifies 320 px phone zero-overflow, 3+1 chat inheritance, reload persistence, separate `Reset wallpaper` vs `Use room default`, draft preservation, 1280 px desktop split-view isolation, ambient decoration iframe safety attributes, and 320 px Desktop history Undo. Physical phone, laptop, and real-model LAN verification remains due.

Test room continuity alongside shared apps and independent Canvas windows. See the [desktop plan](PROJECT-PLAN.md).

### December integration review

Local main includes all nine fetched heads for #59–67. The #67 follow-up through `974f5f3` was merged in `b6a6a56`. Preserve group comparisons, including the selected speaker and visibility boundary. The original PR’s blanket comparison block predates this integration. Check the remote separately before assuming publication.

| PRs | In this checkout | Verify next |
| --- | --- | --- |
| #59–61 | Artwork comparison, AI Horde studio updates and thinking levels | Try a card restore preview, a queued Horde job and an explicit provider probe. |
| #62–64 | Rolling summaries, job cancellation, file grants and paged chats | Stop a chunk or one of two jobs, check file scope and search an older branch. |
| #65–67 | Randomized temperature, solo voice trials and manual group rooms | Verify frozen comparisons, newcomer visibility and isolation from original rooms on both devices. |
| #39–41 | Enforced Pause, room-specific diagnostic history and successful Last run times | Pause on one client during a task on another. Verify Stop, reconnect and reload. |
| #44, #45, #49, #53 | Media validation, llama-swap connection reset, redacted errors, endpoint-bound approvals and Canvas save isolation | Switch rooms, branches and endpoints before confirming a pending action. |
| #46–48, #51, #52 | Phone menus, Files import and Trash, draft recovery, Escape, per-display wallpaper and fullscreen controls | Rotate with keyboard open, interrupt a stream and reopen an edited file. |
| #55, #57, #58 | AI Horde, per-character unlimited tool calls, ComfyUI wait and room-scoped Gallery embeds | Test a real job with non-private inputs, revoke a pending grant from the second device and check phone video seeking. |
| #50, #54, #56 | Context, comparison, Canvas, queue, timer, CHARX, ComfyUI and build fixes | Check long conversations, Stop during model loading, nested workflows and the packaged client. |

Integrated safeguards · Keep the existing four rounds and eight calls unless the owner enables unlimited tools for this character. AI Horde chat access is off by default and each remote generation requires review. Follow [media and tool access](APPLICATION-CONTROLS.md#media-and-tool-access) to check scope and recovery.

### Repair queue

22 December · Use [the PR guide](PR-GUIDE.md) to split the remaining repairs. It includes a prompt for fresh agents, test commands and merge order.

- [x] **First, enforce Pause (F-02, #7, #21).** Enforced across all six built-ins during preview, tool selection, dispatch, queued rechecks, in-flight calls, and final writes/approvals while preserving one-use grants, ordinary chat, manual edits, and saved work. Covered by unit, restart, queue, in-flight, second-client SSE, and browser checks. Verify physical phone, laptop, and live provider separately.
- [x] **Protect saved work (F-07, #10, #33).** New tree backups retain ordered Canvas saves and hidden status with independent restored IDs. Repeated restore, sibling isolation, clear and Undo tested after restart. Older backups lack earlier versions. Verify real phone and laptop recovery separately.
- [x] **Correct job diagnostics (F-09, F-10, #7, #9).** Approved diagnostic explanation requests send `max_tokens: 450` and `temperature: 0.2` with no tools and redacted messages; disclosure history is scoped by room before the 30-row limit with stale-room rejection; Activity labels and filters `Job diagnostics`. Verify on physical devices with live ComfyUI and providers.
- [x] **Report actual tool activity (F-11, #21).** Use successful events and direct helper timestamps across restarts.
- [x] **Finish event wiring (F-03, #21, #28).** Wired committed sent messages (`phrase_match`) and server timer ticks to `eventRules` with durable `event_id` deduplication, zero extra inference, and an Automated rules editor and run-receipt list in Settings → Apps (while labeling catalog descriptions separately). Verified preview, edit, regen, Stop+retry, Pause, budget, restart dedupe, and timer ticks.
- [x] **Clarify Ask (F-04, #29).** Local Ask now reports `local_help` mode (`no model calls`), labels saved instructions as stored for future model help without applying them locally, refuses conversation-history requests honestly, formats recent actions with readable labels instead of raw UUIDs, and scopes per-chat redacted Activity. Model-powered help, settings actions, Sakura onboarding and reviewed history edits remain later work.
- [x] **Preserve CHARX assets (F-08, #24, #30).** The default main icon survives round trips with and without a portrait. Archive regression and browser checks passed.
- [x] **Stabilize the helper test (F-06, #8).** Establish the scroll position after focus scrolling settles. Three touch runs and a mouse run passed with focus, scroll, draft, privacy and pointer checks intact.
- [x] **Move Ask away from Hard Stop (F-01, #29).** The UI follow-up docked Ask. Firefox recovery now passes. Repeat keyboard, lock and HTTPS reconnect checks on the phone and laptop.
- [x] **Repair publishing (F-05, #9, #19).** Include client MJS modules and build synthetic diagnostic paths at runtime. Keep the real path, starter and history checks. Dry run and local bare-remote publication passed. No GitHub push was performed in this pass.

### Other merged work and remaining checks

| PRs | Delivered | Verify next |
| --- | --- | --- |
| #11, #12, #15, #25, #27 | Context edits and conditions, split branch cursors, macros, paged history and on-demand settings | Check Inspect against Send on divergent long branches. Full message-body paging remains open. |
| #13, #17, #19 | Theme presets, per-display wallpaper crop, atmosphere and four-window layout | Verify glare, scrolling, rotation, focus and attached menus on actual devices. |
| #14, #16, #34 | Connection editing, detection, sampler constraints and favorite ordering | Check overlapping refreshes, provider wire names and unsupported explicit fields on real engines. Dynamic per-model thinking levels support catalog discovery, on-demand probing and persistence. Verified Low, High and Extra high on local Qwen 4 through llama-swap and vLLM. Check other engines and physical devices. |
| #18, #23, #24, #26, #30 | Card versioning, field and artwork impact previews, CHARX, Trash and asset fields | Test recovery and conflicts. Visual before-and-after artwork comparison added in History → Compare. |
| #20, #22, #37 | Thumbnails, video ranges and retained partial outputs | Interrupt a batch, restart, seek a large video and check saved outputs are neither lost nor repeated. |
| #31, #32, #33, #35, #36 | Import preview, memory conflict guards, backup preview, selected-path export and tab-local Notes drafts | Test stale edits on two devices, draft isolation, import cancellation and branch-only export. |

**After the PRs** · `2367b9f` added [vLLM diagnostics](VLLM-DEBUG.md) and `05d8923` addressed buffered stream display. Check the real provider through the owner's network path. `903e3b4` moved comparison setup into replies, restored single-model switching, added staged variants and custom author’s notes, retired standalone Samplers, updated the phone layout and added direct file uploads. Check waiting for Start, per-round seeds, focused-reply continuation, long-bubble swipes, GPU swaps, game performance and multi-file uploads. Older checkbox and bottom-half launcher milestones record superseded decisions.

## Chat extensions

Owner direction · Support experiments with context, sampling and programmatic randomness. Give each extension a clear explanation and a way to turn it off. See the [integration review](CHAT-EXTENSIONS.md) for the existing code, the comparison probe and the proposed design.

The first shared turn preparation supports randomized temperature. Compare it against a fixed baseline in ordinary chat. Next, test a single dialogue example added to just one variant and recover the exact inputs after restart. Reassess before implementing custom execution or multiple simultaneous changes. The first two tests can use one character and one model.

## Group chat

Owner decision · Create an independent room for a group, starting fresh or cloning a session. Let the user change its cast later without replacing the room or modifying the original character rooms. The first implementation supports manual speakers. Group tools remain off.

Proposed first test · Start a fresh group with two cards and the same model. Ask one character a question, then select the other to respond to what the first said. No extra user turn is needed. In the prompt inspector, verify the correct active card and clearly attributed dialogue. Check that the second speaker can answer without receiving the first speaker’s private instructions.

Keep a stable participant identity on each reply independently of model and provider role. Regenerating the second reply should give that speaker another take. Switching paths, reopening on the phone and restoring a backup should preserve authorship. Existing single-character chats and comparisons must still work.

Proposed isolation test · Add a third character and remove the first. Reopen the same group on the other device. Old dialogue still identifies the first speaker. Their original room retains its chats, memories, desktop and saves. Repeat after cloning a session and verify changes in either room stay local.

Owner decision · Clone session defaults to the active conversation, branches, settings, memories, relevant apps, desktop appearance and game state. Allow optional changes to the selection and let the user adjust the independent room after creation.

Proposed check · Clone with defaults, then change a memory, remove an app and advance the game in the copy. Verify the source stays intact and unrelated chats stayed behind. Repeat with memories excluded. Check the first model request for unintended disclosures.

Implementation note · Tree restore already remaps turn and context IDs but creates a chat in the source room. Review copied prompts, lorebook links and media before using that machinery across rooms. Choose the scope of a session copy separately from what a newcomer can read. Automatic turn order and per-character models remain open.

Owner decision · Newcomers see group events from their arrival onward by default. Allow a per-participant override. Check the actual model input after joining, cloning, switching branches and generating summaries. A later retelling can give a newcomer a new account of an event without giving them the original scene.

### Character consistency experiment

The first trial is available through Prompt inspector → Voice & continuity in solo chats. A group needs a way to choose which member receives an adjustment before trials can target individuals.

Owner direction · People can often explain a change more easily than they can assemble the prompt that produces it. Give the user a way to try their own theory in one ongoing conversation. Voice, beliefs and relationships can change independently. Fixed, evolving and layered personalities are examples along a spectrum. Avoid turning them into a selector or a single slider.

Proposed first test · In an existing chat, ask “She trusts me now. Keep her dry humor, but stop making her suspicious of everything I say.” Have the assistant suggest one adjustment using an existing control. Explain which parts of the prompt will change and show the exact text in Inspect. Try a reply at the same turn, refine the request in plain language and discard or keep the adjustment on that branch. Verify that reopening the chat preserves the chosen behavior and that discarding the trial leaves the active path, original card, saved memories and other branches unchanged. Start with one character. This test needs no group scheduler, generated app or embedding service.

Owner exploration · Could a user describe a different approach to character memory and have Bloom build it as an app? Use [Kazusa](https://github.com/f1yingbanana/kazusa) as a reference for the experiment. Its [context assembly](https://raw.githubusercontent.com/f1yingbanana/kazusa/main/apps/kazusa/plugins/kazusa/src/context-engine/context-engine.ts) budgets dialogue separately and can repeat a card-derived voice cue near generation. Its [retrieval](https://raw.githubusercontent.com/f1yingbanana/kazusa/refs/heads/main/apps/kazusa/plugins/kazusa/src/memory/retrieve.ts) and [reflection](https://raw.githubusercontent.com/f1yingbanana/kazusa/refs/heads/main/apps/kazusa/plugins/kazusa/src/memory/sleep.ts) suggest ways of bringing back older events and revising a character’s perspective. No simulator dependency is proposed.

1. **Establish a baseline.** Replay a long conversation with two different voices. Fix cards, visible history, model, settings and seed where supported. Include a private fact, a promise and a genuine change in a relationship. Keep one model loaded and choose each speaker manually.
2. **Change one input at a time.** Test a brief voice reminder, a bounded recent exchange, then relevant older events. Preserve authored traits separately from changing beliefs. Keep the full transcript available. Record each actual prompt, latency, token use, promise recall, leaks and blind judgments of voice and believable growth.
3. **Try the same experiment through a generated app.** First give it only fictional test data and compare its proposed context with the baseline in a preview. Require separate permission to use a proposal on a live turn. Test with text search before comparing [EmbeddingGemma 2](https://huggingface.co/google/embeddinggemma-2) as an optional embedding provider. Keep the experiment independent of autonomous scheduling and the built-in memory defaults.

## Named desktop configurations

27 December · In **Themes → Saved**, a manual **Save** remembers the look, window list, current desktop app (or the regular desktop) and Chat, Studio or Dialogue. Names belong to the room and are available to a second device. **Restore** applies the look to the selected scope and arranges the requesting device. It minimizes Settings, preserves open editors, and leaves app progress, grants, model choices and the current conversation alone. Use **Desktop history → Undo** to return to the previous layout. A missing app falls back to the regular desktop. Close a split before restoring Dialogue.

Changing chats leaves the current workspace in place. A saved app is a reference to its current installation. Live page state and unsent drafts stay on their device. Older window lists leave the view and desktop app unchanged. Character saves and restores still affect appearance only.

23 December · Owner chose C. People and authorized characters can transform any room during normal use, save named arrangements and restore them. Updated 26 December. Keep the room workspace on chat switches and offer the saved chat look on demand. A new chat inherits the room default even when created from a conversation with its own desktop. The early Scene renderer was removed at the owner’s request.

Owner decision · An authorized character can target Bloom, a room or a conversation within its granted scope. On the first chat-only change, give that chat its own environment. A change to the room default leaves existing chat-specific desktops alone. Restore **Reset desktop** alongside **Reset wallpaper**.

Implementation order after the first appearance PR

1. Test two ordinary chats that follow the room default and a third with a saved desktop. Change the room default and verify that the ordinary chats follow it while the third keeps its own environment. Define what a configuration remembers and how to undo changes. Keep presentation independent of chat history, app saves and granted access.
2. Give the local model reusable styling and placement controls for wallpaper, transparent HTML decoration, window chrome, desktop icons, taskbar and the existing chat composer. Test the same actions manually and through the model as each lands.
3. Let several temporary canvases coexist. Present a console beside a game on desktop and an inline or popup image picker on mobile. Closing a popup returns the same interaction to the message. A persistent map or inventory can have a launcher and receive updates.
4. Ask a local model to make a radio booth, then a troubleshooting workspace. Switch back to the named booth. Verify the right windows and artwork, one uninterrupted transcript, no new sends and no repeated actions. Repeat on the phone and laptop. No radio-specific code.

### Virtual desktop audit

23 December · The owner favors independent virtual desktops for conversations with their own environments. A single dungeon master can have different tools open in two campaigns. An assistant can create a tool for use across desktops. Save the entire visual theme as a default. These goals are planned. This audit covers the current working copy.

| Area | What the implementation does today | Consequence for the next change |
| --- | --- | --- |
| Chat and app windows | One device-local room layout survives ordinary chat changes. Manual named layouts can be restored explicitly. | Verify real-device rotation, split exit and retained app drafts. |
| Theme and wallpaper | `server/desktop-appearance.mjs` and `src/desktop-appearance.mjs` now persist and resolve 3-tier scoped appearance (`global`, `room`, `chat`) and scoped wallpapers alongside existing room `wallpapers` in SQLite, preserving per-display framing and local accessibility prefs (`uiScale`, `reduced`). | Next: capture window arrangements, taskbar styling, icons, composer styling and HTML decorations alongside appearance, plus Desktop history with Undo. |
| Installed apps | `server/canvas.mjs` stores one room, current state and optional chat binding per Vault app. `vaultBindChat` in `server/core.mjs` checks the destination room. | Reusing the same app record for several campaigns could mix saves and send to the wrong chat. Separate code and availability from the save, chat destination and permissions. Preserve existing room apps and their saves. |
| Story state | Inline Canvas saves follow turns. Vault apps have their own version history. Group cloning copies turn-linked game and Live view data. | Reuse turn history where appropriate. Test desktop restore separately from story rewind or app rollback. |

**Proposed behavior** · A user can say “make this available everywhere” or “make this my default theme.” The assistant chooses an allowed target. Bloom records who changed what and where, and offers Undo without a recurring scope dialog. An optional **Save as default theme** action does the same thing manually. Copy the look at that moment. Later experiments on the source desktop should leave that default intact. Allow the same visual style with different windows, campaigns and saves.

**Acceptance test** · Give two campaigns different maps and inventories. Have Sakura make one calculator available to both. Check that opening it in the second campaign leaves the first campaign’s draft, permissions and inventory alone. Switch back after a restart. Set one campaign’s theme as the default and open an ordinary chat. Expect the look without the campaign’s windows, history or items. Check Undo and Reset desktop on phone and laptop.

**Owner decision** · Bloom-wide defaults apply across rooms. Room settings override Bloom, and conversation settings override the room. This applies to themes, app availability and custom features. Bloom starts with glass tinted automatically from artwork. Allow an authorized model to select a palette and the user to return to Auto. Saving a theme as default should preserve more specific settings and leave private app data alone.

### Recovery audit

**Chat recovery implemented.** The wider audit is deferred.

23 December · Owner goal. Record user and AI changes in Desktop history with time, actor, affected scope and Undo. Keep searchable versions. Ordinary deletion moves items to Trash. Permanent removal requires an explicit user action to empty Trash. Retention is unlimited by default. Preserve saved work, backups, revisions, Desktop history and Trash. The owner approved a 50-version limit per Canvas turn. Revisit limits only if the owner requests them after using Bloom.

| Current evidence | Follow-up |
| --- | --- |
| `server/core.mjs` supports `trashRoom` and `recoverRoom`. Card History supports revision comparison and restore. | Keep the whole room recoverable. Verify the impact of emptying Trash on linked chats and assets before shipping a permanent removal action. |
| `server/chat-trash.mjs` archives conversations in place. Restore keeps the original ID. Stale tokens cannot purge a newer archive. | Repeat on two devices. Preserve branch, attachment, context and tree backup coverage. |
| `server/canvas.mjs` keeps up to 50 Canvas saves per turn. Vault apps have Trash and code versions. | Keep the cap and its test. Audit other destructive actions separately. Preserve artwork and app versions needed for recovery. |

Test a Bloom-wide palette change, a room override and a chat override. Undo the room change. Verify that the custom chat stays put and that other inheriting chats return to Bloom’s palette. Desktop history should identify each change without copying private chat contents into the log.

## One chat, two presentations

Retired experiment · The Scene toggle put dialogue inside the chat window and obscured the wallpaper. Keep the native composer, transcript, Live view, Canvas and installed app chat. Future presentation work belongs on the desktop. The [radio booth brief](CHAT-PRESENTATION.md) describes the desired result.

## Living desktop and shared models

Owner goal · 21 December. A character can change the Bloom environment as part of the interaction. A player might spend a session moving between built-in and generated apps or stay inside one fullscreen HTML app. Reuse the same model setup throughout. This extends the blueprint’s persistent apps and transforming views.

22 December · Owner moved single-file launch, wallpaper and owner-reviewed chat ahead of wider automation. Canvas Pause is enforced on the new bridge. The same Pause control now covers all six built-ins.

1. **Launch an app directly.** Implemented for room Vault apps. Canvas → Save to Room apps promotes a one-off. A marked reply installs directly. Set wallpaper uses reviewed HTML. Existing complete HTML documents can be opened even if the model forgot the Markdown fences. Phone Home, Recents, a desktop window, maximize, reopen and display-specific reset passed in Firefox. Check two physical devices, broken app recovery and rollback during active use.
2. **Show one reply in two interfaces.** Implemented for one selected generated answer. The app receives display snapshots without an additional inference. Two simulated viewers, a live mid-reply switch, buffered output, revocation and server restart are covered. Verify a physical phone lock and laptop reconnect.
3. **Let the user talk through the app.** Installed apps can use a dedicated conversation, with direct user sends and review for scripted proposals. The current server uses a one-reply grant and skips character tools and phrase triggers on this path. Standalone windows also support an [independent model task](APPLICATION-CONTROLS.md#independent-model-tasks) with separate input, usage and Stop. Verify across physical devices before expanding automation. See [application controls](APPLICATION-CONTROLS.md#model-access-for-html-apps).
4. **Test a changing desktop.** [App links](APPLICATION-CONTROLS.md#app-links) support one reviewed change at a time. A letter can reveal a location on a map, change its icon and let a character respond through reviewed App chat. Undo and clear affect the host’s shared values. Apps can retain copies. Next check physical device handoff, live providers and stale approvals after reconnect. Standing subscriptions and autonomous desktop actions remain proposals.
5. **Recover the conversation without the app.** Verified in the 320 px browser scenario after removing the app. A server test also restores the app, deletes it permanently, restarts and checks the next model request on the same branch. Repeat on the phone and laptop. Repeat with built-in layout and styling controls alone. Keep unrelated inference jobs out of the transcript.

### Rooms, apps and world saves

Owner direction · Separate the character’s desktop, the conversation, the installed app and the saved world. Keep character-created HTML local by default. Let the user make an app available across desktops once, deliberately share a simulation or develop independent versions. A world can outlive a chat. Preserve the common case of resuming one long-running chat.

Proposed test · Open the same simple garden app in two rooms. The app only knows how to load and save a garden. Plant a tree in one room, switch chats and return after a restart. The tree should still be there. The second room starts empty. Link the two rooms to one garden by choice and verify changes from both devices. Copy that save and let one character change the app’s code independently. Verify that neither the original code nor the shared garden changes. Check stale writes before permitting simultaneous edits.

Owner decision · Only participating apps follow a story branch. Keep inline Canvas snapshots tied to their turns. Leave unrelated desktop activity, files, settings and model profiles alone.

Proposed first test · Use one private app save linked to a conversation. Save before and after finding a key. Branch from before the key using the existing action. Confirm that only the original path has the key and that a note written later remains available on both. Make a different change on the new path and switch back after a restart. Require no app selection at branch time. Defer coordinated saves across several apps until this works.

Open decisions · How should a branch interact with a live world shared with others? Which desktop effects can belong to the story? Should reset open a new save and preserve the old one?

## App builder with interchangeable coding tools

**Owner-requested exploration** · Let a character request a new app or a repair while normal dialogue continues. Keep the coding job separate from dialogue and from the future authenticated Pi operator. The Pi coding SDK is the first candidate. Aider is optional. The standalone Pi app already uses Pi agent core. The background builder has no coding SDK or Aider integration today.

1. **Define the job.** Begin with a user-approved task, one app revision, allowed files and a selected model. Queue it with Bloom's existing local scheduling. Return progress, proposed changes, diagnostics, resource use and a preview. Keep Stop available. Do not give the character a terminal.
2. **Prove containment and recovery.** Use an isolated copy of the app. Exclude the host checkout, unrelated rooms, drafts, keys and arbitrary network access. Recheck authorization and source revision at apply. Reject late results after Stop or revoke. Verify a failed build leaves the installed version untouched and rollback restores the previous version.
3. **Pilot Pi.** After permission and recovery work, try an explicitly requested single-file Vault repair. Run the same task with direct model generation as the baseline. Use the same review screen and job records for each.
4. **Benchmark Aider.** Try the same controlled setup with a pinned CLI in a separate worker. Disable automatic commits. Restrict the repository map to the supplied app. Compare creation, one targeted edit and repair from a redacted error. Use identical starting files, model, budget and acceptance tests. Record success, unrelated changes, latency, model loads, tokens and retries. Retain Aider only if results justify the extra runtime.
5. **Expand only after review.** Add multi-file Vault bundles, manifests, packages, scoped app events and opt-in background repairs as separate work. Keep automatic delegation off pending an owner decision.

Using Aider to review Bloom's source during development is independent of this roadmap. A developer can try it on a disposable clone with an approved model. Bloom's runtime, release script and normal development commands must continue to work without it.

## Historical milestones and outstanding checks

Media output recovery · Media Studio keeps saved outputs with their original job when later downloads fail, Stop wins or Bloom restarts. Check Queue and the originating chat for the saved count and the failure state. Recovery uses local records only. It never reruns the workflow, approves a request or applies a wallpaper.

Room note drafts · Proposal implemented in Notes. Keep draft holds the current edit in this tab for its room and note, including one new note per room. Reopening Notes resumes the last kept draft. Save writes to the server, while Discard asks before removing a kept draft. Check room switches, conflicting saves and reload. Reloading or closing the tab clears kept drafts.

Selected path text export · Proposal implemented in Chats → Manage & stats → Text. Review a snapshot of the selected path before downloading conversation.txt. Use generic speakers, keep message text and literal placeholders, and omit other branches, separate reasoning, assistant Canvas blocks, pictures and settings. The text itself may contain personal details. JSON still exports the full thread. Check the exact download, edits, cancellation and narrow screens.

Model favorite ordering · Owner follow-up on shared stars. Keep the latest tap visible in Models and Switch model while the server saves it, even when another refresh starts. Check delayed responses, quick repeated taps and a change from another device at phone and laptop sizes.

Backup preview · Chats → Manage & stats → Local backups previews saved counts on demand. No dialogue, prompts, image bytes or game state leave the server in the preview. Restore still creates a separate chat. Keep the backup picker separate from generation history so a Stats refresh cannot duplicate it. Check selection changes, removal on another device and scrolling at 320 px.

Memory edit conflicts · Characters → Edit → Memory and Prompt inspector → Memory preserve a draft when the saved entry changes elsewhere. Review the latest text or move the draft to a new entry. A changed entry needs a new delete confirmation. Check simultaneous changes on phone and laptop.

Transcript preview · Chats → Import chat previews JSON on this device. Review the selected path, edit the title and confirm a new chat for the current character. Keep only message text, roles and timestamps. Cancel discards the preview. Check invalid paths, repeated imports and phone layout.

V3 asset metadata · Characters → Edit → Data shows one V3 asset at a time. Edit name, type, extension and URI, reorder entries or confirm removal. Keep extra fields and raw JSON. Never fetch asset URLs. Verify invalid JSON repair and phone navigation.

Character Trash · Characters → Edit → Data moves a character to Trash after confirmation. Characters → Trash restores the same room, including chats, artwork, history and permissions. Keep one active character and block busy rooms. Test restart, competing changes and recovery on both devices.

Paging long chats · Chat opens at the newest messages. Load earlier messages in batches without changing the active branch or prompt. Chats → Manage & stats requests generation details in pages of 20. Search and branch filtering apply before paging. Test scroll position, restored history and device reconnects.

CHARX cards · Characters → Import accepts V3 CHARX archives with card.json and embedded assets. Edit → Data downloads the saved V3 card, portrait and referenced embedded files. Never fetch remote references or unpack paths on disk. Test round trips, invalid archives and downloads on both devices.

Compare a saved card before restoring · Card history proposal implemented. Characters → Edit → History → Compare loads only the selected comparison. Read changed fields as text, check affected artwork slots and return without losing the editor draft. Restore requires confirmation and the reviewed revision. Firefox checked widths from 320 to 1920 px, draft retention, long text, cancellation and a remote edit that required another comparison. Check the keyboard, artwork and conflicting edits on a physical phone and laptop.

Gallery media streaming · Release plan proposal implemented for original media. GET streams from one open file and supports a single closed, open-ended or suffix byte range. HEAD returns metadata only. Firefox verified a suffix read in Gallery. Disposable HTTPS checks covered ten cancelled streams followed by seeks, HEAD and unsatisfiable ranges. Malformed or multipart requests fall back to full downloads. Check large video playback and repeated seeks on the physical phone and laptop.

2026-12-18 · Implemented versioned Canvas saves, reversible undo/restore/clear, branch-isolated fork history, room-wide Canvas picker, standalone `.html` download, soft delete/Trash with Undo, and **Save to Room apps (HTML Vault)** with version history and non-destructive rollback (`server/canvas.mjs`, `src/canvas.tsx`). Backend tests verify save capping, fork isolation, cross-room boundaries, Vault versioning/rollback/Trash, HTTP sandbox CSP and attachment headers, restart persistence, and zero prompt leakage; Firefox checks cover 320, 390 and 1280 px. Physical phone/laptop and live-model checks remain due.

2026-12-18 · Implemented opt-in single-job diagnostics (**Explain this failure** in Media Studio → Queue, default off in **Settings → Apps & Jobs → Job diagnostics**). The server builds an allowlisted JSON report (stage, node type, known error code, expected/actual types, timing, retry status), strips raw logs, stack traces, arbitrary error strings, prompts, attachments, paths, URLs, credentials and other jobs, displays the exact payload and Local/Remote destination badge before sending, scopes one-time approval to job, revision and destination with zero tools/edits/retries, and persists Disclosure activity. Automated backend tests cover synthetic secrets, unrelated rooms/jobs, provider switches, revocation and restart; Firefox checks cover 320, 390 and 1280 px. Verify against a live ComfyUI failure and real local/remote providers on physical devices.

Requested checkpoint · Unified permission inspection and app activity are implemented for the existing tools and Canvas result handoff. Review the ordinary tool list and the latest 30 redacted chat actions. Firefox checks cover 320–1920 px and simulated provider requests. Check revocation and ongoing activity across the physical phone and laptop. Independent cancellation, diagnostics for a single failed job, scoped file edits, installed apps and background rules remain separate work.

Owner direction · Implemented one reviewed Canvas result per action with inline and expanded controls. A simulated dice roller passed reload, duplicate handling, dismissal and Stop checks. Live provider and two-device testing are deferred to the owner’s later test pass. Characters can now build and update a live view while Bloom keeps the native composer. Keep normal dialogue, credentials, private inputs and unrelated app permissions out of any helper request.

2026-12-17 · Owner request implemented. Characters supports portrait and separate phone and desktop wallpapers. AI proposals cover V2/V3 fields, Gallery and the current attachment. Review, approval, undo, rejection, expiry and revision checks passed against simulated requests. Try an edit on the phone while the laptop has an older draft. Verify approval with a real provider and a Studio-generated image. Generic fields in other apps remain future work.

Blueprint §6.2–3 · Implemented the first registered app actions for Notes. Simulated requests verify scope, access revocation, restart, bounded reads, duplicate calls, stale IDs and disabled capabilities. Verify a harmless note over the LAN.

2026-12-17 · Blueprint §6.3 owner workflow implemented. Files supports verified saves, search, history and Trash. Notes supports independent copies to Files. Test a conflicting edit over the LAN. Model writes remain deferred.

2026-12-17 · Blueprint §4 and §5.2 implemented for standalone Lorebooks. Simulated requests cover stable group draws, World Info rule conversion, bounded pattern scans, preview, failed reply and retry, sibling regeneration, a later comparison candidate and restored branch timers. Verify on LAN with a real import, a rotation and a device switch.

2026-12-17 · Owner request implemented. Every comparison round has a shared seed. A single distinct explicit seed, including zero, sets the first round. With no seed or conflicting seeds, Bloom picks one. Later rounds get distinct random seeds. Repeating one candidate catches up to existing rounds. Regen all starts after the highest run among the selected models. A new model added on its own starts at the earliest seeded round. Earlier unseeded generations stay unchanged. Preserve rounds in the comparison, per-job settings and tree backups. Skip seed submission when the provider or catalog excludes it. Check actual payloads and live backend behavior separately.

2026-12-17 · Owner request implemented · Cross-chat scheduling passed a simulated run with 20 new replies, reversed model lists, three bases, one preset and two swaps. Checks covered single replies, stopping either chat, Hard Stop and independent servers. Firefox showed a queued second chat through reload at phone and laptop sizes. Verify two physical clients submitting to the same LAN endpoint, live GPU loads and Stop after locking the phone. Live LAN and Herdr access remain unavailable in this sandbox.

2026-12-17 · Owner request implemented. Number of regens applies to the current reply or Regen all for the saved comparison. Simulated provider checks covered 15 new runs across five choices, sampler retention, loaded model first, cancellation and branch continuity. Firefox checks covered 320–1920 px, drafts, history, count persistence and rerunning a comparison after a single-model retry. Verify on the LAN phone and laptop with real llama-swap loads, backgrounding, reconnect and Stop. Herdr and live GPU access remain unverified in this sandbox.

2026-12-17 · Owner revision implemented. Check multiple models in the ordinary switcher and send from chat. Simulated llama-swap tests cover warm-first ordering, grouped presets, delayed readiness, one warm-up retry, skipping a failed base, timeout and Stop. Recheck live on a large cold model. The owner confirmed Codex chat in Ovis works.

Owner revision · Implemented inline comparison before standalone lorebooks. Each prompt holds its own test, model runs, saved input and settings. Add models to old tests without moving the active conversation. Keep the preferred answer and compare the next message with the same lineup. The latest-only popup and four-model limit are retired. Local Ovis now keeps Codex in chat across a fallback poll. The owner marked the Codex fix complete.

Personas and card lore · Implemented with automated coverage for shared defaults, portraits, branch copies, prompt placement, keyword conditions and ordering. Verify on the LAN with two devices. Standalone books now share matching rules with card lore. Simulated tests cover global, room and chat assignment, export, restart, cross-device conflicts, tree restore, prompt parity and frozen comparisons. The advanced rules pass covers bounded patterns, optional weights, priority and branch-local timers. Check real World Info files and phone downloads.

Provider detection · Implemented and tested with simulated APIs, including mixed engines, manual overrides, cold Compare, request previews and persistence. Verify on the phone and laptop with a live llama-swap connection and check real GPU use. Extend detection to direct local engines when reliable metadata is available.

A simulated comparison ran 45 models serially and added a 46th after restart. Browser checks covered inline editing, reruns, draft retention and history. Validate with two presets on one loaded base and a cold swap. Check saved siblings, measurements, reconnect and Stop on phone and laptop.

Owner review follow-up · The compact Models editor, shared favorites, stable selection, scoped runtime actions, Studio fixes and upward Ovis resize have automated coverage. Restart Bloom on the LAN and open the original phone browser before checking imported favorites on the laptop. Try a cold swap while a named preset is selected, compare the request preview with live generation and verify targeted Stop during a ComfyUI run. Repeat with the phone keyboard open. The browser fixtures simulate both services.

In progress · Provider capabilities and Samplers. Backend filtering passed simulated catalog, restart and provider-switch checks. The controls and JSON preview now use those rules. The expanded preview matched a captured message request in Firefox. Firefox checks cover a changed catalog, identical IDs on different APIs, preset recall and a neutral reset. Check the resulting request against a live server. Verify phone quick tuning separately from all five pages of the app. Keep live checks separate from simulations.

Start the conversation engine with branch integrity, reversible recovery and generation settings. Inspect prompt supports prompt-only changes. Auto limits, warnings, reversible summaries and suggested titles work with simulated providers. Verify them on both devices alongside branch naming, star filters and whole-tree restore. Keep background execution for the app stage. Define a safe, optional single-job diagnostic before connecting ComfyUI to a model. Test it independently of workflow edits and retries.

The owner confirmed that replies stream together on the phone and laptop from either device. Firefox checks cover local recovery of unsent text and an image across reloads, switching chats, a rejected send and a slow acknowledgment. Repeat on the devices with separate drafts in the same chat. During a long reply, scroll up on the phone and open its keyboard. Check that reading position stays independent of the laptop. Inspect the prompt, change the model, lock the phone, resume the stream and use Stop. Keep chats, unsent work, model history and active apps intact. Test scrolling the bottom half of Home from an icon. Check that pulling chat over Home hides the icons under it and that Recents restores a running app. Compare an HTML review with the plan on both devices. Review open Project Plan comments before deciding the next implementation slice.

[Reconnect recovery](PROJECT-PLAN.md#jobs-sync-and-hard-stop) now covers chat jobs in two browser sessions. Automated checks cover Stop and Hard Stop with concurrent chats, a stalled model and a dropped stream. Repeat with the phone and laptop over LAN. Check Continue with an API that supports text completions. Verify that recovery preserves the saved branch without sending anything automatically. Switch providers and verify the saved usage. Try the compact model switcher with a large live catalog and check favorite ordering after a refresh. Repeat the sleep and Stop checks on the physical devices.

The owner chose independent editing of the transcript and model context. Forks inherit context settings at creation. Subsequent edits stay on the selected branch. Prove whole-tree backup and restoration before adding any privileged bulk editing. Branch-specific settings, local restoration and durable sampler snapshots now work in the development build. The pencil keeps the active path intact, records versions and leaves regeneration to the reader. The chat marks changes made just for the model. Check message restoration across devices, including a stale edit and a restored tree. Repeat the branch exclusion check on phone and laptop with a live provider. Verify the sibling, transcript and previous generations stay intact.

For long chats, separate limit detection and early warnings from the method used to manage history. Test the cost of moving the start of a long prompt with a real backend. Offer a summary of the first half of eligible messages. Fall back to sliding history if the warning is ignored. Keep a living document and memory retrieval open as additional strategies. Use this warning to test a popup assistant that can explain choices, navigate settings and propose branch-specific context changes through the same permission checks as character tools.

The [prompt inspector](PROJECT-PLAN.md#what-goes-into-a-prompt) now covers drafts and recent generations. Verify the estimates against a live provider and check that the phone and laptop show the same recorded input after a branch change.

Test memory on and off, two profiles, two prompts, quiet preference saves, optional notices, correction and deletion. Verify that a permitted search can find the preference after deletion of its source chat. Check that other characters cannot find it and that no search means no automatic recall.

Proposed app test. Start with Sakura’s introduction and a dice roller. Let the character add a detector after a user reports a failure. Verify one authorized follow-up for a reported error. Preview an updated app without restarting Bloom. Run a custom memory provider with its window closed and two devices connected. Check one execution per event, separate profile data, overrides, Off, Stop, an expired grant and rollback.

Test the general rule system with a custom game event, a timer and a phrase match. Verify the host can add a note without routing messages to an app or starting another turn. Check draft preview, edits, regeneration and branch isolation. Find a hidden background tool under Installed. Pause it, restart, revoke access and remove it with pending work. Verify no further deliveries. Keep saved canvas data out of model input. When explicit result sharing is added, verify that only the approved fields reach the model.

For the side assistant, start with a settings lookup that loads no chat content. Add permission-scoped recent actions and message range reads before edits. Compare independent summary jobs with small exchanges using the same source messages. Check summary quality, missing references, time, cost and cache reuse.

## The five original phases

This is a proposed delivery order for Bloom A. Several phases have partial builds. The status of another implementation cannot establish completion here.

1. **Blueprint and independent foundation.** Keep a single-owner browser OS, independent Node and SQLite code, an explicit migration and private local data. Update the plan when decisions change. The standalone project is published as bloom. One publishing command checks the final build, plan and handoff, scans outgoing history, commits release edits and pushes to origin/main. New files, edits, deletions, local exclusions and safe retries passed against a disposable remote. Keep local data out of releases. The phone has Home icons and a separate Recents view. Desktop keeps its full-width launcher and window controls.
2. **Backend.** Chat jobs support event replay and interruption recovery. Extend cancellation to future queues. Provider selection and sampler translation cover the current OpenAI-compatible controls. Model metadata informs tool support. Owner-selected sampler values are translated without catalog filtering. Check real provider behavior. Verify existing llama-swap status and GPU readings on real hardware. Verify thumbnail caching and range playback. Extend telemetry, media indexing and bundle storage. Verify backup, rollback and read-only migration before moving real data.
3. **Shell, chat and tuning.** Verify the compact phone sheet, independent desktop windows, branch cursors, prompt breakdown and response metadata. The compact tuning sheet, model detail pages and Send preview are available. Verify sampler constraints and per-model thinking levels. Check named model profiles, llama-swap, the active load and error strip and sequential comparison together on live hardware. Keep records after disconnect.
4. **Studios and app control.** Cards, personas, scoped lorebooks, Notes, Files, live scene patches, Media Studio and shared permission inspection are available for device testing. The one-time view helper is available. Preserve version history on restore. Extend single-file HTML Vault to packages and connect background rules. Use [approved app actions](APPLICATION-CONTROLS.md) for drafts, inspections and ComfyUI jobs. No dedicated RPG mode.
5. **Operator, stage and release.** Reserve elevated operation for one designated Pi profile after owner authentication and network restrictions. Keep models away from privileged controls in the password-free build. Human-operated Ovis is a native Bloom app backed by the local Ovis herdr plugin bridge with workspace/pane list, device selection, agent conversation, prompt answers, terminal view and replies. Owner verified it on the physical phone and laptop. Keep its privileged pane control on trusted networks until Bloom has owner authentication. Ovis includes a separate Run Log and touch Quick Actions dashboard; verify them on devices alongside scoped workspace controls. Test reaction video, optional Live2D, PWA installation and an optional Electron package. Keep shared media and private room history distinct.

## Live views

Blueprint §0.3–4 · Live views are active by default with branch snapshots, small updates, route maps and local drafts. The ten-turn simulation, Stop, backup and branch checks passed. Firefox covered 320–1920 px, keyboard and pointer resizing, split view and desktop positioning. Verify real model adherence and physical device continuity. A separate helper can now update one control on explicit request. Verify real model swaps and cancellation on both devices.
