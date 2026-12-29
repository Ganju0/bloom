# What can Sakura do in Bloom B?

**27 December 2026 · Source audit.** Of the 15 default native apps, **6** let a character perform some of the work, **7** accept only an opening request and **2** have no character launcher. Diagnostics and legacy Ovis are optional. The count covers each window’s own functions. Chat, desktop controls and installed apps are separate below.

**Direct** means Bloom offers a specific function on an eligible turn. **Review** means the owner must apply or approve the result. **Open** means Sakura can request one window after the reply. The result confirms the request, never that a device displayed it. **Host** means a separate Pi Agent & shell grant can do related work on the server. **Owner** identifies manual controls, including choices worth keeping in human hands.

## Native apps

The first 13 rows accept `desktop_open` by name or ID. The list comes from `src/api.ts` (`appList`, `ids`), the window switch in `src/main.tsx` and `server/presentation.mjs` (`launchNames`, `resolve`). Hiding an icon changes the launcher. Tool access is controlled separately.

| App | What you can do manually | What Sakura can do |
| --- | --- | --- |
| Characters | Create, import, switch and restore cards, edit art, manage groups and personas. | **Review.** Read her own fields with `character_read`, optionally list Gallery IDs with `character_images` and submit `character_propose`. You approve. No room switching or group management. |
| Media Studio | Configure providers, map workflows, generate, manage Gallery, jobs and stage reactions. | **Direct / Review.** `comfy_*` can inspect, import and configure workflows, find models and media, draft, generate and conditionally set wallpaper. `horde_*` can list models and styles, draft and request images. Horde always requires approval. ComfyUI follows Ask before running. No reaction editor or job manager. |
| Canvas | Browse chat previews, open room apps, run, download, pop out, restore saves and install. | **Direct.** Return HTML in a reply. On a branch with a Canvas, `canvas_read`, `canvas_edit` and `canvas_install` read, create an edited preview or install an independent copy. No room-wide archive, trash or save restore. |
| Files | Upload, import a draft through New file → Import text, search, preview, edit, download, recover versions, trash and install HTML. | **Direct / Review.** `files_list` and `files_read` cover permitted documents. `files_edit` checks the revision and proposes or saves. `files_write` requires direct access to all shared text files. See the HTML exception below. No native download, restore or trash. |
| Notes | Write room notes, keep drafts, copy to Files, trash and restore. | **Direct.** `notes_list` and `notes_read` cover saved notes. All-notes access adds `notes_write` by ID or title. With both grants she can read a note and write a file. No unsaved drafts, trash or restore. |
| Themes | Preview and edit designs, save layouts, restore, set defaults, undo and delete. | **Direct.** `desktop_read`, `desktop_update` and `desktop_config` cover chat or room styles, CSS, wallpaper, decorations and named appearances. Even a full apply by Sakura leaves windows and presentation alone. Owner handles global defaults, layout, undo and deletion. |
| Models | Connect APIs, refresh and favorite models, tune presets, inspect usage, load and select. | **Open.** No connection, preset, selection or chat-model status tool. An owner-selected coding model can service an HTML build. |
| llama-swap | Inspect loaded models, profiles, requests, logs and throughput. Unload or cancel. | **Open.** No queue, profile or load controls. **Host** can inspect an available service independently. |
| Chats | Create, select, rename, branch, import, back up, export and restore conversations. | **Open.** Sakura receives the prepared conversation. No history browser, branch selection, backup or transcript editor. |
| Lorebooks | Create, import, edit, export and assign books globally or by character or chat. | **Open.** Matching entries can enter the prompt. The embedded `character_book` field can be proposed separately through card editing. No standalone book search or assignment. |
| System | See CPU, memory, GPU, reported models and recent generations. Open a specific llama-swap connection. | **Open.** No native readings or job history tool. **Host** can collect machine readings. |
| Project Plan | Browse topics, reports and the HTML App lab, upload documents and manage comments. | **Open.** No topic, document or comment tool. **Host** can read accessible project files. |
| Settings | Grant access, inspect activity, pause tools, manage jobs, rules, visibility and device preferences. | **Open.** No permission, rule, Stop or device preference controls. Styling has its own tools. |
| Agents | Start and resume Codex or Antigravity sessions, answer permission requests and stop work. | **Owner.** No window request, session or approval tool. Pi delegation uses a different service. |
| Pi Agent | Choose model, session and workspace, steer work, use canvases, review proposals or save directly. | **Host.** No window or session controls. Sakura can run commands and file operations or delegate a separate task with the grant below. |
| Diagnostics · optional | Record, inspect and share device checks. | **Owner.** No launch or browser recording tool. |
| Ovis · legacy | Navigate machines, workspaces and terminal panes, send prompts and check usage. | **Owner.** No launch or pane control tool. |

## Beyond the launcher

| Surface | Manual controls | Character route and limits |
| --- | --- | --- |
| Desktop | Use Recents, pin, focus, move, resize, tile, split and place an app on the desktop. | **Open** a permitted native or installed room app. The sending device can share window names and permitted saved selections. No screen inspection, pinning, placement or window management. |
| Chat, Studio and Dialogue | Choose presentation, model, reply, regeneration, context, summaries, extensions, initiative and Stop. | Reply using prepared context. No equivalent controls. Proactive allows one `check_back` for an eligible opening or a delay of 5–300 seconds. Ask is a separate helper with its own reviewed proposals. |
| Character memory | Inspect entries, choose the profile, prompt and notices. | **Direct.** `memory_search`, `memory_save`, `memory_update` and `memory_delete` operate across this character’s chats when enabled. |
| Live views | Show a branch panel, choose an option or fill a draft. | **Direct.** `view_create`, `view_read` and `view_patch` manage blocks. `values_read` and `values_set` bind text or numbers across panels and decorations when both Live views and Desktop styling are enabled. Drafts stay local. |
| Installed HTML Apps | Install, edit, roll back, fork, share, bind a chat, manage saves, links and model tasks. | **Direct.** A marked HTML reply can install a new app. With HTML Apps enabled, `pi_list_webapps`, `pi_read_webapp`, `pi_edit_webapp` and `pi_build_webapp` operate on HTML projects owned by this room. Owner manages availability, bindings, sharing, rollback and saves. |
| Folder Web Apps | Install and update a built folder, run it and restore versions. | **Open** once installed. Same live actions as HTML Apps. No folder install or update tool. **Host** can edit and build accessible project files. The HTML editing tools exclude folder builds. |

**Live interaction.** A primary solo send can include up to four visible Canvas or installed app frames. `app_read` returns published selection, reported issue and declared actions. `app_action` runs a declared control on that device. An unconfirmed result needs a human check before retrying. Private saves, source and arbitrary clicks are outside this interface. Opening a closed app cannot retroactively add it to the sending snapshot.

**Files.** In Files use Upload, open the file, choose **Share for next reply**, then send a message. Cancel from Files or above the message field. The standing Shared Files switch covers editable `.md` and `.txt` documents. A separate one-reply selection can expose one UTF-8 `.html` or `.htm` upload up to 1 MB as read-only source. It temporarily takes priority over room access. Uploading or selecting HTML does not install it or grant access to the host filesystem.

**Host access.** `pi_bash`, `pi_read`, `pi_write`, `pi_edit` and `pi_task` need Pi Agent & shell. General Pi tasks can also use Bloom workspace tools across rooms. The separate HTML Apps grant delegates a targeted build without shell access. A missing native tool describes the chat interface. It does not limit what a separately authorized host process can reach.

## How to verify

Start with a normal solo message and a model that supports tools. Check Settings → AI Access, global pauses under Apps & Jobs and the actual result in Chat activity. The default budget is four rounds and eight calls. Group, comparison, batch regeneration, Continue, summary, title and app-chat requests omit the normal tool set. Initiative events can use live and display controls but cannot consume the typed request’s file, note, card, media, memory or host permissions.

- **Routing** · `server/generation-start.mjs` gates each turn, `server/prompt.mjs` and `server/app-tools.mjs` select the schemas, and `server/generation.mjs` checks and dispatches calls. `src/notes-access.tsx` previews the base tools before live frames are known.
- **Data and views** · `server/app-access.mjs`, `file-access.mjs`, `character-edits.mjs`, `generation-memory.mjs`, `generation-studio.mjs`, `views.mjs`, `values.mjs` and `desktop-appearance.mjs` enforce the individual operations.
- **Apps and Pi** · Trace `src/live-frame.ts` through `server/workspace.mjs`, `generation-canvas.mjs`, `generation-pi.mjs`, `pi-agent.mjs` and `canvas.mjs`. See `tests/presentation.test.mjs`, `workspace.test.mjs`, `desktop-workflows.test.mjs`, `character-pi-access.test.mjs` and `files-shared.test.mjs`.

## Changes and remaining work

- [x] **Window discovery.** `desktop_read.launchNames` lists the 13 supported native IDs separately from style targets and installed room apps. Each name resolves through the same launcher.
- [x] **Live app limits.** `app_read.kind` identifies a Canvas, HTML App or Web App. Only editable HTML Apps expose an editor ID. A folder build retains its live actions and points to Update from folder.
- [ ] **Protect concurrent edits.** Check an expected revision when `notes_write` updates a note. Verify that an intervening laptop save survives a stale phone request.
- [ ] **Make model questions answerable.** Offer an opt-in read-only summary of the active model, context budget and tool support. Exclude endpoints, keys and transcript text. Keep model changes and grants with the owner.

**Local trial.** In a disposable Sakura chat on a 390 px browser, Qwen4 called `files_list` then `files_read` and reported AMBER-4927 from the upload. Shell tools were disabled. The pending selection disappeared after the answer.

**Device checks still due.** On a phone, request Notes, confirm the selected saved title and edit a note. With the same chat on a laptop, verify that app actions reach only the sending device and a recalled appearance preserves each layout. Test revocation, lock, reconnect and Stop before repeating any unconfirmed action.
