# How characters should operate Bloom

**29 December · Owner request · Message attachments** · The plus beside the draft sends selected text and HTML as source in the conversation. The source counts toward context and stays with the message when branching. Read it from the prompt. This action creates no Files grant, installs no app and runs no HTML. Files → Share for next reply remains a separate, temporary share.

**29 December · Owner request · Native apps** · The indicator beside each text file follows the same active file grant as Settings → AI Access. A one-reply HTML share uses its own cancel action. An unavailable model or paused service does not change the grant. These labels describe Bloom’s file tools only. Host shell access remains independent. Opening a Canvas destination, chat or runtime starts no generation and grants no access.

**29 December · Owner request · Settings** · Show the effective scope of Room notes and Shared Files. If an app is paused globally, identify the switch in Apps & Jobs. Preserve one-reply HTML sharing, selected items and review requirements when browsing. Keep the separate host switch. The client includes the saved revisions when changing Files or Room notes. Revocation removes the active record. If another chat has a scoped choice, turning on the same service here uses this chat. A one-reply HTML share has an End share action. The saved room setting becomes visible again when the share ends.

**28 December · Follow-up requests** · Retain completed tool results in eligible solo Pi chats even when a reply also saves a memory or is stopped. Respect the current branch, model and access. A previous statement about an action is not evidence of completion. Check the current state before resuming interrupted work.

**28 December · Chat text** · The owner’s text size (8–22) stays in browser storage. A saved theme or character can supply the default. The message box, sent text and expanded reasoning follow the reply typography. Changing local size leaves theme history, font family and interface scale alone.

**28 December · Models → APIs** · A saved API may be offline. Keep the connection ID, saved presets and stars when correcting a port. Refresh models after starting the server. A failed refresh at the same address preserves its last known list.

## Remote owner access

**28 December · Owner decision · Implemented** · Open the printed HTTPS address from a phone or laptop. Verify the server fingerprint. Enter a username and a password of at least eight characters and choose **Create account**. Terminal password recovery uses the same minimum. Opening a page reserves nothing. The first successful submission wins. Anyone who can reach an unclaimed installation can become the owner, including via VPN. Claim it immediately on a trusted network. Subsequent browsers sign in with the same account.

- Setup, sign-in and blocked access use the bundled Sakura wallpaper and flower portrait. Personal wallpapers, desktop CSS, uploaded icons and other room assets stay behind login.
- The username supplies the built-in chat persona and may appear in model prompts. Unused starters, new chats and groups use that name. A saved persona selected as default still takes precedence for new individual chats. A branch reset restores the built-in name. Existing conversations, saved contexts and explicit imported names stay intact.
- **Settings → Security** shows active sessions and recent sign-ins. Sign out of this browser, or confirm the password to revoke another session. A remembered browser session lasts up to 30 days. Revoking access disconnects live requests. It does not stop a background job already running on the server.
- **Edit IPs** starts with restrictions off. Choose individual private LAN or VPN IPv4 addresses, including Tailscale addresses. Keep your current address when editing remotely. An address can represent several devices behind a router. An IP filter is an additional check. The server’s loopback address always permits the login screen. Local proxies or tunnels can also originate there.
- **Recovery** · On the host or over SSH run `./start.sh --reset-password` with the same data directory. It asks twice without echoing the password, changes the stored verifier and ends existing logins. It preserves the account, persona and IP list. A shell running with the server user’s privileges, including an unrestricted Pi harness, has access to that user’s files.
- Owner mode protects private routes and streams. Opaque app frames get access to their own asset directories through revocable paths. The session secret stays in an HttpOnly cookie. Password-free development is an explicit choice before the first protected launch. The separate demo uses temporary data.

**Checks** · Concurrent creation, stale setup, restart, sign-in from another browser, private content, shell endpoints, independent session revocation, scoped Web App assets, a Tailscale-only list, local recovery, username substitution, custom persona preservation and password reset. Verify physical phone and laptop behavior across LAN and VPN transitions.

**Superseded** · The owner dropped startup keys and their replacement command to simplify setup. Defer editable security files, browser approval and rotating API keys.

## Apps connected to the PC

**28 December · Owner decision · Planned.** A connected app can show a host task or request a specific operation on the computer running Bloom. This policy supersedes the earlier suggestion to approve every permanent installation. The current HTML Apps and Web Apps still run in sandboxed frames.

| Situation | Installation and use |
| --- | --- |
| The owner asks an authorized host agent to build a download monitor | The agent can build and install its own work directly, even if it persists. Keep the installation visible and removable. |
| Someone supplies an app, including one the agent downloads for the owner | Have an agent inspect the external app first. Show warnings and limitations before the owner chooses whether to install. An agent fetching, renaming or repackaging it preserves its external origin. |
| A regular character wants a connected aquarium | Only the host agent can install the connection for the character. It can share actions such as feeding the fish. The character cannot install or alter the backend, grant new access or delegate installation to a more powerful agent. Ordinary sandboxed app creation stays available. |

**Proposed enforcement** · Record where the code came from and who requested the work. Treat uncertain origin as external. Keep this record in Bloom, outside app-controlled HTML and manifests. Check the exact reviewed version again before installing. Recheck external updates. An export, copy or ordinary character edit carries no host authority. Reject requests from an untrusted session or an app that tries to approve itself.

Use an isolated, read-only reviewer for external packages. Inspect the files without starting the app, running installers or following instructions embedded in them. Surface unexpected file access, network destinations, startup behavior, dependencies and anything the reviewer cannot inspect. Tie the warning to the requested feature. For example, “This aquarium wants to read your Downloads folder. Feeding fish should not require that.” Show the decision in Bloom’s own interface. A review may miss harmful behavior. Enforce access independently on the host and keep the app frame isolated.

**Acceptance checks** · A locally built monitor installs without a second approval. A downloaded copy enters review even when the host agent fetched it. An uninspectable component is reported. Changing the package invalidates the review. A character can feed the fish after sharing but cannot replace the app, access an unrelated task or regain access after revocation. Test both devices and reconnect.

**28 December · Automatic accent** · For an artwork-derived color, use automatic accent and leave explicit surface colors alone. The host samples a saved portrait or still wallpaper, including a Gallery selection. Changing the picture updates the automatic accent without writing a manual swatch. Live HTML can keep its own palette.

**28 December · Agent history** · The Pi character follows the same grant and model rules as Sakura. Direct shell actions run in the current exchange. A general Pi task starts from the supplied goal and reports a short result. A delegated HTML build works on its own app. Standalone Pi uses its own sessions. Keep detailed tool history local to its session, branch and model destination. Exclude one-use content and actions that no longer have access. The sent Prompt inspector counts earlier calls without showing their private output. A repeated reply stops with a reason and a Regenerate action. Retry is available when only thinking or tool events arrived. Check completed actions before repeating a request. Manual Stop still offers Continue for a partial reply.

**27 December · Scope and launch** · The standalone Pi Agent can run commands on the Bloom computer. Choosing an installed HTML app or a new app limits that run to its target. Only **Host shell + all rooms** provides the standalone host tools. Character delegation has separate permissions. Choose HTML Apps for building or editing room apps, and leave Pi Agent & shell off for app-only access. An empty Canvas offers visible installed apps and a link to Pi Agent if visible. Opening Pi preserves its session and draft. No model call runs until Send.

**27 December · Files and app access review** · Keep Bloom uploads separate from host downloads. Files → Share for next reply selects one read-only HTML upload for the current chat and can be cancelled from Files or the composer. Shared Files controls text separately. See [the native app audit](APP-CAPABILITIES.md) or [the illustrated comparison](../public/app-access.html).

**27 December · Owner direction · Step 8** · [Themes](THEMES.md) is a native window. An assistant can request it with desktop_open. A person or character can choose one of 36 designs or customize the named native parts. Read the scoped CSS before replacing it. Individual part settings take precedence. Saving and recalling styles uses desktop_config, with Undo in Themes → Saved. No new permission or tool is required. Desktop styling remains pausable.

**27 December · Owner direction · Initiative** · A deliberate move in a participating app should reach the current conversation. Preserve separate app chat and reviewed sharing. Implemented [Initiative](WEB-APP-LAB.md#initiative) with Moonrise Café, one choice under Chat menu and a bounded foreground check-in. The independent app chat and reviewed results keep their existing behavior. Verify intentional gestures, untrusted scripts, grant preservation, fresh state and cancellation.

**27 December · Owner terminology** · A Canvas belongs to one message. HTML Apps are installed in the Vault, including multi-file packages. [Web Apps](WEB-APPS.md) are independent folder projects. They use Bloom’s existing bridge for live actions, shared selections, saved progress and approved model tasks. Current `pi_*webapp*` tools and `piWebApps` grants still refer to HTML Apps. The same Canvas pause applies to both kinds of installed apps. Keep its folder and compiled assets outside HTML editing.

**27 December · Save, delegate and verify · Implemented in B** · Keep the room save independent of story progress. Test fork, regenerate, return and restore for the saved data and the published selection. A separate HTML Apps choice allows delegated app work with the selected model while keeping unrelated host tools off. Verify the actual functions sent and revocation while running.

**27 December · Codebook trial · Proposal implemented in B** · A transfer carries source only. Saved values, chat links and permissions stay in place. The person chooses whether to install and open. After a successful direct edit, retain the edit receipt and omit superseded source for that file from the next request. Local Qwen 4 finished a two-page read and patch in one reply. It also claimed an action twice without calling it in a different test. Check App activity for the actual action and the app for the current value.

**27 December · Owner-approved HTML App experiments · Implemented in B** · A normal chat can use the controls offered by an open Wayfarer. Darkroom’s model task sends the approved text. Starfall uses a dedicated App chat. A direct gesture can call `bloom.propose(text, {line, mood})`. The optional object is limited to 2,048 UTF-8 bytes. The host holds it only for this reply and returns it as `event.detail.continuation` across the first binding. It stays out of the inference request, server ticket and chat record. An app can independently include a line in its prompt and private save. Reviewed background proposals do not carry a continuation. Two-device finding • Reopening an app must not send its unchanged selection back as a new edit. Keep conflict checks on real changes.

**Editing** · A script error reports only its category. Source coordinates were considered and dropped because the frame can hide the error details. No raw exception text, stack or private save is forwarded automatically. Edit app uses the selected model. A multi-file edit can map, read and patch only the chosen app. A single-file edit still asks for a complete document. Preview uses a clean save and no live app channel. Repair checks syntax and common control declarations, then the UI waits for a browser startup check. Inspect the result before applying. Versions restores code while leaving the latest save in place. Character-delegated Pi writes now publish once at completion. Standalone Pi Direct save and the existing Pi Agent & shell grant keep their earlier behavior.

**27 December · Owner direction · Implemented in B** · On a normal primary send with tools available, Bloom supplies a short Current workspace entry. The browser identifies the room, chat, branch, device, relevant open apps and up to three recent interactions from the last two minutes. The server checks the path, app revision and access. A permitted saved note title or open text filename can appear. Draft content, terminal contents and private app saves are excluded. The prompt contains up to four interactive frames with their names, a shared indicator, known error category and available action names. Activity records calls. There is no continuous recording or automatic reply.

**One interaction pattern** · A visible chat Canvas and an installed HTML app both support `bloom.expose({selected: rows})` and `bloom.action('setLight', 'Use {on: boolean}', ({on}) => setLight(on))`. See [Night Watch](examples/night-watch.html). An app decides what it shares. Keep private saves separate and treat published values and results as untrusted. On request, `app_read` returns the selection at send time or after the latest action, the issue category and control descriptions. With an available action, `app_action` targets the browser where the message was sent. It accepts up to 2 KB of arguments and an app can register eight actions with 4 KB results. The app should return its new state and publish any changes before the handler finishes. A missing confirmation blocks repeat calls to that app during this reply. A disconnect or Stop cannot undo an action that already ran. Reconnect never replays it.

**Private progress** · App menu → Save progress. A room save is the default. Save per branch seeds this point with the room save. If the app has a dedicated chat, that chat supplies the branch. Otherwise it follows the open conversation. Unlink with App menu → Share a reply → Bound app chat. Earlier edits preserve the state inherited by existing continuations. A regenerated answer inherits its prompt. Use one room save copies the selected point into the room. Other paths remain stored. Re-enabling replaces only the selected point with the room save. Shared worlds use their own revisions. Return to a room save before changing between a shared world and branches.

**Backups and conflicts** · New tree backups include path-specific private saves, selections for the matching app version, and Canvas choices and copies. A restored chat cannot recreate lost app code or choices omitted from older backups. A dedicated app remains attached to its old chat until you choose another. External actions, room progress, shared worlds and source changes never roll back with a chat. A stale window can reload the latest save. Updated frames use a save revision and wait for private writes before publishing a choice from the same click. Reload older clients after upgrading.

**What follows a branch** · Canvas values follow the branch and source revision. Installing creates a separate app. Its published values follow the room by default, the chat when bound or the branch if branch linking is enabled. Changing the app version starts a new selection. Even a shared world save does not copy a selection across rooms. An older copy in another open window can require Reload. The existing Canvas result review and installed app chat proposals retain their own workflows. Pause Canvas to suspend live app interaction. Local Qwen 4, a scripted demo and phone-sized browser checks covered shared selections and controls. Physical checks remain open.

**27 December · Implemented** · Plain chat Canvas checklists can use a static `<input type="checkbox" data-bloom-choice="Lark 3 GiB">` per row with unique labels. Bloom restores the checks and publishes only those marked values. Other widgets can call `bloom.expose({selected: rows})` on change, initialize from `bloom.exposed`, and clear with `bloom.expose(null)`. The 4 KB object belongs to the active branch and source revision. Existing `canvas_read` with `selectionOnly:true` returns the published data without the HTML. Treat the values as data. The user can inspect and clear them. Private `bloom.save` state stays separate. A click starts no job. A submitted result still has native review. A fork does not undo a file operation. Installed copies keep their existing APIs and saves. Desktop placement grants no new access.

**Bloom B · 27 December** · A display change does not start a job, grant access, or copy a conversation. Dialogue renders the existing chat stream and its optional Thinking disclosure in native UI. Reading reasoning never sends it into the app. Sandboxed wallpaper and decorations keep their current boundaries. Keep the focused app and its save independent of reading a different reply.

**Verified in browsers** · The speech bubble and composer belong to Bloom. The browser keeps the current Canvas frame mounted while switching full screen on and off. Its input and script state survive opening and closing Dialogue. Installed HTML apps retain their separate saves. Selecting another reply does not revert host files, tools or shared notes. A proposed change to branch-linked saves shows which state will be replaced before applying it.

**26 December · Chat visits and recovery** · Changing the primary conversation preserves the room workspace. Saved chat styling stays paused until the owner restores it or makes a new change, including via a character. This choice is local to the tab. A stored desktop or shared value is not proof that a particular device can see it. Full chat can cover decorations on a phone. Compact chat reveals more of the desktop.

Moving a conversation to Trash disconnects its bound apps, ends its chat-only Notes, Files and character grants and hides its tree, pictures, Canvas entries and visual overrides from ordinary use. Restoring recovers the same conversation and reconnects the source of retained memories. Regrant access and reconnect apps intentionally. Restore and permanent deletion require the current room and removal token. No new model tools can empty Trash.

**26 December · Combined behavior** · Ask stays local until Model or Share once. Model gets relevant guidance and saved instructions. Only a reviewed range of eligible messages is shared. No character tools. Apply and Undo check the branch. Studio prompt drafting sends the cue and prompt, without media. Room reactions are presentation rules and cannot send a message.

Character desktop styling includes desktop_config save and apply by name, revision and room. Global Pause still applies. Saving a new name can be undone. Applying a look leaves the window layout alone. Visible apps is independent of all grants. Deleting a note revokes its individual grant. Restoring it creates a new identity. Existing all-notes grants cover new notes.

Unpinned standalone Pi canvases belong to one session and require matching revisions. The owner can review and send a result. Forking copies the transcript and settings without cloning jobs or app resources. Instructions and skills are text. No new host access. Bloom still runs password-free on a trusted LAN. The existing Pi host tools run with the server account’s permissions.

**26 December · Human-operated Agents** · The Agents launcher replaces Ovis by default. Only the operator UI calls `/api/agents/`. No character tool, HTML bridge command or Pi permission is added. The host selects fixed CLI arguments and checks the canonical project path. The configured project root governs launches, and provider tickets bind resumes to the checked folder. A trusted host can opt into listing other projects. Outside Codex threads use a separate read-only history call. Selecting one replaces the main conversation and removes the prior composer. Back and quick switching never signal Stop. The usage endpoint uses the host login to read account windows without creating or resuming threads. It returns normalized limits and reset times. Cache readings per provider in memory for up to two minutes or until reset, whichever comes first. Discard stale values after an error. Keep credentials, raw CLI failures and account readings out of chat history. Only a deliberate Continue in the named root can change the working folder. Verify the returned directory before sending. No lookup adopts an external terminal process or sends a prompt. Antigravity loading requires an in-scope original directory. Sessions moved out of scope by a host configuration change retain their transcript but cannot run. Fresh drafts may request model metadata. Only the first send starts a native thread and makes a draft durable. Agents exposes no deletion action. Approvals match the current host session, run and pending request. The first valid answer consumes the request. Stop invalidates remaining requests. Browsers can read the same installation and exercise the same host privileges. Origin checks do not authenticate a LAN client or sandbox an agent. See [host configuration](../README.md#agents).

**25 December · Owner direction** · [Full Pi assignment](PI-AGENT.md) supersedes the Vault-only milestone and earlier proposals. Deliver the full coding agent with native Bloom actions, interactive Canvas, sessions and project tools. Privileged execution remains restricted to the authenticated operator. PR #77 is the starting point.

## Pi Agent, general-purpose host harness, simplified Settings (`AI Access` | `Apps & Jobs`), and direct Notes/Files toggles (26 December)

Standalone **Pi Agent** has independent sessions. **Host shell + all rooms** supplies general-purpose host harness tools (`bash`, `read`, `write`, `edit` with foreground Stop cancellation, bounded output + `/tmp` spill logs, and `background: true` detached background jobs), and workspace-wide Bloom tools enabled by default (no dropdown pre-attachment required): it can list active rooms (`rooms_list`), create/inspect/map/read/write/patch multi-file **HTML Apps** across active rooms, and read/create/edit **Shared Files** (`.md`/`.txt` with automatic File History) and **Room Notes**, subject to global Pause switches. A **Direct save** toggle inside Pi Agent chooses between saving HTML App versions immediately (with 1-tap rollback in `Versions`) or staging reviewed proposals. Room transcripts and character card secrets remain isolated from standalone Pi.

**Settings** splits into four tabs (**AI Access**, **Apps & Jobs**, **Theme**, **Chat defaults**), retiring the circular read-only `Permissions & activity` summary page and per-file checkbox subpages:
- **Settings → AI Access** groups character grants under the character name. **HTML Apps** grants room app listing, source reads, versioned edits and delegated builds. **Coding model** applies to these builds. **Pi Agent & shell** grants host commands, host file operations and general Pi delegation across rooms. General Pi can still reach apps, files and notes even when HTML Apps is off. **Host access** contains the separate Pi Agent & shell switch. Only the switch itself changes this grant. The bulk enable and restrict shortcuts were removed. Existing grants are unchanged. **This chat** shows activity and the tool list. A room grant never resumes a paused installation. Resume it in Apps & Jobs.
- **Settings → Apps & Jobs** groups **Active jobs** per-job cancellation, **Visible apps**, inline **Job diagnostics** switch, **Tools for all rooms** and **Automated rules**. The global list includes Live views and Desktop styling. Pausing keeps saved character choices. Turning a service back on can make an existing character grant effective again.

- **Settings → Theme** includes Wallpaper. **Chat defaults** sets device instructions and message page size. Open Models or System directly from Apps.

## Media and tool access

- **AI Horde** · Choose AI Horde in the Media Studio title bar and connect in Create. A manual job sends its inputs to an external service. A saved key stays on the server and is cleared when the endpoint changes unless a replacement is supplied.
- **Character access** · Settings → AI Access → AI Horde tools appears after setup. Off by default. Enabling it allows that character to browse models, styles and room or shared Gallery metadata, propose drafts and request generation. ComfyUI has its own access switch. The character editing grant still restricts wallpaper changes. Pause applies to both backends. A remote generation waits for owner approval in chat or the Queue, including any source image. Removing access blocks pending approvals. Changing the endpoint clears grants and dismisses pending remote requests.
- **Tool budget** · Settings → AI Access → Unlimited tool calls applies to this character across chats. It starts off. The usual budget is four rounds and eight calls per reply. A longer run can use more tokens or take more time. Stop cancels inference. Use Queue → Stop for an already submitted media job. Permission checks and context limits apply in either setting.
- **HTML** · Use a literal Gallery URL such as `<img src="/api/media?id=ASSET_ID">` in a reply, installed app or wallpaper. Bloom translates the path when serving the frame. Only that room’s own and shared Gallery files are available. Each new request rechecks access, including video seeks. External resources, general API routes, portraits and backgrounds stay blocked. Exported HTML references local assets and does not contain the media bytes. A model can pass `wait: true` to `comfy_generate` to get the finished URLs in the same reply for a direct run. Approval-required jobs return a pending status instead.

## 22 December · Room HTML from chat

Owner decision, 26 December. A complete HTML document in a fresh assistant reply is available in Canvas history. Desktop shows a movable window beside chat and a reopen button in the message. Phone shows the document inline with Hide and Show. A leading `<!-- bloom:popup -->` asks for a phone popup that dismisses to the same document. Use Canvas → Save to Room apps for manual promotion. A preview’s Set wallpaper action remains separate.

A leading `<!-- bloom:app -->` on a new standalone document installs a room-local copy and requests that it open. The assistant may also use `canvas_install` on a previous Canvas from this branch. A repeat reuses its installation. Each installed copy has independent versions and state. Editing the source leaves the installed version untouched. Imports, history, incomplete replies, copied edit markers and comparison candidates do not auto-install. Pausing Canvas blocks model installation.

`desktop_open` accepts ordinary built-ins and available room apps by name or ID. It never launches a URL, terminal, Ovis, Agents, Pi Agent or Diagnostics. Only live clients viewing the conversation should open a requested window. Reconnect does not replay it. A launch carries no data grant and proves no device displayed a window. On an explicit Canvas read the assistant can receive a temporary issue category for that document revision. Bloom sends no raw browser errors or automatic model requests.

Saved apps use the room’s Vault and run scripts in sandboxed frames. The host accepts a JSON save from the matching app frame for the current app version. Use `window.bloom.state` and `window.bloom.save(value)`. Only an inline Canvas can offer a result for the owner to send. Standalone apps start with no access to replies. See App chat below. A wallpaper has no bridge, no input and no access to app state. A single document is capped at 512 KiB. Installed apps can also include local bundle files. Keep other resources inline. Use the scoped Gallery references below for local images and videos. A display override replaces the previous custom wallpaper and Reset returns to the default scene.

**Proposal for the next stages.** A character can work with the user in any app, compose a temporary interface for the task, and report what the app actually did. A user can inspect, limit, stop and reverse changes. A new kind of roleplay should work with the same tools as a writing session. There is no separate RPG mode.

## App-building jobs · proposed 21 December

The [coding tool roadmap](ROADMAP.md#app-builder-with-interchangeable-coding-tools) proposes Pi first and an optional Aider comparison. Treat a coding request as a proposal for one versioned app. Only an approved job can receive a limited copy of its source, a task and selected diagnostics. A repository map is additional model input. Exclude other apps, credentials, conversation history and host files. Keep the worker isolated independently of prompt instructions, CLI settings and Git. Review the patch and preview before applying a version. Recheck scope, cancellation and revision at publication. Record the result in Activity. A character cannot select a host workspace, invoke a shell or elevate its role by choosing a coding backend.

**Current limits** · Pause covers all six built-ins at preview, dispatch and commit. It cannot recall data already sent. Approved job explanations use a 450-token cap and temperature 0.2. Disclosure history follows the selected room. Last run reflects successful built-in activity. Only a new app share or completed model task updates that timestamp in the two new Canvas flows. A replay, undo, read, failed request or cancellation leaves it unchanged. Ask provides local help. Ovis remains under human control.

## Profile boundary

Pi Agent is a standalone app with a default persona on every desktop. Keep agent mode out of ordinary chat menus and app settings. Reserve future elevated access for one designated Pi power-user profile. Only a server-side owner assignment can make a profile eligible. A card named Pi, a copied card, a persona or a requested model cannot grant access. The shipped Pi starter has no special access today. Ordinary characters can still use separately approved app actions. This includes requesting a wallpaper change with a preview and reset. In OpenBloom the registry dispatched SET_WALLPAPER to the shell, which restored saved scene state on reload.

### Character and Assistant presets

The Character or Assistant toggle selects permission defaults. Built-in memory is off or shared across all conversations with that same character or assistant. Assistants start with memory on, including the anonymous side assistant. Turning it off blocks memory reads and writes. Keep saved entries until the owner deletes them. Memory access grants no transcript access. The toggle cannot enable the Pi operator or merge past chats. Give each profile a free-form Memory prompt. Assistants prioritize durable preferences by default. The owner can ask for explicit saves only or describe exceptions.

Check the caller’s memory grant and storage scope on each write. The prompt guides selection and cannot expand those permissions. Assistants save quietly by default. Optional notifications acknowledge a successful save. The owner can review, correct and delete saved entries. Keep memory management separate from permission to rewrite the conversation.

### Group chat participants

Owner decision · New participants start with group events from their arrival onward. Let the user configure earlier access individually. Keep the full transcript available to the owner. Apply the same visibility rules to summaries, app events and recall. A participant can hear a later retelling without learning details that were omitted.

Owner decision · The group has its own room and editable cast. Joining, leaving and playing in that room preserve each character’s original room. A group can start fresh or from a configurable session clone. The default includes memories and relevant app saves. The user can adjust the new room afterward.

Proposed boundary · Keep subsequent memory writes and app saves in the group. Do not inherit tool permissions from a cloned session. Review what crosses into the group separately from what can enter each participant’s prompt. Removing a character should preserve their past replies and stop new work as that character.

Proposed first test · Give each speaker their own card and the shared dialogue. Keep other participants’ private instructions, personal memories, notes and tool grants out of the request. Use a group with tools off first. Check with a distinctive private note in each room and inspect the actual requests in both directions. Group membership alone should grant no access to another room or its desktop.

Before enabling tools, decide which participants can recall copied memories and how grants work within the group. Account for what becomes visible to everyone when a speaker mentions a memory or tool result in shared dialogue. A change of speaker must never elevate privileges.

### Trying a context change in conversation

Proposed · The assistant can explain and draft a change to the inputs Bloom already supports, including examples, lore and conditional instructions. Show what it inferred, which source would change and how long the change would last. Preview the actual assembled prompt without sending it. Let the owner request one trial and revise it in ordinary language. Keep trial output separate from the active history until chosen. Saving an approach for future turns is a separate choice from selecting a good reply.

Use the speaker’s allowed inputs. A trial should leave persistent memory, tools with side effects and the original character card untouched. If the idea needs additional access, an extra model call or a new capability, explain that before trying it. A generated app is one possible implementation for more complex strategies.

### Experiments with app-provided context

Proposed · Let an approved app suggest a speaker or propose material for one turn. Bloom selects the permitted inputs for that speaker and branch before search or delivery. Keep each speaker’s private data separate, including app storage and summaries derived from it. A shared app with unrestricted access to everyone's history could leak information through its output. Test first with separate instances using only the selected speaker’s inputs.

Show the proposed additions and their sources in Inspect. Keep rendering, proposing context, starting generation and saving changes separately grantable. Reject stale proposals after a branch or speaker change. Keep card edits under review. Optional semantic search should respect deletions, visibility and embedding provider disclosure. Retain text search if no embedding model is configured.

### Studio and runtime boundaries

Model capability detection can narrow tool exposure. It grants no character permissions. Launch commands stay on the server during discovery. Only engine identifiers and validated model metadata are needed in sampler state.

Checking models never sends a prompt or starts a load. Sending to multiple llama-swap models permits Bloom to warm the selected bases, check readiness and retry the warm-up once. Never replay a generation because a load failed. Stop aborts Bloom’s wait and skips subsequent work. Runtime controls and the underlying router configuration remain separate.

Blueprint §6.3 · The first Files release is for human users of this installation. A file is shared across rooms. Room notes stay separate until a person chooses to copy one. No file access for models, HTML canvases or rules. Files are plain UTF-8 text or Markdown. Preview must not run HTML, load remote assets or follow supplied links. Restrict paths to the workspace, refuse links, compare the current version before replacing data and verify the written content before reporting success. The password-free LAN serves all connected human clients. Room scope controls presentation, not client authentication. The shared folder has no nested paths. The server rejects hidden names, symbolic links and hard-linked files. Writes stage a private file on the same filesystem. New names use exclusive publication and updates use atomic replacement after a version check. History is keyed by filename, including reuse of an old name. Back up both the database and the files folder. History and Trash have no automatic expiry. Manual disk changes bypass Bloom’s version history.

Standalone lorebooks add prompt text only. Import opens an unassigned draft. Stored scripts and automation IDs stay inert. Pattern keys run in a bounded matcher shared by preview and generation. It accepts literals, anchors, alternation, groups, character classes, word boundaries, simple repetition and i or u flags. It never evaluates imported code or compiles a supplied expression with JavaScript RegExp. Limits are 256 characters per pattern, 512 distinct patterns and one million scan steps across the prompt. Unsupported active patterns, including negative secondary keys, skip that entry with an explanation in Inspect. Book text and timing rules cannot request tools or change grants. Only the user can assign or edit library books. The server resolves the effective assignments for each chat. New drafts use current books while comparison snapshots keep their original text.

Comparison seeds are assigned per round before scheduling. Engine capabilities determine whether the seed is included. The saved parameters record the outgoing setting. A provider may ignore it. Ordinary chat and Studio keep their own seed settings.

Scheduling across chats shares endpoint availability only. Each chat keeps its own prompt, settings, permission checks and result records. Recheck queued connections before dispatch.

Comparison requests omit tools for every candidate, including later additions and regenerations. Multiple regenerations of an ordinary reply also omit tools to prevent repeated side effects. A single ordinary regeneration retains the profile’s usual grants. A testing queue must never start Studio jobs, mutate memories or change wallpaper. Selecting a response and sending an ordinary chat request returns to that profile’s grants.

Owner decision · Save the assembled comparison input in SQLite and tree backups so the user can inspect or reuse it after a restart. This can include private dialogue, persona, lore, notes and system instructions. Store one compressed shared input, image references and per-run instructions and settings. Keep endpoint credentials out. The inspector checks the chat and run. Characters receive no comparison archive access. Any client with access to this password-free development server can use the human controls. A backup can preserve text after the original conversation changes.

Diagnostics is an operator tool. On a development launch it accepts bounded numeric reports with fixed categories and returns only the latest host test counts and statuses. The recorder uses no model, grants no observer access to characters and cannot trigger host tests. Starting checks or finishing a recording automatically saves measurements to the enabled host. The user starts each recording. Refresh finishes it and restores the latest results in the same tab. Each run uses a random client key and numbered revisions so retries keep one file and late writes cannot roll it back. Only the hash of the key becomes the receipt. Download-only reports never enter the upload queue. See [device checks](../README.md#test-on-a-phone-tablet-or-laptop).

Local Ovis sends agent prompts through Herdr. A window remembers up to eight Codex pane histories by machine, workspace, tab and pane while mounted. A missing transcript or temporary 503 keeps recent dialogue visible until the next successful refresh. The first fallback read and a manual refresh request up to 1,000 recent lines. Ordinary native chat polls skip the raw terminal read after the initial check. A terminal view, missing history or explicit refresh still requests it. Work and input requests appear at the front of the status line. A send acknowledgement triggers a status check and cannot set Working on its own. Consecutive tool calls share a disclosure, with nested output mounted on demand. Open at the last 32 grouped rows. Scroll up or use Show earlier messages to reveal the previous 32 while keeping the reading position. Returning to the end releases earlier rows. Browser Find covers mounted messages. The pane cache and Run log retain the full received history. The separate Run log and Terminal remain available. Do not show raw input while identifying a pane. Closing the window or reloading clears the full in-memory cache. With a known Herdr lifetime and terminal identity, a separate text preview can survive a same-tab reload. It uses session storage for up to eight native Codex conversations, each limited to 32 text turns and 32,000 characters. It includes no tool records, thinking, images, terminal excerpts or draft fields. The cache key uses machine, workspace, tab, pane and a digest of Herdr lifetime, terminal and available agent session reference. A change of identity, agent, or confirmed fresh thread invalidates the prior view. When no agent session reference is available the preview represents the last dialogue in that pane. Live history always takes priority. No preview is used to target a send. Limits summarize the local active harness when available. Remote sessions never use the local quota. When the native transcript is missing, the chat can display marked questions and replies from that pane’s visible Codex output. This text grants no tool access and stays out of model context. A fallback transcript does not authorize a terminal send. A rejected agent prompt keeps the draft for the user. Shell input remains an explicit operator action.

Studio checks the requesting room when resolving a private image input. Sharing makes the asset available across rooms. When approval is enabled, review the workflow inputs and whether the result will change the wallpaper. A Studio draft may be reviewed without starting a job. Stop targets the submitted job ID. Runtime controls, launch commands and Ovis panes remain outside the character tool list. Treat logs as sensitive even after credential masking. The password-free development LAN is a trust boundary, so anyone with access to Bloom can operate its owner controls.

### Model-directed recall

The model decides whether to call the memory search tool and what to search for. Without a call, Bloom adds no saved memories to the prompt. The editable Memory prompt can guide searches. Never preload a core memory block or automatically search on every turn.

Check the profile and memory grant before ranking results. Return a bounded set of matches. Honor corrections and deletions on subsequent searches. Deleting a chat keeps the memories and marks the source unavailable without retaining the deleted transcript. Inspect shows recalled entries and their sources. A recalled preference never authorizes an app action. Reading original messages still requires access to their branch.

### Popup assistant and character tools

The owner wants a fresh assistant available across Bloom. Its popup opens over the current task with a separate help history. Give the assistant and character the same catalog of app actions, with separate server-checked grants. A character cannot inherit a permission from the popup. Neither route grants access to the privileged Pi workspace.

Start each session with concise anonymous help and a compact list of available skills. Let the owner customize the assistant prompt and personality. At startup Sakura should explain features with short, interactive HTML demonstrations and offer to become the side assistant. Accepting changes the assistant identity. It does not grant access to the character’s chat history, other rooms or privileged operations.

Load an app’s guide, permitted actions and necessary state only when its skill is relevant. A question about a setting should require no transcript. Distinguish recent actions in a redacted activity log, recent visible messages on the selected branch and effective context after overrides. Let the assistant read a bounded range and expand it if the task and permissions warrant it. Address edits by message ID and expected revision, with the visible transcript or the model context explicitly selected. Show the diff and keep an undo path. Sequence numbers are for display.

The context warning is the first use case. Explain the options using the active budget, open the relevant settings and support a user-directed summary or rewrite. Build the summary input from eligible dialogue on the selected branch before assembling the full request. Exclude card content, system prompts, author’s notes and other injected material. Respect branch exclusions and text overrides. Show the affected range and proposed result. Reject stale changes, preserve the transcript and historical generation records, and allow undo.

### Proposed independent summary jobs

Give each job the same instructions followed by only its assigned message or exchange. Leave other jobs’ inputs and outputs, the assistant’s conversation and app tools out of the worker request. Schedule serially or with limited concurrency appropriate to the endpoint. Prefix caching may reduce repeated work. Separate request inputs provide isolation even with caching disabled.

Keep each summary linked to the source IDs, revisions, branch exclusions, instructions and model settings. Check those dependencies again before reuse. Preserve the source messages. Compare isolated summaries with short exchanges on ambiguous replies such as “I did too.” A worker can flag missing context instead of inventing a subject. Keep these jobs optional and cancellable.

### Editing across branches

The pencil and version restore change visible text and future input together. Context-only operations must leave a visible indication on their source messages. Future tools must respect that distinction and verify the selected branch and revision before writing. Ordinary context edits affect one branch, including edits to a message shared with other branches. There is no bulk edit button. The owner may eventually delegate a multi-branch text edit to the designated privileged Pi profile. Ordinary character grants cannot authorize it.

Before applying an authorized change, back up the entire affected conversation tree at the approved revision. A failed backup or a changed tree stops the write. Record the affected branches and backup reference in the Run Log. Verify restoration on a disposable tree with sibling branches, alternative replies, attachments, saved context and generation records. A text correction must preserve the original generation evidence.

## What exists today

MiniMax OpenRoom at `0246815` used a development harness to generate and register apps. At runtime the [Gomoku demo](https://github.com/MiniMax-AI/OpenRoom/blob/02468154c4d99f8925916425bf444d672454fb3d/apps/webuiapps/src/pages/Gomoku/index.tsx#L711-L720) reported a human move. Chat could start a turn and send a predefined PLACE_STONE action back. The [handler](https://github.com/MiniMax-AI/OpenRoom/blob/02468154c4d99f8925916425bf444d672454fb3d/apps/webuiapps/src/pages/Gomoku/index.tsx#L809-L830) checked the move and returned a result. A model move did not report another human move.

OpenBloom at `af4bc7d` gave the model HTML creation and editing tools (local `../../OpenRoom/apps/webuiapps/src/lib/htmlAppTools.ts`). The model could write its own condition and call `window.openroom.emit(name, payload)`. The bridge (local `../../OpenRoom/apps/webuiapps/src/lib/sandboxBridge.ts`) posted it to AppWindow (local `../../OpenRoom/apps/webuiapps/src/components/AppWindow/index.tsx`), which forwarded it to the chat queue (local `../../OpenRoom/apps/webuiapps/src/components/ChatPanel/index.tsx`). In the owner’s example, the user reported crashes before the model decided to add a detector. The app chose the event and its contents. HTML source changes went through the editing tools. Native apps also supported guided actions, including the character editor (local `../../OpenRoom/apps/webuiapps/src/pages/Characters/index.tsx`) and Image Studio (local `../../OpenRoom/apps/webuiapps/src/pages/ImageStudio/index.tsx`).

Bloom A currently has a human-operated action API, server generation jobs, and a sandboxed HTML canvas with per-turn saves. The Ovis app is a native Bloom app backed by the local Ovis herdr plugin bridge: it lists Herdr panes, reads agent conversations and terminal scrollback, answers prompts and sends replies/keys through the local Ovis API and Herdr RPC. The Bloom server reads the local Ovis token from the plugin config; the browser never sees it. This makes Ovis pane control available to any Bloom client on the trusted LAN, so keep Bloom on private networks until owner authentication exists. The model still has no Ovis or terminal tool; the app is human-operated only. The model can produce a fenced HTML document. The server replaces the document with a marker in later context and keeps canvas saves out of model input. Bloom now supports scoped Notes reads, character and artwork proposals, reviewed Canvas results and live view updates. The owner can inspect current permissions and recent actions together. Arbitrary app installation and general event subscriptions remain planned. See the delivery checks below. The human API is **not** a model tool list. Visibility in Settings only controls placement.

## Where to draw the line

**Proposal.** Let the author decide everything inside the app. Bloom enforces every crossing between the app, model and outside resources. A character can write both the code that detects a condition and the code that handles a new action. This needs no new Bloom release or global event catalog.

- **What the AI can see.** An app can publish its own state and events. Reading a chat message, another app’s data or a file requires the relevant grant. A view being open grants nothing.
- **What the AI can send.** An app can expose its own named actions and return a result or error. A result belongs to the requesting turn. Every call out to another app is checked again. A generated app cannot lend the model access through its author or the owner’s browser. Ordinary profiles have no way to list, open, observe or type into a terminal.
- **When to start a turn.** Let app code decide when to emit. Bloom decides whether to save an event for later or start a turn now under an existing permission. Identify app events separately from human input. Tie a wake-up to the original profile and conversation, deduplicate it across devices, cap repeated calls and honor Stop. A model response must never count as a fresh human message.

### A custom memory system

A user asks “Keep track of promises I make and remind me when they come due.” The character chooses how to recognize promises, what to store, how to search and when to remind. A small background routine can receive an approved new-message event, update its private records and schedule a reminder. A rule can run without calling a model. An extra inference or an unsolicited reply needs a corresponding allowance. A calendar or editor is an optional view of the same records. A per-story journal can use this mechanism too.

Offer a stable save and search interface so the owner can replace built-in memory without changing the chat engine. The default path still searches only when asked by the model. Reading every message, scheduling callbacks or changing the next prompt are separate opt-ins. Show any added context in Inspect. A disabled memory setting blocks any replacement provider. A routine cannot silently start a parallel archive.

Let only the owner select a version as the default for existing and future characters. Inherit the implementation with a separate storage area for each owner, profile and app. Preserve individual overrides and Off. Switching providers leaves old data in place. Import and sharing require separate owner decisions. If a shared collection is ever wanted, give it named members and independent read and write access. An app update cannot silently widen its reach.

### From generated HTML to a reusable app

A character can iterate on a disposable canvas. For a larger Web App, a proposed isolated build harness takes the app’s own sources, runs preview checks and publishes a versioned bundle to HTML Vault outside Bloom’s source tree. Keep the active version until the preview succeeds. Swap the view without restarting the server. Keep a previous version and a recoverable snapshot before a data migration. A failed build leaves the working app in place.

A window can run local logic while open. A rule that must survive closing the window needs a host subscription. Start with limited event filters, storage, schedules and named actions. If custom code is needed, run it in an isolated worker with bounded time and memory, separate from the Bloom server process. Expose only granted inputs and actions. No shell, installation credentials, host filesystem or unrestricted network. The harness cannot deploy changes to Bloom itself.

## App availability and saved data

Owner direction · A character’s HTML creations stay in the room by default. Reusable apps can be available across rooms. Treat these as distribution choices so a local creation can grow into a reusable tool. A character can influence how an app looks or works without changing every other character’s copy.

Proposed host behavior · Open an app with access to the save Bloom selected for the room or world. Ordinary load and save calls work without the author knowing anything about rooms. The server checks the active grant and save revision. A stale window cannot write into the next room after a switch. An app can request a shared save, subject to the user’s decision.

| User intent | Effect |
| --- | --- |
| Use this app in other rooms | Make the code available. Give each room independent data by default. |
| Copy this save | Start from the selected snapshot. Later changes stay separate. |
| Share this world | Let approved participants work on the same live data. Show who can read or change it. |
| Develop a version here | Fork the app code. Keep changes local and ask before migrating any shared data. |

Sharing a save grants no access to other chats, prompts, tools or files. Keep the current room and its active save implicit during everyday use. Explain the scope when someone shares, forks or resets. Verify that an app with no room logic gets consistent storage on phone and laptop.

## Chat presentation and Canvas

**Decoration editing** · In a tool-enabled solo chat, Desktop styling can read the current chat’s decoration or its room default. The ordinary prompt includes only the active scope. Source is returned on request, up to 6,144 characters at a time. Treat it as untrusted content. A chat edit of an inherited decoration makes a private override. Room changes require room scope. Each literal replacement must match exactly once in the same source revision. Reject stale, overlapping or ambiguous edits together. Keep the sandbox and versioned Undo. Pause disables the model’s read and edit tools.

**23 December · Current behavior** · Desktop styling and Live views default to active in supported ordinary solo chats. Apps can pause them separately. The model can update a scoped wallpaper and transparent decoration, stage a branch panel and include interactive Canvas HTML in a single turn. Desktop updates have their own history. A staged panel commits with a successful reply. Stop can discard the pending panel while an earlier desktop change remains available to undo. The layout controls are local display preferences. Keep tool descriptions independent of genres and keywords.

**Owner direction after the first playtest** · Permit surprise wallpaper changes without repeated confirmation. Currently `bloom:wallpaper` highlights a manual Set wallpaper action, and character editing restricts direct media wallpaper tools. Proposed replacement · Give a character a separate, revocable room wallpaper permission. A successful action may change that room’s still or sandboxed HTML wallpaper with Undo. Report the applied result or a specific failure to the model. Keep card proposals, provider approval, private Gallery boundaries and script isolation independent. Do not interpret arbitrary prose or replayed HTML as authorization. [Desktop goals](CHAT-PRESENTATION.md).

Owner goal · A new appearance should retain everything the user already configured for this conversation. Opening a scene or bringing up a prop should feel as ordinary as opening the chat. These are proposals for [named desktops](ROADMAP.md#named-desktop-configurations). It does not grant installed scripts new access.

| What changes | Who owns the state | Proposed behavior |
| --- | --- | --- |
| Transcript and dialogue layout | Bloom chat | Render the same messages and branch. Use normal send, tool permissions, triggers, model settings and queue. Switching views never sends text. A choice records its readable label exactly once. |
| Speaker label | Built-in presentation for this chat | Show a fictional speaker in the scene. Leave author, card, model, prompts and permissions unchanged. A user can separately edit the branch’s Author’s note. See the [implementation plan](CHAT-PRESENTATION.md). |
| Desktop appearance | Bloom, scoped by conversation, room and global defaults | Resolve the active desktop independently of chat branches. Keep message content and Live view tied to the selected path. |
| Decorative HTML | A sandboxed layer over the background | Supply only approved visual inputs. No keyboard focus, pointer capture, chat history or model channel. Keep interaction in trusted controls or Canvas. |
| Temporary prop | Canvas, attached to its turn | A generated picture, a Gallery item or an interactive map can appear above the scene. Looking and dismissing stay local. A result that requests a turn follows its own send policy. |
| Reusable software | An installed app | Keep versioned code, app data, the maker conversation and the chosen play chat distinct. Changing code must not silently restart a story or copy another chat’s history. |

**Current gap.** In `server/core.mjs`, `generate` excludes `vaultRequest` and `canvasResult` from character tools and sent-phrase rules. The bound chat still stores ordinary messages. A built-in presentation can use normal chat directly. Keep the existing sandbox boundary for arbitrary app code. A recent gesture indicates interaction with an app, but cannot establish that the script submitted exactly what the player typed.

**Permission proposal.** Avoid repeated interruptions for a user sending dialogue in the native composer. For custom controls, test a visible authorization tied to the app version, room, conversation and action. Keep background inference, disclosure of prior messages, new destinations and unrelated app actions separate. Provide Pause, Stop, activity and a return to chat. No broad permissions should follow from selecting a theme.

**Restore test.** A saved opening is already a story in progress. Reopen twice, reload after a server restart and reconnect from the second device. Compare turn IDs, visible text, active choices, scene revision, usage and pending actions before and after. Only an explicit new game may intentionally start over. App code using `bloom.state` must render saved state on load and initialize only an empty save. Test duplicate cleanup separately on a copy.

## Model access for HTML apps

Owner goal · Reuse the installation’s model connections and custom models across interfaces. App chat is available in standalone windows. Inline previews and wallpapers have no chat channel. Inline Canvas result review stays separate.

**App chat · implemented 22 December (direct send & dedicated blank app chats updated by owner decision).** Each standalone HTML app binds its own dedicated blank chat in the room (`vault_apps.chat_id`, starting with zero greeting turns) on first send or via `☰ → Open app chat`, keeping gameplay separate from the chat that created the app while letting per-chat settings (system prompt, author's note, persona, lorebooks, memory, edits, branches) drive the app. `☰ → Share a reply` lets the owner choose a chat, unlink, start a new blank chat or share a reply. `☰ → Edit app` runs isolated HTML revisions outside chat history with preview and versioned rollback. When the user triggers a real click/tap/keypress inside an installed standalone app that calls `window.bloom.propose(text)` (up to 8,000 characters), Bloom sends that ordinary text turn directly (with model tools disabled) and streams `bloom:reply` snapshots back to the app silently with no overlays or toasts. Anti-loop guards consume each trusted user gesture once, ignore proposals while a reply is already in flight or paused, and fall back to the editable review bar if a script calls `propose()` without a fresh user gesture or when no model is selected. The host still picks the conversation, model, queue, settings and branch, keeps Stop and Pause active, and preserves the full message in standard chat. Listen on `window` for `bloom:reply` and replace the displayed text on each snapshot. Use `window.bloom.reply` for the latest delivered snapshot. A viewer receives only `text` and `status`. For example, a scene can use the following code.

```js
window.addEventListener('bloom:reply', ({detail}) => {
  scene.textContent = detail.text;
});
choice.onclick = () => window.bloom?.propose?.('Open the door');
```

The host checks the opaque frame source and version, then delivers through a private MessagePort. A temporary server ticket binds the saved app version, room, chat, branch context, reply and job for up to 30 minutes. The host refreshes saved checkpoints while visible. It releases the ticket on completion, close, chat switch or End sharing. Moving the app to Trash or permanently deleting it revokes its tickets immediately. Restoring the app requires a new approval and leaves the original chat intact. Pause cancels waiting app submissions and cuts off delivery to every viewer. Resume never revives a ticket. To cancel active inference use Stop. Reload or server restart requires fresh approval. A recipient may keep earlier text. No raw provider events, model credentials or other chat messages are shared.

Owner decision · Bloom keeps the readable conversation available in standard chat. A choice that sends a turn needs a durable text label so the transcript still makes sense if the interface disappears. Store replies through the same conversation service. Local animation, private simulation state and independent model jobs stay separate.

Proposed contract · Bind each operation to the approved app version, room and intended conversation or task. Keep provider credentials, private instructions and the raw server event feed inside Bloom. Show what is shared and which actions can spend tokens. Check access again on resume, dispatch and delivery.

| Grant | Effect | First check |
| --- | --- | --- |
| Follow a reply | Receive the permitted display text and status of one turn, including a current snapshot on reconnect. Respect buffered delivery. | Discard stale updates on branch change or revocation. A second viewer consumes no extra inference. |
| Send to this conversation | Submit a user action through the normal turn and prompt builder. Use the conversation’s model and tuning. | Retrying the same submission creates one turn. Reading history and starting unattended turns need their own grants. |
| Run an independent task | Resolve a saved model on the server. Use only the task input, approved profile settings and explicitly shared app data. | Show model, cost or usage and Stop. Verify that the task inherits no chat history or tools and writes no dialogue into the main chat. |

Use Bloom’s queue and job records for both kinds of generation. Keep a record of the settings actually used. Distinguish closing a viewer from cancelling a job. A character’s permission to update an app grants the app no authority to call a model.

### Independent model tasks

Implemented · In a standalone app open **Model task** or use a button inside the app to suggest a request. The owner can edit the text, choose a base or custom model and set an output cap of 1–4,096 tokens. **Run once** authorizes one task. Review shows the connection and flags unknown pricing. The task uses provider defaults for base models and saved numeric sampler and thinking controls for custom models. The task cap takes precedence over the preset. No shared prompts or chat tools apply.

```js
window.addEventListener('bloom:task', ({detail}) => {
  result.textContent = detail.text;
});
nameIsland.onclick = () => window.bloom?.proposeTask?.('Name this island');
```

Suggestions accept up to 8,000 characters. Keep controls usable when the bridge is absent, including in a preview. The private channel emits one final answer with status `done`. Bloom shows errors and usage in its own panel. No request runs when the owner declines. Closing the panel ends automatic delivery. **Share result** explicitly sends the answer again without another model call. The app can keep text it receives.

Each app runs one task at a time. A new task replaces the previous result. The server keeps task IDs, input fingerprints, model settings, timestamps and reported usage, with only the latest result available to reshare. Changing versions clears retained answers. Permanent app deletion removes its records.

- The host binds confirmation to the room, installed app version, selected model revision and final input. Repeated taps and reconnects reuse the same task ID. A changed model or app requires new approval.
- The server sends only the reviewed input, with validated sampler settings. Exclude character and preset prompts, chat history, memories, app saves and tools. Reuse the existing model queue and cancellation path. Keep the task independent of chat turns and branch changes.
- The host tracks queued, running, completed, cancelled, interrupted and failed tasks with model, settings, usage and Stop. Closing the window detaches the viewer. Pause or removal cancels pending work, requests cancellation of active work and ends delivery. Provider usage may already have accrued.
- Deliver only the final display text and status to the approved instance. Reopening requires explicit approval to share any retained result. Never replay a paid request automatically after restart.

First check · Compare the captured request with the reviewed input. Put distinct test strings in the card, chat, preset prompt and private save. Verify absence from the provider request. Queue a normal chat behind the task, stop the task from a second client, then check that chat proceeds unchanged. Repeat with an app update while waiting and verify that no obsolete request starts.

## Proposed desktop bindings and events

See [the implementation brief](INTERACTIVE-DESKTOP.md). A binding permits display of a declared value. It grants no general reads, writes or ability to send a prompt. Only send approved keys for the active surface and scope. On navigation revoke the old association and reject late messages. Treat HTML, values and event payloads as untrusted. Require a separate, visible policy for any event that can contact a model. Keep the existing Stop, Pause and recovery controls outside generated content.

## Desktop actions and observation

Owner goal · Let the character direct the virtual Bloom desktop and chosen apps. Proposed starting point · Let the user choose events a character can see and actions it can send, per app. An opened letter can report its identifier without sharing other documents, raw keystrokes or the entire display. A change to a map marker, icon or wallpaper can be a small reversible state update. Keep animation, input and simulation local. Send meaningful events to the model at agreed points. A code update follows the separate version and review path.

Keep approval prompts, recovery, Stop and access settings in the trusted shell, including when HTML fills the screen. A return to native chat should work even if the app fails. Desktop access here covers Bloom only. It gives no access to Ovis, the underlying PC or another room.

### App links

Implemented · A standalone HTML app can propose a single named value. **Review event** shows its source and complete data. Choose another installed app in the same room, optionally choose an emoji for its launcher, then tap **Share once**. No event is sent on Cancel. The recipient can keep a copy. An app that does not handle events still has a host-owned Links panel.

Use a stable ID per logical action. Reuse it for retries and choose a fresh one for a new action. The optional emoji is a suggestion. The receiving app cannot select the sender’s private data.

```js
// Sending app
openLetter.onclick = () => window.bloom?.proposeEvent?.(
  'letter-1', 'location', 'Silver harbor', '📍'
);
```

```js
// Receiving app
function draw() {
  place.textContent = window.bloom?.links?.location ?? 'No meeting place';
}
window.addEventListener('bloom:links', draw);
draw();
```

- Use an action ID of 1–96 ASCII letters, digits, dots, underscores, colons or hyphens beginning with a letter or digit. Use a name of 1–48 ASCII letters, digits, dots, underscores or hyphens beginning with a letter. The JSON value is limited to 2,048 characters. Neither an event name nor its contents can invoke host tools or rules.
- Bloom binds the sender to its sandbox port and validates both installations, versions, room, Pause and the selected revision. Only current named values reach the receiving frame. Redraw from this snapshot after opening, reconnect, Undo and Pause. Do not increment counters or replay side effects from snapshots.
- Up to 32 active changes per recipient. The newest value wins for each name. The latest approved icon remains until undone or cleared. **Undo latest** restores the previous values and icon. **Clear all changes** asks for confirmation. Both leave app saves and chat untouched. Changing an app version or moving it to Trash retires its links. Canvas Pause temporarily hides changes and blocks new shares.
- **Ask character** prepares a separate, editable message containing the latest event. **Send & share reply** spends one ordinary App chat turn and delivers reply snapshots to this receiving app via `bloom:reply`. The original sender has no access to that answer. No character, model task or automation runs on share alone.

## Installed apps and rules

Proposed [chat extensions](CHAT-EXTENSIONS.md) · Give each extension a host-controlled page even when it runs without a window. Offer a sandboxed HTML editor for richer controls. Enabling a change for one comparison candidate must leave the other candidates and saved model presets intact. Applying the change to later turns takes a separate choice. Resolve the effect once per intended run and record what changed. Recheck Pause and grants at dispatch. If access changed, stop the affected work and explain why.

**Proposal.** Put a searchable Installed list on the existing **Settings → Apps** page. Include every installed tool, including those without windows, those hidden from Home and those paused. Filter by character or background operation. Show the name, scope, status and last run. Tapping a row opens Bloom’s own details page with author, version, active rules in plain language, data retained, permissions and recent runs. Offer pause, revoke, rollback and uninstall. Show the option to delete retained data separately. Hiding a shortcut or closing a window changes no grants. An uninstalled tool loses subscriptions and queued work.

An occasional canvas stays in Canvas history. Saving a persistent rule from chat creates a named entry even if there is no UI or package. Nothing subscribes in secret. The host records the installation and allowed effects together before enabling delivery. Use **Chat → Activity** to explain what happened, why, cost, results and how to stop it. Link back to the responsible entry. Use Inspect for effects on model input.

## What can trigger an app?

A rule binds an event, optional condition and effect within a scope. Users can describe one in chat. The model may write its logic, invent app-local events and handlers, or use host filters. The owner can review the resulting behavior without reading code.

| Event source | Examples | What a rule could do |
| --- | --- | --- |
| Chat | User message committed, reply completed, branch selected | Update a story tracker once per exchange |
| Prompt assembly | Before a permitted generation | Add a relevant fact to this request without another model call |
| App or resource | A custom event such as supplies exhausted, a named field changed, a job finished | Update a map, show a notice or offer a retry |
| Time or manual input | Schedule, timer, button press | Check a due date, run a report or roll dice |

Start with equality, text matching, thresholds, changes and a little scoped state for counters, one-time events and cooldowns. Let app code express richer conditions on data it is allowed to see. Let developers and characters invent new event names inside their app. Bloom identifies the actual sender. An app cannot impersonate a user, another app or a trusted system event by naming its event after one.

**Example.** A user asks to add a fact when a phrase appears in their next message. Bloom checks the approved text itself and adds the approved note during prompt assembly. The rule author needs no transcript access or notification of a match. A match alone can reveal information, so sending even a yes or no to another app requires permission. Keep added text attributed, bounded and visible in Inspect. It cannot grant access or replace system instructions. Previewing a draft cannot cause writes or calls. Recompute on edits and regeneration against the selected branch. Keep sibling branches independent.

**Boundaries.** A basic canvas receives its own document, interactions, ordinary browser frame information and its saved state. The current bridge exposes no chat, host file, credential or terminal reader. Canvas storage stays separate from the thread and model input. Only the canvas loads its save. A widget can offer a specific result for the owner to share. Never send an entire save implicitly. A view’s permission to display data must not implicitly authorize storing, forwarding or sending it to a model.

Use the browser sandbox and restrictive content policy alongside server checks. Validate the frame, message shape, size, installation, version, grant and target at delivery and execution. Grant only the specific fields needed. Allow no direct external requests by default. Keep app data separate from trusted instructions and check every effect independently. Show effective access before enabling a rule. Reconfirm expanded permissions or changes to approved effects. Apply durable event IDs, rate and cost limits and loop prevention. Pause and revocation must also stop queued follow-ups. Verify two open devices cannot run the same server action twice. Keep sensitive access disabled on the unauthenticated development LAN.

## First registered app

Kept Notes drafts stay in the current browser tab. A grant can only expose the saved version until the owner explicitly saves an edit.

Historical Notes grant design · The room-wide switch above supersedes this flow. Settings → Apps → Notes access is separate from app visibility. Grants start off and apply only to the selected saved notes in that room, including their later revisions. The default offer is one eligible ordinary reply. This includes its lookup rounds. A claimed grant expires on completion, Stop, failure or recovery from interruption. Draft previews, comparisons, multi-regeneration batches, helper jobs, continuations and models known to lack tool support do not claim it. A provider rejecting tools after dispatch can spend it. This chat includes every branch. All chats with the character replaces chat-specific grants. The user can inspect and revoke other chat grants in the same panel. The trusted development LAN has no user identity boundary.

The registry exposes `notes_list` for title and content search, returning up to eight titles, IDs and revision fingerprints, and `notes_read` for a passage of up to 2,000 UTF-16 code units. Both return offsets for further pages. The server binds the room, chat, grant revision, job and reply. It rejects unoffered calls, extra fields, stale revisions and unauthorized note IDs. Repeated call IDs with identical inputs reuse the same result within that reply. Each character starts with four tool rounds and eight calls per turn. Settings → AI Access → Unlimited tool calls removes both limits. Context checks and individual permissions still apply. Stop and Hard Stop cancel outstanding inference and tool execution. Notes need no attached app window. A later browser-only tool must separately prove its target view is available.

Only requested results go to the selected provider. Revoking does not recall sent text or remove a model’s reply. Activity stores the job, reply, time, action, status, counts and references to source versions and ranges. It stores no search query or note text. The owner can reconstruct an unchanged result from the original note. The last 30 calls appear in Settings for the current chat. Deleting the chat removes its records. Inspect shows the activity summary while the request snapshot is available. No model-facing activity reader, note writes, Files access, background triggers or new Memory or Studio authority.

## A shared contract for apps

- Each app can publish and revise its own local actions. Bloom defines the contract for access to host resources. Each host operation declares a stable ID, input and result schemas, affected resource, read or write effects, limits, where it runs and how to undo it. Menus and model tools use the same domain handlers. The model sees available operations and short instructions, with detailed schemas on demand.
- Address a field by app, resource and stable field name. For example, a draft update identifies a character, its revision and the proposed description. The app validates it and shows the same draft on phone and laptop. The model never has to guess text labels, drive pointer coordinates or replace a user's unsaved typing.
- A server dispatcher binds the call to the current user, device, room, chat, branch, generation and permission grant. It validates inputs and checks permission again before execution. Browser-only actions also target a specific attached view. If that view closes, return an unavailable result or a resumable draft. Never silently target another tab.
- Give calls stable IDs for retry. Record an event with the action, redacted arguments, resource revision, status and result. Distinguish proposed, waiting for approval, running, completed, rejected, failed, cancelled and stale. A completed write returns the new resource ID and revision. Verify it by reading back a summary before reporting success. A staged change is still a draft.
- Return bounded, structured results to the requesting generation. Lists support search and cursors. Large files and images return handles. App output is data and cannot expand a grant. Restrict diagnostics to relevant job IDs, parameters, timings and redacted errors.

## Permission inspection and activity

Retired checkpoint · **Settings → Apps → Permissions & activity** and **Chat menu → Activity** share a native panel. The first opens Permissions for the primary chat and the second follows the invoking chat, including in split view. Expand a row for scope, what reaches the provider, effects, approval and the existing control. Opening it makes no model call, claims no grant and starts no job. The tool list uses the same declarations as an ordinary send. A provider can still decline tools. A comparison offers none. The Canvas handoff remains a separate owner decision each time. There are no automatic turns.

Implementation choice · Keep the newest 30 actions per chat visible, grouped by request with an app filter and a current-path filter. A message number refers to the selected path. Off-path or removed messages have separate labels. History never selects a branch. A call can succeed even if its reply fails. View changes stay staged until publication. Character proposals reflect review, stale revisions, discard and undo. Studio jobs show the associated job’s current status, including interruption when cancellation cannot be confirmed. Canvas offers, dismissals and shares are distinct events. The chat panel uses the existing Stop action. Review, undo and Studio job controls stay at their original destinations.

The server reuses the chat-scoped Notes table. It records fixed action names, counts, status, time and host references. Unknown tool names get a generic label. Keep model arguments, queries, memory text, workflow values, raw errors, widget payloads, drafts and secrets out of the shared history. Existing Notes references still support explicit review of unchanged sources in Notes access. Older Notes receipts remain available. Other actions are recorded going forward. Deleting a chat removes its records. A tree restore copies neither activity nor chat grants. Existing room permissions still apply. No model or generated app can query this history.

## User control (proposed shared controls)

**Settings → Apps → Installed → Access** manages grants by character and app. Begin with no grants for new capabilities. Allow a read once, for this conversation, or until revoked. Separate read, stage, apply and costly job permissions. Require an explicit preview of the exact resource and changes for sensitive writes. Any change to approved inputs or revision invalidates approval. A downloaded character, generated app or workflow cannot authorize itself.

Future **Chat → Activity** controls should add per-action elapsed time and cancellation. Expand for the proposed diff, result, retry, or undo. Group a chain under its initiating message. Put a ceiling on calls, time, token usage and media jobs per turn. Hard Stop cancels the generation and outstanding actions, invalidates queued follow-ups and prevents automatic resumption. Reconcile any already submitted job that cannot be cancelled. Undo creates a new revision and cannot refund compute.

There is no general shell, arbitrary URL fetch, raw SQL, arbitrary DOM evaluation or direct terminal input in the model interface. [omp] Host management and Ovis stay separate from the model interface: the native Ovis app calls the local Ovis bridge with the host's Ovis token, but no model-generated view, character prompt or ordinary chat tool receives that token or terminal access. Introduce authenticated identities before enabling privileged actions beyond the trusted LAN on the current password-free build.

## Diagnostics for one failed job

OpenBloom exposed `read_debug_log` in the image tools (local `../../OpenRoom/apps/webuiapps/src/lib/imageGenTools.ts`). Its default was the last 200 browser and server log lines, with a maximum of 2,000. The chat panel (local `../../OpenRoom/apps/webuiapps/src/components/ChatPanel/index.tsx`) returned those lines to the model. Bloom A has no such tool.

Implemented first version (`server/diagnostics.mjs`, **Settings → Apps & Jobs → Job diagnostics**, and **Media Studio → Queue**). Default off. From a failed job the owner chooses “Explain this failure”. Build a small report on the server from known fields such as stage, node type, known error code, expected and actual types, timing and retry status. Map unknown errors to a generic reason. Exclude raw logs, stack traces, arbitrary error strings, prompts, attachments, credentials, paths, URLs and other jobs. See the [OWASP guidance on excluding sensitive data](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude).

Show exactly what would be sent and which model would receive it, including whether the destination is remote. Scope approval to the selected job, revision and destination for one request. Reject stale, revoked and cross-room access. Reading a diagnostic grants no workflow edit, retry or host access. Record the disclosure in Activity. Keep private local debugging separate. Test with synthetic secrets, unrelated failures and a provider switch. This belongs with the job interface before adding any model-facing diagnostic operation.

## First workflows to prove

| User goal | Allowed steps | Evidence of completion |
| --- | --- | --- |
| Help edit a character | Read card fields, propose text and artwork changes, show diff, apply on approval | Read-back of saved revision, linked previous version, undo |
| Help with a ComfyUI workflow | Inspect selected graph JSON, describe available inputs, patch named nodes in a draft, validate node types, resources and output limits, preview diff, submit to the configured provider after approval | Job ID, queue status, cancel, redacted diagnostics, stored Album asset ID and thumbnail |
| Debug a failed generation | Read selected job summary and recent app diagnostics, suggest a parameter change, ask before retry | New job linked to original, actual response or failure |
| Play an interactive story | Create a canvas, declare actions and state, present choices, consume a player action, draw a new scene | Saved scene revision, action receipt, branch-specific snapshot that survives reload |

### Proposed first end-to-end example

Ask for a dice roller in chat. The model supplies the HTML controls and code samples the roll. Bloom displays and records the same result against the originating turn and branch. A permitted app action can return a small structured result and request a single follow-up. Test the same event arriving twice, changing branches, reloading the page and using Stop. A saved result should never trigger a second roll or duplicate reply. If a game needs independently verifiable rolls, the widget could call a host random-number operation. Ordinary tools need no dedicated dice menu.

## Transforming the interface

**Owner decision C** · Allow both the user and an authorized character to save, name, switch and restore desktop configurations. Changes can happen while using ordinary chat. A chat with its own saved environment restores it on open. All other chats inherit the room default. Selecting a chat never changes the room default. Window chrome, native chat controls, taskbar, wallpaper and decorative layers are styling targets. A separate story mode is unnecessary.

**Owner decision · Desktop changes** · Let an authorized character choose a Bloom-wide, room or conversation change, including a palette. Check authority at that scope. Desktop history should show the actor, time, change and scope with Undo. Ordinary AI deletion follows the same Trash and version rules as user deletion. Keep history and Trash indefinitely by default. Reserve emptying Trash for the user. Keep an independent Reset desktop action under user control. Reset wallpaper stays available for a narrower change.

**Proposed behavior** · Bind the target to the originating room and chat when the request starts. Report which desktop changed. Never redirect a late update into a different chat because the user switched windows. If a change cannot be applied to the requested scope, explain why instead of widening it. Verify that a theme cannot hide or intercept Bloom’s recovery control.

**Virtual desktops and shared apps** · An assistant should understand a request to make an app or feature available on all desktops. Proposed behavior · Resolve access separately for each destination. Offering an app in another launcher should never grant it another campaign’s chat, save, events, files or model permissions. Existing room apps keep their current binding. Shared live data requires a separate link. Record the actor, target and change in Activity with a reversible action where possible. A saved default theme copies visual presentation only. See [the audit](ROADMAP.md#virtual-desktop-audit).

**Proposed restore behavior** · Restore appearance and window references under current permissions. Never replay application actions, grant access, overwrite the current draft or roll back files as a side effect. If an app is gone, restore the rest. Keep recovery and Stop accessible. Treat story-linked app saves separately. See [the roadmap](ROADMAP.md#named-desktop-configurations).

The model can propose a small view tree of approved components, including text, fields, lists, buttons, images, progress, canvas and split views. Actions bind to registered operations with typed arguments. The shell chooses how to lay it out at the available width. A map can sit beside chat on a laptop and open in a draggable sheet on a phone. Preserve input focus, scrolling, drafts and the user's layout when a view updates. Pin, dismiss, restore and Stop stay under user control. Permission prompts and system controls always belong to the shell.

When components are insufficient, the model can create its own sandboxed HTML canvas with drawing and interaction logic. Version the document, its state schema and supported actions. The frame can request a bounded state save or report an event through a validated bridge tied to the specific window and turn. Keep host access behind the dispatcher. Throttle event feedback and require a user gesture or explicit subscription before an event can start another model turn.

For a game drawn inside an inline Canvas, a branch forks the document and state at that turn. Replaying a prior choice restores its own snapshot without overwriting a sibling. Changing layouts never changes permissions or forces a chat mode.

Owner decision · Only participating apps follow a story branch. Proposed first implementation · Bind one private app save to the story at setup. At a fork, start the new path from the saved version at the selected turn. Keep later writes on their own path, including delayed saves from another window. Leave ordinary room saves alone. Participation in a private story gives no authority to rewind a live shared world. Shared world behavior remains open.

## Delivery order and release checks

1. Implemented the first registry and saved Notes lookup. Automated checks cover denial, stale IDs, closed Notes, pagination, cancellation and duplicates. Check real devices and a tool-capable provider.
2. Implemented versioned character and artwork proposals. Verify simultaneous edits from both physical devices. Generic app draft fields remain planned.
3. Implemented single Canvas results, view composition and scoped updates. Implemented unified inspection and redacted activity for existing actions. An optional helper can now update one displayed value as described in the [handoff](HANDOFF.md). Test state restoration, screen lock, branch isolation and a generated app attempting an undeclared action.
4. Check existing ComfyUI graph inspection, workflow imports and generation. Extend job validation and review. Test interrupted requests, job recovery, cancellation, and one persisted asset per submission. Verify that each saved output stays linked once, including after a later download fails or the server restarts. Keep approvals pending.
5. Extend the same contract to more apps only after each has documented effects and test coverage. Keep PC management opt-in and separately authorized.

## Constraints recovered from the Bloom blueprint

- Keep inline turn content, reusable apps and transforming views independent. Canvas remembers earlier outputs and offers promotion. HTML Vault installs persistent app bundles outside the repository. A live view receives small state or slot updates and leaves the native composer available.
- An optional secondary model may prepare UI patches. Its inputs contain only the view, task and permitted state. Validate the result against the current revision. It inherits no authority from the primary model or the user.
- Cover readiness, state changes, scoped storage, user actions, semantic events and requested images in the host bridge. Keep reactivity disabled until opted in. Start with the blueprint’s proposed 15-second cooldown and 120-token limit, then test against event storms. Hard Stop pauses it until user input.
- Keep project feedback, uploaded HTML and local reports outside the character tool registry, chat history and model context. Owner review of plan comments is a separate development step.

## Character editing and artwork

Owner request · A character may help edit the whole card and artwork. The implementation uses a separate character grant for all its chats. Off by default. Card only enables `character_read` for one named field at a time and `character_propose` for one patch per eligible reply. The provider may receive prompts, lore and creator metadata. Reads return up to 6,000 UTF-16 units of JSON text with an offset. A proposal can replace any of the 22 editor fields, including entire arrays and objects, and change the V2/V3 format. No owner settings, access grants, chat edits or memory tools are included. Comparison batches, continuations, helper jobs and models known to lack tool support skip these tools.

Card + images adds `character_images` for pages of eligible Gallery IDs, timestamps and source types, including shared images. No files, paths, pixels or generation prompts are sent by this lookup. A proposal may reference an available image ID, the current user attachment already in the request or reset for each of portrait, mobile and desktop. An ordinary chat attachment still goes to the chat provider. With character editing enabled, direct model wallpaper changes through Studio are disabled, including the automatic wallpaper option on queued model jobs. Existing standalone Studio permissions still govern generation. With editing off, Studio retains its independent wallpaper behavior.

Bloom binds each proposal to the room, grant revision, original chat, reply and card and wallpaper revision. The server validates the patch at proposal, review and approval, including current Gallery sharing and image hashes. Only successful replies on the selected path can be approved. Stop, interruption, failure or grant changes discard pending edits. Pending proposals expire after 24 hours. Prompt inspector shows tool summaries. The reply holds the review and decision. Approval snapshots the previous card and affected artwork together in SQLite. Undo checks the applied revision to protect subsequent changes. The model cannot invoke approval or restore through its tools. Owner actions assume the trusted development LAN, which has no authentication.

## Sharing one Canvas result

Owner direction · The model writes the widget and decides what to report. The shell controls delivery. A generated HTML widget can call `window.bloom.result(id, value)` following a user action. Use a stable, unique ID per action of up to 80 ASCII letters, digits, dots, underscores, colons or hyphens. Supply a nonempty JSON object up to 2 KiB encoded. The result can contain anything the widget chooses to put in the preview, including a field copied from its own save. Review it before sharing.

For a roller, sample once on tap and submit the sampled value. On load render `window.bloom.lastResult?.value` when available. Check `window.bloom.status` and pause new choices while pending. Listen for `bloom:status` events whose detail is pending, shared, dismissed or error. Shared means the message entered chat. The frame gets no model response, history, app permissions or host approval token. Existing `window.bloom.state` and `window.bloom.save(state)` work independently.

The host checks the exact frame window and opaque origin, limits repeated result messages and only handles save and result. SQLite binds each event to its assistant turn, revision and chat. One pending event can occupy the current branch tip and context. Retry with the same key and value is idempotent. Changing the value under that key fails. The server requires the pending receipt ID from host review, selected branch, unchanged revision and original chat. A review on a different branch cannot submit it. Dismissal is persistent.

Sending uses the stored value and creates one visible user turn, receipt and inference job atomically. The handoff leaves the draft alone, uses the primary selected model once and skips app tools and comparison fan-out. Existing conversation instructions and history still apply. Stop or provider failure leaves the user message in chat. No automatic retry or reroll is triggered. Later ordinary requests may include the shared turn. Pending results stay outside the thread payload, Inspect and model requests. Live result metadata is separate from local tree backups. Restored conversations keep visible messages and legacy saves. The LAN remains a trusted development environment.

## Live views

Blueprint §0.3–4 · Live views are on by default. Pause in Settings → Apps & Jobs applies across chats. Hiding a panel affects only its display on this device. Only the selected chat model on an ordinary tool-enabled request can call `view_create`, `view_patch` or `view_read`. The prompt includes block IDs, types and revision. Reading returns the scene or a named block. Private local field values stay out of the scene. Exclude these tools from comparisons, batched regenerations, continuations, Canvas results, title and summary requests and models known to lack tools.

The server validates a maximum of 24 named blocks and 8 KiB per scene. Fields, choices, stats, text, lists, meters, route maps and local artwork references render in the shell. The schema has no scripts, arbitrary URLs or automatic actions. Changes merge by ID at an expected revision. Panel updates wait for a successful reply. Stop, a failed reply or a paused tool prevents publication. Each saved snapshot belongs to a turn. Regeneration starts from the parent and a branch inherits its nearest snapshot. Tree backups include snapshots and omit grants. The view’s theme and layout are separate from the owner’s device placement, draft and visibility.

One-time helper · An owner action under the panel title offers a separate model only `update_block`. The provider receives a bounded request and the selected block, including its label and current contents. A text or stat can replace text, a meter or map can change its value, and a list or choices can replace items. Fields, images, dialogue, templates, other tools and app permissions stay out of the request. The server binds the target and validates the whole resulting scene. Extra operations or a missing valid tool call fail the job.

Bloom checks the selected assistant tip, context, grant, scene ID and revision before dispatch and again when committing. A tip with children requires a fork. Updates append revisions to the tip, preserve the original snapshot and travel with tree backups. The latest revision is active. No revision picker is provided yet. Stop, Hard Stop and revocation cancel pending work. Generation history records the model and job status without saving the helper instruction. Check actual tool calls with a live provider and simultaneous clients.

## Shared display values

Interactive desktop PR 1 · One branch-scoped set of small named values (`display_values`, one snapshot per assistant turn) lets a model keep a native Live view block and bound HTML decoration elements in agreement without rewriting either. Each value is plain text up to 200 characters or a finite number; names are 1–48 characters starting with a letter using letters, digits, `_` or `-`; a snapshot holds up to 64 names and 8 KiB. The nearest ancestor snapshot along the selected branch applies. A fork or cloned turn copies the snapshot and later writes diverge; a new chat starts empty.

Bindings are explicit and authored. HTML decoration elements bind with `data-bloom="name"`; the frame writes the value with `textContent` and keeps its authored content as the fallback. Live view `text`, `stat` and `meter` blocks accept `bind: "name"`; their authored `text`/`value` stays as the fallback and a bound meter is clamped to its range on render. Layout tools (`view_patch`, `desktop_update`) never write values, and value changes never rewrite decoration HTML, change its revision, replace its iframe or alter the view scene.

Only an ordinary solo tool-enabled reply gets `values_read` and `values_set`. Both Live views Pause and Desktop styling Pause hide these tools and block late commits, because the values bind both surfaces. Group rooms, comparisons, batched regenerations, continuations and Canvas results omit them like view tools. `values_set` requires the current revision, applies atomically and reports the new revision plus which changed names are bound in the decoration, in the panel or nowhere. Changes are staged during the reply and publish only when the reply succeeds; Stop, failure, interruption or Pause discards them. Activity records the staged/saved outcome.

Disclosure stays within the sandbox. The decoration endpoint injects a small bootstrap script into the opaque frame with a per-load session token. The frame announces itself, and the client answers only that iframe's window with only the names bound in that decoration's markup (extracted from `data-bloom` attributes), the room, scope, chat, branch values revision and session. The frame checks the parent window, identity, session, revision shape and its own DOM bindings before writing `textContent`. Secrets, other chats, hidden prompts and unbound values are never delivered. Inert, pointer-events, taskbar-clearance and reduced-motion behavior are unchanged. Live model tool choice, physical phones and laptops, and touch/event behavior remain unverified or proposed in [the brief](INTERACTIVE-DESKTOP.md).
