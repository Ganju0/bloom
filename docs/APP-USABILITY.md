# App usability · 26 December

Baseline `81ce624`, [cleanup sprint](CLEANUP-SPRINT.md) lane C. Firefox 146.0.1 with disposable data, simulated services and a synthetic GPU. Results describe browser viewports. No live models, host tasks or physical devices.

## Three baseline priorities for lane D

1. **Keep the active app visible on resize.** With chat open, maximizing a desktop app then shrinking to phone width put full chat over the app. The window still had a valid bounding box. Check the center with `elementFromPoint` and test a real control after the transition. Preserve intentional chat overlays.
2. **Make permission scope visible.** Under one character's name, Live views and Desktop styling actually change Pause for everyone. Enabling other room grants can also resume a globally paused tool. Show the installation scope before the action and keep global Pause independent of character grants. Separate host access from a bulk change. Keep Jobs, visibility and device defaults in Settings.
3. **Keep the user's place in wide windows.** Start with Media Studio's preview next to its controls and a gallery sized to the window. In Chats retain the filter, page and visible row per conversation across a switch. In Characters show the searchable library beside the editor when space permits. Keep one pane, readable labels and swiping in small windows.

## Measurements and evidence

Each built-in app was opened from Apps at 1280×800 and 1920×1080 with chat visible. Initial widths at those two sizes were **640/640** except Models **530/530**, Settings **410/410**, Media Studio **700/700** and Project Plan **808/880**. Each was dragged to **320** at 1280, tiled into two columns beside chat (**407** each), and maximized at 1920 (**1460**). Home launches at 320×568 and 390×844 gave **320×510** and **390×786** app windows. A saved HTML App matched the 640 defaults, tile, maximum and phone sizes. Dragging the right edge near its title bar also reached 320.

Uppercase flags name scenarios in the Firefox suite. Run `npm run test:matrix -- SETTINGS DESKTOP_CLEANUP` or substitute the relevant checks below to collect new captures. The geometry survey covered initial states. Populated tasks used selected sizes. The local Project Plan report includes paired captures from the cleanup checkout. Captures are excluded from the published repository.

Counts start in the app and count buttons or selected options once. Text entry, scroll, OS file choice and waiting are excluded. Apps → app adds two clicks on desktop. A visible Home icon adds one tap. Counts are observed sequences or indicated portions of longer scripted tests.

| App | Task and evidence | Friction or gap |
| --- | --- | --- |
| Media Studio | From synced ComfyUI, change width, Generate twice → Queue → Gallery → tile → Dismiss → Create (7). Width 768 retained. HORDE also exercised Stop and Gallery → image → Use as img2img source (3). `Media_Studio/`, COMFY, HORDE, OUTPUTS | At 1460 the latest image extends below the form and two gallery tiles span 713 px each. Compare via Gallery. The ComfyUI fixture has no input slot to test reuse. |
| Characters | Search 121 cards, Edit → Change Phone wallpaper → Upload → Greetings → Profile → Save → Edit (7 including the upload control). Text and artwork persisted, query retained. `Characters/`, CHARACTER | At 1460 the room button spans 1350 px and Edit sits at x1417. Editing replaces the library. Keep Edit distinct from entering a room. |
| Chats | Branches → Starred → clear Starred → filtered result → Apps → Chats → search by name → result (7 clicks including reopen, two searches). Returned to named leaf among 302 turns. `Chats/`, BRANCHES | Selecting closes the manager and clears search. Row excerpt is the preview. `BranchTree` remounts on leaf change. |
| Models | Open model → Custom → Create → Preset → Core → Save → Use (7). LLAMASWAP, FAVORITES, FEATURES | Loaded status and stars share a compact row. Model detail replaces results. Test returning from Stats with filter and scroll preserved. |
| llama-swap | Runtime shows ready and loading models, Logs → Activity (2). LLAMASWAP | Activity reports requests and throughput. GPU memory needs System. No end-to-end queued load timing established. |
| Canvas | From two saves, Versions → Undo last → Save to Apps → Save to Vault → Open app (5). Trash → Restore → Open app (3). CANVAS_VAULT | Version rows show metadata. Undo restores the player. The same install changes names from Apps to Vault. |
| Lorebooks | New book → Entries → Add lore entry → Matching rules → Pattern keys → Save → Chat → Chat menu → Prompt inspector (9). LORE, `pair-before/lore/` | Book and Use in both expose assignment, with one underlying editor. The draft preview included the test entry once for “mooOn” and omitted it for “cloud”. PROMPT failed separately on focus order. |
| Files | Search 120 documents, open → Preview → Edit → Save → History → version → Use version → Save (8). Restored bytes verified. `Files/` | Full-width preview lines stretch across 1460. FILES separately timed out on a hidden second-page result during conflict setup. |
| Notes | Select A → Keep draft → B → Keep draft → A (5). `Notes/` | 21,000 characters intact. Selection 230–250 and scroll 780 returned at caret 21,000 and scroll 3887. Restore each draft's position. |
| System | Read simulated GPU 24,200/24,576 MiB on open (0), wait for next 10 s poll, inject failure. `System/` | Successful refresh held geometry. Failure erased all readings and showed “Reading system information…” until another poll. Mark stale readings. |
| Ovis | Expand prompt → Dismiss (2), draft retained. DEFAULT, CODEX | At 320 the Workspaces label needs 63 px in a 44 px button. Check long transcript latency in lane A. |
| Pi Agent | New session → select previous → Send slow fixture → Stop (4). Draft restored and one Stop visible. PI | At 320 the selector clips the target name while Direct save remains visible. Preserve a way to inspect the full destination. |
| Project Plan | Contents → topic → Jump to comments → Add comment → switch document → return (6). PLAN | Wide index and article coexist. At 407 Contents replaces the index. Keep this adaptive pattern and saved reading position. |
| Settings | Room notes on → off (2). Live views off → on (2) changed installed tool state. `Settings/`, APPS, ACCESS | Scope issue above. At 410 the three launcher rows push instructions and Save down the page. |

Also checked regular → Compact chat → Full chat (2) with draft retained at 1280 and 320, Ask via Alt+K plus submit (1), Apps → tile via taskbar, and saved app versions via menu → Versions → Back (3). See `Chrome/`, `Lantern/`, CANVAS_VAULT and BRANCHES for alternative pickers. Physical keyboard clearance, touch, reconnect and live model latency remain unverified.

At 390, a short typing sample used 4 warm-up characters and 40 more at 22 ms intervals per field. All final strings matched. Input to the second animation callback had a median of 12–13 ms. P95 was 19 ms for Models connection name, Chats and Files search, Settings instructions, Project Plan search and Studio prompt, 20 ms for Notes, Characters search and Pi, and 21 ms for Lorebooks name and Ovis. See `pair-before/typing2/typing.json`. This includes a frame interval, without measuring physical display latency. System, llama-swap Runtime and the Canvas library had no matching text-entry task. Lane A separately stresses long Ovis transcripts.

## Media Studio follow-up

With at least 640 px of desktop page content, Create puts the current output beside the form. The same seven actions kept width 768 across Queue, Gallery, inspection and return. In the 1460 px window a square preview shrank from 1434 to 603 px, gallery tiles from 713 to 198 px and Queue tiles from 1412 to 150 px. Both queued results fit together. At 320 the stacked preview kept its position and size. Compare `pair-before/Studio/` and `pair-after/Studio/` with the same synthetic images. For Horde, compare `horde/horde-result-desktop.png` under those roots with the form scrolled 200 px.

The new ComfyUI and Horde layout checks failed at baseline and passed after the change. Firefox COMFY, HORDE, OUTPUTS and DIAGNOSTICS passed in the isolated build. Check real portrait and video outputs on the phone and laptop.

## Pi Agent follow-up

At 320 the pinned target previously showed only “Sakura · Dic”. With at most 480 px of content, the selected room, app and version now wrap over the native picker. Direct save stays alongside. Unpin → choose a room → choose the saved app (3) left the switch off. Compare `pair-before/pi/` and `pair-after/pi/` for 320, 390 and long-title captures. In a short 320×390 viewport the long label scrolls within its field. Wheel scrolling was verified. Physical touch and the OS picker remain to check.

The target geometry check reproduced the baseline issue. The isolated build and Firefox PI passed with the new checks for label visibility, native hit testing and target changes. The existing draft, simulated Stop, proposal and landscape checks passed.

## Other fixes and checks

- Settings uses AI Access, Apps & Jobs, Theme and Chat defaults. Wallpaper lives on Theme. Launch Models and System from Apps. A global Pause disables the matching grant and bulk enable. The bulk action still grants shell access when used. APPS checks the disabled state, Resume and room access. SETTINGS checks real pointer access through a resize, saves instructions and reloads.
- SAFE_AREA sets simulated portrait and landscape insets, then shrinks the visual viewport over the keyboard. The previous inset patch grew the 34 px bar to 68 px on a simulated 34 px inset. The first correction left a gray strip under the bar at y 810. A subsequent check tests the last visible pixel. The 390 × 844 bar now spans y 810–844 even with a stale 34 px bottom inset. Confirm the phone’s own system area separately. A 390 px keyboard viewport keeps the bar at 356. COMPOSER checks the reading position. The two resize cases in DEFAULT and CHARACTER cover app focus and a deliberately raised phone chat.
- DESKTOP_CLEANUP opens 121 cards, searches and edits, dismisses a discard prompt, restores a narrow window and saves the right card. It also exercises a failed System poll between successful readings. BRANCHES checks return to a filtered path. FAVORITES checks a scroll offset of 760 in a 44-model list and a phone favorite filter after visiting Stats.
- NOTEDRAFTS returns to a 21,000-character draft with the selection still at 230–250 and scroll at 780, including after the next frame. FILES checks edit conflict and restored content using 120 files. Both preview panes cap text at 78ch.
- DEVICE runs the development-only Diagnostics workflow at widths from 320 to 1920. Its streaming mock buffers the three writes. Use actual LAN results to check delivery. CODEX reproduces a missing transcript across pane switches, including a 503, background recovery, a 320 px resize and separation of remote identity and quota.
- CODEX, DEFAULT, OVIS_STATUS, OVIS_STARTUP, OVIS_ARRIVAL, OVIS_TYPING and STREAM_PERF cover polling, character input and background generation. See the [sprint measurements](CLEANUP-SPRINT.md). Direct tests of a physical keyboard, native selectors, browser bars, LAN sync and local providers are still due.
- Lorebooks, Canvas, llama-swap and Project Plan keep their existing layouts. Improvements still worth testing include the Canvas promotion labels, iframe resize interaction and live queued loads. The second column below describes the original settings inventory before these changes.

## Settings ownership at baseline

Traced through `src/menus.tsx`, `notes-access.tsx`, `apps-manager.tsx`, `theme.tsx`, `main.tsx` and the server schemas. Table names below are SQLite. Device keys use the `bloom-a.` localStorage prefix in `src/api.ts`.

| Controls | Storage, scope and overlap |
| --- | --- |
| HTML Apps and its coding model, Pi Agent & shell, Unlimited tool calls, AI Horde | `room_tool_options` per room. Horde grant tied to provider base URL. Standalone Pi's `piDirectSave` and session drafts `piDrafts` are separate device choices. |
| Shared Files, Room notes | `file_grants`, `app_grants` for notes. UI writes room-wide grants or clears them. Legacy chat selections can affect effective status. Files span rooms, notes belong to one room. |
| Memory, Character card editing, ComfyUI and Ask before running | Room `room_profiles`, `app_grants` for character, `comfy_grants`. Profile and Memory in the card editor also edit card access and memory respectively. Studio provider setup (`comfy_config`, `sm_config`, `horde_config`) is installation-wide. |
| Live views, Desktop styling, installed tool Pause | Same installation-wide `installed_apps.paused` via `appPause`. Individual branch views and scoped appearance data are separate. Register and remove affect the tool registry. |
| Enable all tools, Reset to defaults | Multiple writes, no separate setting. Enable includes Pi and resumes paused tools, omits Horde. Reset clears Pi, unlimited, Horde, Files, notes and card access. It does not restore Memory, ComfyUI or prior pauses. |
| Chat activity, tools for next reply, active jobs | Activity opens the chat log. Tool list derives from current grants, model and branch. Jobs and Cancel/Stop all act across rooms. None stores a new preference. |
| Automated rules, Job diagnostics | `event_rules` and `event_rule_runs` for room rules and shared rules. Diagnostics uses a single installation-wide `diagnostic_settings` row. Approvals and disclosures retain room and job context. |
| Visible apps, Show all apps | Device `hiddenApps[room]`. Pins and window arrangements use `pins` and `windowArrangements[chat]`. Visibility does not revoke access. |
| Presets, accent, app/taskbar and popup colors, opacity, blur, atmosphere and strength | `desktop_appearances` at global → room → chat scope. Save as default sets the global fallback. Theme changes affect shared scope. History and named room desktops use `desktop_history` and `desktop_configs`. |
| Chat appearance, Wallpaper | Contextual jumps to existing editors. Chat glass, bubbles, text, icons and framing use scoped appearance. Accent and automatic tint edit the same fields as Theme. Wallpaper by display uses `wallpapers` for a room and `scoped_wallpapers` for chat/global. |
| Interface font, UI scale, iOS zoom, motion, message page size, system and post-history instructions | Device `ui` across characters. Branch system prompt, persona, author's note and context overrides use `context_versions` and `turn_context`. Keep these distinct from model instructions. |
| Model manager, System monitor | Launcher shortcuts only. Models owns `connections`, `custom_models`, `model_favorites` and statistics. Device selection/tuning use `model`, `tuning`, `default.<model>` and `presets.<model>`. System reads live resources. Remove redundant shortcuts while preserving contextual model setup and related editors. |
