# Bloom A design and current scope

Updated 2026-12-12. This is the living design for the rebuild in `bloom-a`. Check it before changing behavior. Update it whenever a goal arrives, changes, ships or is removed. Keep original observations in the [OpenBloom audit](../../../OPENBLOOM-DESIGN-AUDIT.md) separate from owner decisions below. [Menu inventory](../MENU-PARITY.md) tracks individual controls. [Roadmap](../ROADMAP.md) tracks sequence. [Application controls](../APPLICATION-CONTROLS.md) covers future permissions and AI interactions.

## Source of intent

Read the [original Bloom blueprint](../../../bloom/PROJECT.md), especially §0, the [56 owner annotations](../../../bloom/UI_COMMENTS.md) and [visual principles](../../../bloom/docs/design/language.md). These are planning references. Keep the prior implementation separate. The blueprint establishes goals and rationale, the pins refine them, and later owner decisions take priority. The OpenBloom audit describes observed behavior. It cannot define the limits of the new product.

[Project Plan](../PROJECT-PLAN.md) is the detailed, commentable plan that ships in Bloom A. Maintain the goals, evidence, open decisions and next checks there alongside this summary. Keep section IDs stable so existing comments stay attached. Distinguish proposals from accepted requirements.

## Owner decisions

| Area | Intended behavior and acceptance check | Current state |
| --- | --- | --- |
| Project Plan | New owner request. Read the whole plan in Bloom on either device. Search a topic, see the rationale, implementation and next check, then comment without leaving the section. Comments belong to the owner across rooms and stay outside model prompts. | Implemented. SQLite reopen and conflict handling passed. Firefox checked search, editing, event refresh, local drafts and printable HTML. |
| Plan documents | Owner request. Switch between the interactive plan and HTML summaries in one dropdown. Keep the current topic and draft when returning. Host reports and uploaded files stay out of releases and character context. | Implemented. Host reports are read-only and uploaded HTML is shared. The sandboxed reader preserves the interactive plan. Storage tests covered reopening and duplicate names. Firefox checked switching, unsent drafts, script blocking and deletion at phone and desktop widths. Physical device checks remain open. |
| Scope | A fresh browser OS for character and game chats, with model and PC management alongside. Aim for about 90% parity across important OpenBloom workflows. Skip the MiniMax filler apps. | In progress. No verified parity percentage. |
| Hosting and devices | HTTPS on 0.0.0.0, default 3003, no password during development. Keep the full-width taskbar. Prioritize actual phone use and check the laptop separately. | LAN launchers implemented. Live device checks outstanding. |
| GitHub release | Owner request. Create a new standalone repository named bloom from this project with one root commit on main. Keep private data and other projects out of the upload. | Published at Ganju0/bloom. The owner requested local PR review. `fetch-prs.sh` saves reviews under ignored `data/pr-review/`. The fetch also generates an HTML overview with shared paths. Four simulated PRs, an empty list, a changed revision and Git fallback passed with the working branch and local edits intact. The host fetched four real PRs. The local review opened in Project Plan at five browser widths. |
| Reconnect recovery | Owner request, based on blueprint §0.11 and §5.1. Replay missed events after a brief interruption. Use a fresh snapshot after a restart or a longer gap. Keep the active conversation, drafts and open apps. Preserve the prompt and partial answer on Stop. The recovery design also restores the previous branch after a crash during an empty regeneration. | Implemented for chat jobs. Two Firefox sessions verified missed updates, delayed and failed snapshots, Stop and restart. Physical phone sleep and live provider checks remain open. |
| Distribution | Ship Sakura and Pi only. Other cards, media, snapshots and private test captures remain local. Preserve existing databases. | Verified the two starters on a clean SQLite database and preservation of edits in an existing test database. |
| Pi | Exclude agent mode from the common hamburger and settings. Reserve future agent capabilities for exactly one designated Pi power-user profile. Imported cards, names, personas and prompts confer no privileges. | General toggle deliberately excluded. Pi has no elevated access today. |
| Isolation | Chats, notes and wallpapers belong to a room. Drafts, branches and saves belong to a chat or turn. Clear recents and temporary menus on character changes. Keep device preferences and API connections available across rooms. | Firefox confirmed empty recents after a character switch and retained chat UI after a branch jump. |
| Phone Home | Later owner decision. Launch visible apps from the home screen. Pull chat over them. Recents lists open apps and keeps wallpaper access. Leave desktop unchanged. | Firefox verified Peek, Half and Full, minimizing and returning to apps. Physical touch testing remains open. |
| Navigation | Swipes start on list rows as well as headings. Preserve vertical scrolling. Keep model lists continuous. Paginate large character, chat and alternative collections. Use the composer for phone chat navigation. | Firefox checked a horizontal wheel gesture over a row among 44 models and a separate 220-alternative fixture. Physical thumb test pending. |
| Providers and switching | Blueprint §0.9 and §3. Choose a provider for each API. Match sampler controls and parameter previews to the request. A switch affects the next generation on this device. Preserve drafts and running replies. | Implemented for the existing controls on OpenAI-compatible endpoints. The proposed behavior requires an explicit replacement for an unavailable model. Check real models, including their thinking and sampler restrictions. |
| Desktop | Independently movable chat windows with tabs, bounded resize and snap. Compact menus follow the owning chat on its left where space permits. Both conversations retain their own drafts and selection. | Two movable chat panes implemented. Firefox verified drag, docking and menu attachment. |
| Appearance | Every card can use artwork-derived glass or user overrides. Avoid any character-specific fallback. Show only the current display's glass slider. Replace Fonts & UI with theme controls for accents, surfaces, menu and popup opacity and blur. | Verified six private profiles in Firefox. A separate sampler test used 120 synthetic gradients plus neutral and transparent pixels. Manual contrast review remains open. |
| Wallpaper | The launcher offers set and reset, separate from the chat gear. Restore the original room scene on reset. OpenBloom allowed AI wallpaper changes. Bloom A will require scoped app controls for that. | Phone and desktop picker and reset implemented. Phone picker and reset passed in Firefox. AI action deferred. |
| Cards | Create, edit, version and export V2 and V3 fields. Preserve extra fields including advanced book and asset data. | V2 and V3 field round trips and restore passed. Lore fields and raw JSON available. PNG metadata replacement passed for PNG portraits. Full lore execution, asset management and CHARX remain open. |
| Branch tree | Bloom blueprint §4 and pins 54–56. Show ancestry, forks and the active path. Support collapse, search and jumping without reloading the shell. The reference chat manager shows a list. | The pickers show the current choice on open and after clearing search. The proposed return button reveals it from another page or a collapsed path. Firefox verified a path of 81 messages with 221 alternatives. |
| Statistics | New persistence and model analytics. Record model, usage, first output and speed per generation, including continuations. Keep history after API removal and restart. Distinguish estimates from reported and unknown values. | SQLite and Stats pages implemented. Disconnect, restore from disk and browser checks passed with simulated responses. |
| Prompt inspector | Owner request, based on blueprint §0.10 and §5.2. Tap the chat token estimate for a read-only preview of the selected path and draft. Tap a reply’s tokens for the input to a specific generation. Explain sources, order, estimated budget, reply reserve and omissions. | Implemented for chat and raw continuations. Simulated requests matched previews and recorded inputs. Provider tokenizers, positioned lore and real device checks remain open. |
| Apps and AI | Give characters controlled app actions with visible results and reversible edits. Allow model-drawn interfaces, canvases and game state. Avoid a dedicated RPG mode. Support Ovis communication inside Bloom if possible. | Sandboxed HTML and saves work. Ovis opens a separate window. App permissions, workflow operations and embedded Ovis remain future work. |

## Evidence and changes

- 2026-12-12 · Owner approved local integration of PRs #1–4. Chat replay and Project Plan use one event stream. An open draft preview follows context changes from another client while saved generation inputs stay fixed. On OpenRouter, a zero budget turns Thinking off. Switching it back on clears the zero, including when loading older settings. Separate tree and chat numbering still needs clearer labels.
- 2026-12-12 · Reconnect recovery uses a per-server history of up to 256 events or 2 MiB of encoded data, whichever fills first. Each checkpoint includes cumulative text and reasoning. The page remembers its last event only while it stays open. Server restarts invalidate old event IDs. SQLite holds the return point for a pending reply so an interrupted regeneration can restore the prior branch. For jobs from earlier builds without that record, an empty reply returns to its parent prompt.
- 2026-12-12 · Recovered the original planner. The tree was already a Bloom design goal in §4 and pins 54–56, although the OpenBloom reference showed a list. Per-turn token and speed fields were also planned. Permanent records across API resets and a model history page extend that earlier intent.
- 2026-12-12 · Pins 4 and 9 refine the three HTML lifetimes. Keep an accessible Canvas history, use HTML Vault for reusable apps, and let approved views update through small patches above the native composer. Omit a dedicated RPG switch. Keep the optional fast UI worker.
- 2026-12-12 · Restored endpoint-specific engines, complete custom model profiles, five tuning pages, dedicated llama-swap controls, sequential comparison, global sharing by explicit action, a separate operator log and reactivity limits to the roadmap. These are targets, with status tracked in Project Plan.


- 2026-12-12 · Corrected the scope of the reference audit. A prior 131-character run used six local profiles and 125 generated text entries. It exercised navigation and collection size. It provides no evidence about 131 different artwork palettes.
- 2026-12-12 · Replaced the ambiguous Details destination with Stats. Keep title editing and export there. Separate the visible path's text estimate from historical prompt and output usage. Count a generation once even when its message gets copied. Mark missing historical readings unavailable.
- 2026-12-12 · Removed the general Pi agent toggle from the parity target. The original menu is documented in the audit. The single-profile requirement supersedes that placement.

## Current verification · 2026-12-12

The combined build passed TypeScript, the production build, 41 automated tests, and seven Firefox suites covering the main UI, menus, features, Project Plan, prompts, providers and branches. Both new browser regressions failed on the original PR revisions and passed after correction. The prompt check edits the author’s note and character scenario through a second client, then compares the updated preview with the request. The OpenRouter check verifies the switch, translated preview and next simulated request.

Two Firefox sessions passed the recovery scenarios over a temporary in-memory transport. The native HTTPS test stopped before connecting because the environment could not enumerate LAN interfaces. Herdr also denied access to its panes. Restart the updated server and verify the actual LAN, physical phone and laptop, and live providers.

### Earlier feature checks

The reconnect pass used disposable databases and a simulated provider. The type check, production build, 27 automated tests, simulated Herdr launcher and local packaging checks passed. The Project Plan, main app, menus and feature checks passed in Firefox. One earlier feature run timed out reaching Add lore entry. Both reruns passed. Regenerating the app and printable plan also restored the missing storage and release text. All 27 topic IDs are unchanged.

`npm run test:reconnect` ran two Firefox sessions on one host over LAN HTTPS with native event streams. The 390 × 844 viewport used simulated touch taps. It recovered from a lost connection, a silent stream, an expired history, a failed snapshot and a server restart. The checks covered Stop before and after output, Hard Stop, a delayed thread response, unsent chat and Notes edits, scrolling a long reply, split chat at 1366 × 820, focus changes and a single usage record for a completed generation. Separate tests reopened copies of active SQLite databases to check crash recovery.

Physical phone and laptop checks remain due. Use a real model and verify thumb gestures, keyboard open and close, safe areas, app switching, split view, reading position, locking during generation, waking, reconnecting and Stop from either device. A tab the OS discards loses its in-memory drafts. Check that the server still has the conversation and job history.

The phone [Home screen](screens/home.png) places apps behind [the draggable sheet](screens/home-half.png). [Recents](screens/recents.png) restores running apps. The [plan reader](screens/plan.png) and [topic index](screens/contents.png) use the same topic IDs as the [complete HTML edition](../../public/project-plan.html). The planner test uses disposable feedback and simulates a remote change through the event stream. A real two-device test remains open.

Prompt inspector checks passed with `npm run check`, `npm run build`, `npm test` and the default, `CHECK_PROMPT`, `CHECK_PLAN`, `CHECK_MENUS` and `CHECK_FEATURES` Firefox suites. Tests compared previews and saved inputs with simulated requests, including corrections and raw continuations. They covered trimming, image handling, branch changes, Stop, expiry and restart. Firefox checked taps, keyboard focus, long text, retry and split chat at viewport widths from 320 to 1920 px. On the physical phone and laptop, check a live model, touch scrolling, keyboard changes, safe areas, switching apps, locking mid-reply, reconnecting, Stop and shared branch selection.

The [branch tree](screens/tree.png), [chat history](screens/stats.png), [model history](screens/model-stats.png), [card editor](screens/editor.png) and [desktop menu](screens/docked.png) show the current build with Sakura artwork and disposable test data. The model replies are simulated. Their timings are unsuitable for benchmarking.

Provider checks passed with `npm run check`, `npm run build`, `npm test` and the default, `CHECK_PROVIDERS`, `CHECK_PLAN`, `CHECK_MENUS` and `CHECK_FEATURES` Firefox suites. At widths from 320 to 1920 px, simulated APIs with matching model IDs verified the destination, chat parameter preview, saved settings, reload, missing models, Stop after a switch and separate drafts in split chat. On the physical phone and laptop, verify live provider requests, touch gestures, keyboard changes, safe areas, long replies, app switching, split view, screen lock during generation, reconnect, Stop and cross-device updates.

- The type check, production build, backend tests, palette test, LAN tests and simulated Herdr launcher passed. Firefox runs covered the main app, local profiles, large menus and the features above. The browser uses the real server handler in process.
- A 44-item model list accepted a horizontal wheel gesture starting over a row. The earlier UI review could not access the Herdr socket or host interfaces to restart the live backend. The reconnect pass used a separate temporary listener.
- The next review should compare the phone's menu size and glass controls on several real wallpapers, test both chat windows with different conversations, and reconnect an API after a real generation. Keep the existing server database when restarting.
- The audit is a partial inventory. Check a reference screen and its implementation before marking a parity item complete. Use separate rows for proposed additions and user overrides, including omissions.

## Reference and rebuild

| Workflow | OpenBloom evidence | Bloom A decision |
| --- | --- | --- |
| Chat controls | [ChatPanel](../../../OpenRoom/apps/webuiapps/src/components/ChatPanel/index.tsx) and audit m21–m23 | Keep the order of working conversation actions. Leave Pi agent mode out. Open recent chats through the composer on phones and the chat header on desktop. Canvas and Characters remain apps. |
| Scenes | [Registry](../../../OpenRoom/apps/webuiapps/src/lib/appRegistry.ts) and [shell](../../../OpenRoom/apps/webuiapps/src/components/Shell/index.tsx) dispatch SET_WALLPAPER and restore scene state. | Manual JPEG, PNG or WebP overrides are per room and display class. Reset returns to the original scene. Scoped AI requests belong to the [future app controls](../APPLICATION-CONTROLS.md). |
| Theme | Original room palettes, image or live backgrounds, saved chat settings | Imported rooms can retain OpenBloom styling. Room glass and Classic use sampled still artwork or portrait, then the room palette or a neutral accent. The same algorithm applies to every room. A manual color overrides the automatic accent. |
| Chat management | Audit §5.16 describes the chat list, usage tiles and history. | Tree navigation and permanent per-generation model history are separate additions. Keep each continuation and regeneration as a distinct run. |
| Cards | The original editor is one reference. The [V2](https://github.com/malfoyslastname/character-card-spec-v2/blob/main/spec_v2.md) and [V3](https://github.com/kwaroran/character-card-spec-v3/blob/main/SPEC_V3.md) formats define the field target. | Profile, Chat, Lore, Creator and Data tabs cover the fields. Advanced structures use JSON. Importing, editing and retaining a field do not imply the inference runtime executes it. |

## State boundaries

Opening the inspector sends draft text and an image flag to the Bloom host for a read-only preview. It does not create a turn, call a model or broadcast the draft. Only a reply on the selected path can expose its original input. Corrections include the reply being rewritten. Guided generation omits that reply.

The server keeps up to 64 generation inputs in memory across chats, limited to 8 MiB of serialized data. Edits do not rewrite them. Deleting a reply drops its inputs and restarting clears the cache. Keep connection secrets, image bytes and project feedback out of the inspector. Durable generation statistics remain separate.

SQLite stores connections, personas, rooms, notes, cards and their versions, chat trees, turn attachments, game saves, generation records and wallpaper overrides. Active paths are shared by clients viewing the same chat. A separate chat has independent ancestry. API connections and model statistics span the installation. Personas are reusable and each chat keeps its applied copy.

The host stores a provider selection per API. Earlier connections use Custom to retain their existing controls. The browser remembers the active connection and exact model ID for both chat panes. Only a single model on a single API can become the initial choice automatically. A refresh that drops the active model keeps its settings available if it returns. An older discovery response cannot replace a newer catalog. Stop still targets the original job after switching.

The device remembers room appearance, visible apps, selected tabs, model tuning, pins and general UI preferences. Switching characters clears open apps and transient menus. Save edits before changing rooms. Composer drafts and pending images stay in memory per chat. Closing the browser loses unsent drafts. A new character is a workspace within one owner's installation and has no independent login.

## The room comes first

Bloom is a browser desktop for character conversations and games. Keep the character visible when reading and writing. Let the conversation, game and tools share the room's color. Use OpenBloom as the interaction reference.

- On a phone, chat slides between a handle, a half-height sheet and a full conversation. Keep the composer and the full-width taskbar within reach.
- On a laptop, leave the stage visible beside chat. Use the same message styles in both panes of a split.
- Keep familiar labels such as Chat, Characters, Appearance and Stop. Reserve model and sampling terms for the controls that need them.

## Room glass

Sample the artwork once when the room changes. Use its color for accents, edges and a light tint in the glass. Let the wallpaper show through gaps. Soften details behind the words and add more contrast to the message surface on bright art. Use a stronger surface where a floating control covers other text.

Room glass is the default for new cards. Imported characters with saved opacity choices start with OpenBloom glass. Classic keeps the previous rendering. Auto tint follows the art, and the color swatch sets a room override. Keep existing per-room choices on the device. The sheet, cards and controls share the variables in `src/glass.ts` and `src/style.css`.

Check both chat layouts and the open settings panel. Run `SHOTS=/tmp/bloom-screens npm run test:browser` after building. The contrast check samples backgrounds under visible message lines with white text at default settings. It covers the fixture images and viewport sizes in the test. Check custom art, slider extremes, actual touch input and browser-specific blur on the phone separately.


## Menu navigation

The branch and alternative pickers let a reader browse other pages and return to the current choice without changing the conversation. Tapping the current alternative preserves later messages. Edited openings stay alongside the card’s greetings. Reply previews omit hidden thinking and canvas source. They show models and speed from saved generations, including continuations. Mark estimates and keep missing readings distinct from zero. A copied or edited message has no usage of its own until generation. Independent cursors for two views of the same chat remain deferred.

Branch navigation passed `npm run check`, `npm run build`, `npm test`, release and launcher dry runs, and the default, `CHECK_BRANCHES`, `CHECK_PLAN`, `CHECK_MENUS` and `CHECK_FEATURES` Firefox suites. Viewports from 320 to 1920 px covered simulated taps, keyboard focus, paging, collapse, long text and reload. After API removal, both pickers preserved drafts during navigation and all 43 simulated generation records and model totals stayed unchanged. On the physical phone and laptop, check real model speeds, touch, keyboard changes, safe areas, long replies, app switching, split view, lock during generation, reconnect, Stop and cross-device selection.

Use [the menu map](../MENU-PARITY.md) when placing options. Keep quick conversation changes next to the composer. Use full app pages for browsing a library or configuring several things together. A tab and a continuous swipe should reach the same page. Use a single underline for selection, thin row separators, right-aligned values, and switches for immediate choices. Keep search and pagination visible on large character and chat collections. Models use continuous search results. App visibility and permission to operate an app are separate decisions.
