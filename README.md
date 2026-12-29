# Bloom B

A fresh, single-owner browser desktop for character and game conversations. New databases start with Sakura and Pi. See the [living design](docs/design/language.md) for scope and current status. The build runs independently of OpenBloom and other project directories.

**Continuing development?** Start with the [handoff](docs/HANDOFF.md) for the next proposed change, shipped features, remaining work, code map and real-device test list. The reconciled [project plan](docs/PROJECT-PLAN.md) and [application controls](docs/APPLICATION-CONTROLS.md) travel with this repository.

## What can I install?

- **Canvas** stays with a message and can be opened in a window.
- **HTML app** installs in the Vault. Use Files → Upload → Install app with an HTML file or a small multi-file `.bloom.json` bundle. The aquarium and the lab examples use this path.
- **Web App** installs from a browser build under `~/.bloom-b/apps/<id>/`. Search for it in Apps or Recents and choose Install. [Try Freedoom or build your own](docs/WEB-APPS.md).
- **Built-in app** ships with Bloom. Notes and Models are examples.

## Try the latest changes

Automatic glass uses the host’s sample of the current portrait or still wallpaper. Ordinary PNG cards work with Node alone. Install FFmpeg on the host for JPEG, WebP and additional PNG formats. If the host cannot decode an image, Bloom tries the browser and finally a saved or default accent.

[Compare 18 interface proposals](public/bloom-study.html) with the current build. Use **All screens** for the assessment. The sample reply controls and views work inside the study. Changes to navigation and draft recovery are proposals.

Sakura starts with **CRT Blossom** and a matching flower icon. Sign-in uses the same bundled art and this browser’s motion preferences. Your personal artwork stays behind the login. On a phone, tap **Home → Wallpaper**. On either screen, open **Settings → Theme → Wallpaper**. Each browser remembers a quality choice. Medium runs at up to 24 fps. High adds petals and runs at up to 60 fps. Low keeps the glow still. Reduce motion pauses animation regardless of the saved choice.

Open **Themes** from Recents or Apps. **Library** has 36 designs plus Glass, Matte, Paper and Terminal. **Customize** starts on the taskbar. **Saved** brings back a style or a whole desktop. [Browse the screenshots](public/desktop-styles.html) or [write a theme](docs/THEMES.md).

[Ten steps with screenshots](public/ten-steps.html) includes the local aquarium trial, phone and laptop layouts, and what still needs a physical test.

1. **Refresh Bloom on both devices.** In **Settings → AI Access**, enable **HTML Apps** for the character who should build or edit installed apps. **Coding model** chooses an existing model or preset for delegated builds. It defaults to **Same as chat**. Leave **Pi Agent & shell** off for app work alone. It gives broad host and cross-room access, including through general Pi tasks. Existing combined grants on numbered databases stay enabled as two switches.
2. Open an installed app. **App menu → Save progress** shows how it saves. **Per room** keeps one save across chats. Choose **Save per branch** for a story or game. Play a turn, branch, make a change and return. Existing continuations keep their progress. A restored tree gets its own chat and branch saves. Code, room saves, shared worlds, host changes and other apps stay where they are.
3. In **Chat menu → Activity → Live apps**, look for **App confirmed** after asking a character to operate an app. An unconfirmed operation may already have happened. Inspect the app before trying again.

### Choose when a character speaks

In the primary solo chat, open **Chat menu → Initiative**. The choice follows that chat in this browser. A fresh chat starts at **Interactive**. Reactions use the current model, count as ordinary generations and leave unsent drafts alone.

- **Interactive** responds to your messages and deliberate moves in participating apps. Open **Moonrise Café**, choose a drink and keep the counter in view. The order and reply appear in your existing chat. A tool-capable character can serve the drink.
- **Reactive** also responds when you open an eligible app. Try opening Notes. Quickly switching through several apps produces at most one reaction in 15 seconds.
- **Proactive** also lets the character request one follow-up. Try “Check back in 7 seconds” or “Check back when I open an app”. Use **Cancel check-in** to clear a pending request or **Stop** to interrupt an active reply. The model needs to actually request the check-in. See [how it works](docs/WEB-APP-LAB.md#initiative).

### HTML App lab

Open **Project Plan → Document → HTML App lab**. Install one example at a time in the current room. **Open** uses an existing app with that name. The scripted demo already has all four.

- In **Wayfarer**, open Dialogue over the satchel and ask “Add two Moon Pearls”. The count should change in the satchel.
- Install **Darkroom** in the same room. In Wayfarer, select the pearl and choose **Share with Darkroom → Darkroom → Share once**. Open Darkroom, accept the subject, pick a look, refine it and save the prompt. This step uses a separate model task.
- In **Starfall**, choose a line. Watch Liora reply and check the journal after reopening. Its app conversation stays separate.

To move an HTML App, use **App menu → Download app**. On the full installation, open **Files → Upload**, select the uploaded HTML or .bloom.json file, and choose **Install app**. **Open** runs a fresh copy in the current room. Existing saves and chat links stay with the original.

On the full installation, open **App menu → Edit app**. Try “Give only the item named Moon Pearl its own icon”. Preview a new item and compare it with Pearl Shell. **Repair app** can start from a reported script failure. Applying a draft updates the code. **Versions** restores code without rewinding your inventory. See [the examples and test notes](docs/WEB-APP-LAB.md).

Open **Project Plan → Document → Try Bloom B** or [the standalone guide](public/try-bloom.html) for matched theme captures, a sample checklist and the local Qwen 4 test.

- Ask Sakura to build and install a small app that shares a counter and lets her set it. Tap it a few times, then ask “What number did I reach? Set it to eight.” Check **Current workspace** in the prompt inspector and the tool calls in Activity. Earlier HTML can opt in by adding a shared value and an action. See [Night Watch](docs/examples/night-watch.html).
- In Chat, ask for a plain HTML Canvas checklist with `data-bloom-choice` on each checkbox. Check two rows and ask what is checked. Expand the selection line to review or clear the values. Branch from that reply and try different choices. Older HTML needs to opt in. A fork keeps its own selection and result. Host file operations and an installed app’s private save have separate lifetimes.
- Choose **Chat → Window** and resize from any edge or corner. Release over an HTML app. Docked Chat still uses a divider.
- Choose **App menu → Use as desktop** in an installed HTML app. Switch Chat to **Dialogue**. Return with **To window** on a laptop or **Window** on a phone. Placement is local to the room and browser. A reload restores only the app’s saved data.

## Try a sample conversation

Run `npm run demo` in this folder with Node 22.13+ and OpenSSL. Use the printed HTTPS address on a trusted network. The demo uses its own temporary folder on port 3005. Anyone on the private network can use this shared demo without a password. Use sample text only. Restarting starts fresh. Its two voices are scripted. Host agents, live providers and the two saved installations are unavailable here.

Send **lighthouse**, choose **App menu → Use as desktop** and switch Chat to **Dialogue**. Tap the code to change it. Ask **What’s the code?** and then **Light the beacon**. Try **Extinguish the beacon**. Send **driftwood bay** for the earlier example.

Send **checklist** for a Canvas or **installed checklist** for a room app. Check Lark and Tern, then ask **What’s checked?** to see 14 GiB. The demo exercises real app tools with scripted responses. See the [sample checklist](docs/examples/checklist.html).

For a longer conversation try the ferry.

1. Send **map** and choose **Radio room** in the ferry log.
2. On desktop use **Canvas menu → Fullscreen HTML**. On a phone use **Open in Canvas app → Fullscreen HTML**. The speech bubble raises the real composer. Try a reply, then close Dialogue. The radio room should still be selected.
3. Return to Chat. Open **Studio → Compare models**, check both voices and send **Who is on the radio?**. Find both answers below the prompt. Preview one and type a draft. Try returning to that answer after looking at the other one.

## Try the three layouts

Tap **Chat** at the top of the conversation. The layout changes in place, even while a reply streams. Tap the character name to switch chats.

- **Chat** keeps the conversation next to your apps. On a laptop choose **Dock left**, **Window**, **Dock right** or **Side by side**. Drag the dock edge to resize it. On a phone, drag the grip or tap **Chat** in the bottom bar to return to an open app.
- **Studio → Compare models** sends the same prompt to the models you check. The send button shows how many will run. Chat and Dialogue use one model even if Studio remembers a comparison. Use **Samplers** or **Prompt** to see what you’re testing.
- **Dialogue** puts the latest reply and the input over the room. In a full-screen Canvas or installed HTML app, tap the speech bubble to talk while the app keeps running. Closing Dialogue leaves the app in place. The app gets no new access to chat.

In Chat, try **Regenerate**, then use the arrows next to the reply count. In Studio, see paired answers on a wide pane or stacked answers on a phone. Tap the reply count for the full list. You can read a different answer and draft a continuation without changing the selected path. **Use reply** or send from the preview to choose it. The short branch list shows continued paths. **Full tree** still shows the individual attempts.

Use **Ctrl+K** to find an app or **Alt+K** to open Ask.

## Separate installation

Bloom B uses port 3004 and its own database and files under `~/.bloom-b`. Bloom A stays on 3003. For a fresh installation only, run `python3 scripts/seed-bloom-b.py` before the first launch to copy the local databases and media from `~/.bloom-a`. It reads `BLOOM_A_DATA` as the source and refuses to overwrite an existing destination. The copy includes saved connections and grants. Later changes in the two installations are independent. Host files, external services and running models can still be shared. Browser drafts and preferences stay at their original address.

## Additional controls

- **Switch chats** within a room to keep your open windows. **Chat menu → Restore chat theme** resumes a saved look. **Show room theme** pauses it for this visit. On a phone, **Dialogue** exposes the desktop while keeping the composer.
- **Chats → Stats → trash icon → Move to Trash** keeps the conversation and all its branches. Use **Chats → Trash → Restore and open** to recover it. Chat-only grants end and bound apps disconnect when you remove a chat. Permanent deletion requires a second confirmation.

- In **Agents**, tap the back arrow to return to Sessions. Tapping the conversation title opens a switcher. Selecting a row opens it in the main pane. Usage depends on the connected CLI.
- **Chat menu → Thinking** and **Samplers → Reasoning tokens** adjust the current branch for the selected model. Reset returns to the shared setting in Models.
- **Ask** starts with local help. The Sakura introduction is optional. Model uses saved guidance. **Review messages** previews exactly which eligible dialogue will be shared. Request a correction to one item, review, apply or undo.
- **Themes → Customize** separates the composer, taskbar, popups and individual apps. **Apps & Jobs → Visible apps** separates the chat and room lists. **Notes → Trash** recovers deleted text in its room.
- **Media Studio → Gallery → Reactions** previews and saves video loops. Start with an existing clip or import a video. A prompt can go to Create for a new generation. Save to stage uses the current clip.
- **Pi Agent** can work on multiple canvases in an unpinned session. Use **Context & skills** to fork a transcript, manage instructions and write a recap. [Scope and host access](docs/PI-AGENT.md) and [verification ledger](docs/GOAL-LEDGER.md).

## Project Plan

[App access](public/app-access.html) shows what you and a character can do in each app. On the full installation, select **Files → Upload**, open an HTML file and choose **Share for next reply**. Send your question in the named chat with a tool-capable model. Cancel from Files or above the composer. This allows a read of the selected version of UTF-8 HTML up to 1 MB. A large document may need more calls than the model has in one turn. **Install app** creates a runnable copy separately.

On a phone, **Home** clears the desktop. Open **Recents** and swipe across the icons to **System tools**. Scroll down for running apps and quick actions. You can also search across categories. On desktop, open **Apps**. Select **Project Plan**, use Contents or the desktop index to find a topic, then select the comment icon. You can edit, resolve, reopen or delete comments. Search includes comments. Use the Open comments filter for review.

The [source document](docs/PROJECT-PLAN.md) drives both the app and the [complete printable edition](public/project-plan.html). Run `npm run build` after plan edits. Comment drafts are local to this browser. Submitted comments are visible to every client with access to this installation, stored separately from chats and excluded from the printable edition. To read outstanding feedback on the host use `npm run plan:comments`. Restart the backend after updating server files.

The document dropdown opens **Topics & comments**, the **Printable plan** or a shared HTML report. Choose **Upload HTML** to add a UTF-8 .html or .htm file up to 2 MB. It opens immediately. Uploads live in the server data directory under `plan-uploads/`. Every connected client can read and delete uploads. Duplicate filenames require a rename. Only the main plan supports topic comments.

For a read-only report, place a self-contained HTML file in this checkout’s ignored `data/plan-documents/` folder. The list refreshes on focus and every 30 seconds. Reports open in a sandbox with inline styles and embedded data images. Scripts and remote assets are blocked. Restart the backend once after installing this update.

## Start in Herdr

Run `./start-herdr.sh` in a Herdr shell with jq installed. It opens a sibling pane, preserves focus, and checks for the LAN startup message. Read the HTTPS address in that pane. Use Ctrl+C there to stop the server. To list panes without starting anything, use `./start-herdr.sh --list`.

The local skill in `.agents/skills/herdr/SKILL.md` comes from `herdr --skill` in Herdr 0.9.5. The launcher needs access to the active session's control socket. Run `bash tests/herdr.sh` to check routing against a simulated CLI without modifying a live session.

## Start on the LAN

Run `./start.sh` or `npm start` on the host with Node 22.13 or newer and OpenSSL. Open the printed HTTPS URL on your phone and laptop. LAN access is required on every launch. The client is already built, so no install is needed to run it. The host also has [local access](https://127.0.0.1:3004). Use `PORT` to choose a different port.

**Claim your server immediately on a trusted network.** This includes the first normal launch after upgrading from a password-free build. Anyone who can reach the unclaimed installation can create its single owner account. Verify the certificate fingerprint in the terminal and create the account in your browser. Use a password of at least 8 characters. The username becomes the default persona and can appear in model prompts. Sign in with that account on your other devices.

1. In chat, press **Connect model**, or open **Models** from Recents on a phone or Apps on desktop.
2. Choose the provider and enter your server's OpenAI-compatible base URL, for example `http://127.0.0.1:8888/v1` for a local router on port 8888. The Node process contacts the model server. Select a model after discovery.
3. Send a message. **Samplers** controls per-request settings and saves named presets on this device. Leave thinking on Model default until you know which options the model supports.
4. Use **Characters** to load a PNG or JSON card. Use **Chats** to select a branch. Change the persona name or author’s note from the composer menu.
5. Open **Agents** for Codex or Antigravity. Open **Pi Agent** for Bloom's own assistant.

## Switching models and providers

Tap the model just below the message box to open **Switch model**. Stars sync across devices for each connection. Loaded models and favorites appear first. Open an older browser once to import its saved stars. Tap the model name to switch. The choice applies to the next request in either chat pane on this device. A running reply keeps its original model. Bloom remembers tuning for each connection and exact model ID, including IDs containing a colon. If a refresh removes the selected model, choose another one and press Send when ready. Bloom keeps the draft open.

Set the provider for an existing connection in **Models → APIs**. This setting is shared across devices. Existing connections keep their provider. New connections default to **Auto-detect**. Unidentified models start with OpenAI-compatible controls. Use **Refresh models** on existing connections to pick up the optional `supported_parameters` list for each exact model. Explicit sampler choices remain available across backends. Bloom translates provider wire names. An engine can still reject unsupported settings. Bloom retains a reply cap. Provider routing belongs to the connection. For OpenRouter, zero reasoning budget switches Thinking off. Turning it on again clears that zero. Individual models, templates and server versions can impose further limits.

The [provider profiles](server/providers.mjs) target OpenAI-compatible endpoints. For example, the [OpenAI chat API](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) uses `max_completion_tokens`. Bloom leaves temperature and Top P unset by default for OpenAI. [Ollama](https://docs.ollama.com/api/openai-compatibility) uses reasoning effort and [OpenRouter](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens) uses a reasoning object. For local model servers, select [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md), [TabbyAPI](https://github.com/theroyallab/tabbyAPI/blob/main/common/sampling.py), [vLLM](https://docs.vllm.ai/en/latest/features/reasoning_outputs/), [SGLang](https://github.com/sgl-project/sglang/blob/main/python/sglang/srt/sampling/sampling_params.py) or [KoboldCpp](https://github.com/LostRuins/koboldcpp/blob/concedo/koboldcpp.py) to use the matching controls.

### Comparing models in chat

Use **Compare with another model** on an assistant reply to keep that answer and test alternatives. **Switch model** selects one model for chat. Choose a candidate, adjust **Samplers** and **System & note**, and tap **Add to comparison**. Tap **Start** in the empty bubble to run it. Open **Compare replies** to preview each result and choose the one to continue. **Chat menu → Number of regens** sets how many attempts the regeneration button requests. **Regen all** repeats every model in that comparison. A round shares one seed where supported. The local queue groups work by loaded base model across chats and finishes a preset’s repeats before moving on. Tools are off for comparison runs.

**Switch model → Comparison history** finds old tests. **Prompt & settings** shows a run’s saved input and parameters. **+ Model** adds another candidate to the saved prompt. New comparison records survive restarts. Earlier tests can lack a saved prompt. Keep the original answer and branch when adding candidates.

### Tuning a model

The field mappings follow the [llama.cpp server reference](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md), [vLLM chat request fields](https://github.com/vllm-project/vllm/blob/main/vllm/entrypoints/openai/chat_completion/protocol.py), [OpenRouter models](https://openrouter.ai/docs/api_reference/models) and [OpenRouter routing options](https://openrouter.ai/docs/guides/routing/provider-selection).

Use **Chat menu → Samplers** for the compact controls or **Models → select a model** for the detailed controls. **Core** includes named presets, **Penalties** includes sampler order, **Thinking** includes template settings and **Extras** includes engine options. The provider controls the translated request fields. Settings are saved locally per browser. New generations also store the translated parameters in their history.

On supported profiles, **Thinking** accepts a local Jinja file or pasted template. The file picker reads the text once. A request sends that text to the provider. A server may disallow custom templates. Avoid secrets in template text and variables. Chat-specific template overrides, grammar and stop strings stay out of title and summary requests.

**JSON** shows the initial chat request with messages hidden. **Include messages** adds the current draft and assembled context on this device. **Copy JSON** copies the displayed content, including any visible private messages. Image bytes are omitted. The preview covers Send. Continuations use a different endpoint. If a server rejects usage reporting, Bloom retries without `stream_options`.

### Context limits

Use **Models → APIs → Refresh models** once for existing connections and after changing the provider or local model allocation. Bloom saves the last reported capacity per API and model. Discovery reads model metadata, including [OpenRouter’s catalog](https://openrouter.ai/docs/api/api-reference/models/get-models). For a direct `/v1` endpoint Bloom also checks [llama.cpp server properties](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md#readme) for a single model or [Ollama’s running models](https://docs.ollama.com/api/ps) when the corresponding provider is selected.

Open **Chat menu → Samplers → Token limits** or **Models → select a model → Core → Generation** to check the source. Auto falls back to **16,384 tokens** when the API gives no usable size. Clear Auto to use the slider or type an exact value. A manual limit changes Bloom’s prompt budget. It cannot resize a running model. Older saved limits other than 16,384 remain manual.

While composing, the header estimates the input plus the reserved reply. Bloom calculates this locally. At 85% a warning appears above the draft. **Prompt** sends the draft to the Bloom host for prompt inspection. **Limits** opens the context and reply controls. Older messages may drop out of a request and remain in the chat. If the required input and reply still exceed the estimate, shorten the draft or adjust the limits to enable Send.

**Summarize first half** appears in Prompt inspector and in the warning when two or more eligible messages remain. Check **Source messages**, then choose **Generate preview** to make one model request. Bloom uses the oldest half of the remaining text dialogue, rounded down, with the branch’s context replacements. It skips the card greeting, system and injected instructions, images, HTML canvases, excluded messages, reasoning, earlier summaries and the unsent draft. The selection must fit one request.

Edit the preview and tap **Apply summary**, or **Discard**. The generated preview survives a reload on the same branch version. Apply saves your edits. Original messages stay visible. Tap the divider or **Prompt inspector → Branch summaries** to undo the latest summary. Editing or excluding a source message removes its summary from that branch.

## Characters, memory and app access

- **Characters → Edit → Profile** sets a portrait and separate phone and desktop wallpapers. Upload images or use Gallery on a saved card. History can restore a card and the artwork touched by that save.
- **Characters → Edit → Memory** controls cross-chat memories for this character. Review entries and edit the memory prompt there. Assistant defaults to memory on. It grants no operator access.
- **Characters → Personas** lets you copy a persona onto a branch. **Lorebooks** manages independent books for the installation, selected characters or chats. Review imports and assignments before enabling them.
- **Settings → AI Access** shows the current chat’s grants and which tools a normal reply can use. **Chat menu → Activity** groups the last 30 actions by reply. Filter by app or current branch. The shared history leaves out private contents and raw errors.
- **Settings → Apps** separates app visibility from Notes access and AI character editing. Notes grants cover future edits to selected notes. Character access can expose saved fields to your provider. Changes to cards or artwork require review. See [permissions and limits](docs/APPLICATION-CONTROLS.md).

## OpenBloom characters

Existing databases keep their rooms. Only Sakura and Pi ship in `server/starters.json`. Private snapshots and captures stay in the ignored data directory. Startup ignores the private snapshot by default.

The **OpenBloom** appearance option uses saved palette colors, chat and bubble settings, and text size. It starts selected for rooms with saved transparency settings unless the browser already has an appearance preference. Switch to **Room glass** for adaptive tint or **Classic** for the original flat look. Wallpapers follow the phone or desktop layout. The two local HTML backgrounds run in sandboxed frames. Video, Live2D, app permissions, conversation history and model configuration are outside this import.

Only the optional migration needs the original character store and sibling OpenRoom assets. For an explicit private local migration run `BLOOM_B_IMPORT_LOCAL=1 node server/openbloom.mjs`, then `BLOOM_B_IMPORT_LOCAL=1 ./start.sh`. Staging replaces the local snapshot. Without that flag the staging command selects only Sakura and Pi. It reads the character list in `~/.openroom` and copies the referenced local media into the ignored snapshot. Previously imported IDs are skipped. Use `CHECK_OPENBLOOM=1 npm run test:browser` to check this snapshot against a temporary database.

## Connect your phone and laptop

Bloom listens on `0.0.0.0:3004` over HTTPS. Open the printed phone URL on the same private network. The wildcard address is for the server only. The browser uses the host's LAN address.

**Settings → Security** lists sessions and recent sign-ins. Sign out individual sessions or choose **Edit IPs** to restrict sign-in to selected private IPv4 addresses. Include the addresses you use on both your LAN and VPN. Several devices may share an IP through a router. The server browser at `https://127.0.0.1:3004` can always reach sign-in, even if your IP list blocks other connections. Passwords are still required. Keep Bloom on a trusted network and off the public internet.

If you forget the password, run `./start.sh --reset-password` on the server or over SSH using the same OS account and `BLOOM_B_DATA`. Enter the new password twice. Existing sessions are revoked and chats are preserved.

For isolated development, `NODE_ENV=development ./start.sh` or `NODE_ENV=development npm start` runs without a login only on data that has never started in owner mode. This grants every permitted network client access to host controls. Use disposable data. Once owner mode is initialized, the development flag cannot disable it.

For a device outside the LAN, open `https://<tailscale-ip>:3004`. To print the tailnet address and put it on the certificate instead, start with `BLOOM_LAN_IP=<tailscale-ip> ./start.sh`.

If the host has several interfaces, select the address printed in the URL and used on the certificate with `BLOOM_LAN_IP=192.168.1.194 ./start.sh`. The bind address stays `0.0.0.0`.

## Agents

Sign in to `codex` or `agy` on the host under the same account that runs Bloom. **Agents** runs them on that host. The phone and laptop share the same sessions.

- **Open a conversation.** Open Agents or tap the title of the current conversation. Active work comes first, followed by recent sessions and saved conversations from both providers. Pick a title or opening line. Each row identifies the provider and project. The host can include saved conversations from other project folders. You can browse without a thread ID or typing a folder. In longer lists, filter by title, provider or folder, choose **Saved** to skip Bloom sessions, or tap **Show more conversations**. The sidebar button keeps the list open in a wide window. Selecting a row closes the switcher and opens the conversation in the main pane. Use **‹ Sessions** at the top left (the back arrow on phones) to return to the main list. Switching leaves other jobs running and keeps unsent text in the open window.
- **Check remaining usage.** The sessions list shows each installed provider’s limits. The open conversation shows its own provider, preferring the selected model’s limits when available. Tap the percentage for the remaining allowance in each window, local reset times and **Refresh**. The list refresh also updates usage. A check needs no prompt. **Limits unavailable** means the account did not return a reading. Context used is separate.
- **Resume from a terminal.** Finish the turn and exit the original client first. Select the conversation under **Saved conversations**. Refresh the list if you just closed the client. A saved thread can look idle while it is open elsewhere. Bloom cannot attach to a live terminal, transfer its unsent draft or adopt a running external turn.
- **Start fresh.** Choose **New session**, select the provider and press **Start Codex** or **Start Antigravity**. A blank subfolder uses the displayed project root. Only sending the first message creates a new provider thread and saves the session in Bloom. A draft can load model choices where supported. Antigravity reports its session options after the first send. Unsent drafts are temporary and do not appear on other devices. Agents has no delete action.
- **Read across projects.** Codex saves history in its host profile, normally `~/.codex`. The original folder is a property of a conversation. On a host with all history enabled, tap a Codex conversation marked **Read only** for a paged view of saved dialogue. Reading leaves the original thread alone. To switch its working folder, exit the original terminal session first and choose **Continue in** with the named project. This resumes the same thread without sending a prompt. Antigravity lists other folders but requires its original folder to be in scope before it can load a session.

Use **Session settings** to rename the conversation or choose a model and reasoning effort when available. Desktop Enter sends, Shift+Enter adds a line. The expanded editor supports Ctrl+Enter or Command+Enter. Stop is next to the title. Retrying means Codex is trying again. Interrupted means work ended without a confirmed outcome, so check the last action before sending anything again. Requests appear above the prompt. Anyone connected to the installation can answer them.

Closing the window leaves the host turn running. Reopen the same session on either device. Unsent drafts stay in the open window. The host retains text, bounded tool previews and session settings in `agents.sqlite` in the Bloom data directory. Back up that file along with the provider’s own session data. Only the provider can resume the underlying run context. If the host restarts, review the last action before continuing. Bloom does not replay a prompt or approval.

**Trusted LAN only.** Agents can operate files and run commands with the provider's host privileges. The working directory selector limits where sessions start. It cannot confine a provider's commands. Anyone with the owner login can use those controls. Keep Bloom off the public internet. Set `BLOOM_AGENTS=0` to disable these endpoints. Pi host tools have their own controls.

- `BLOOM_AGENT_HISTORY=all` includes saved conversations across folders. To remember that on one host, put the single word `all` in `data/agent-history` in the checkout. The file stays local. Use `BLOOM_AGENT_HISTORY=project` to override it. A clean checkout defaults to project-only history. All connected clients can see the enabled history. Codex lists interactive, unarchived threads across model providers. Internal helper runs stay out of the list.
- `BLOOM_AGENT_ROOT` selects the working directory for new sessions. It defaults to the checkout with the supplied launchers. To resume work in the parent project itself, use `BLOOM_AGENT_ROOT=.. ./test-bloom.sh --devices`. That also permits starting sessions in its subfolders. Previously imported sessions keep their original absolute working directory. If that directory falls outside the configured root, the saved transcript remains readable.
- `BLOOM_CODEX_BIN` and `BLOOM_AGY_BIN` override program discovery with absolute executable paths. Bloom checks the host PATH, the user's local bin and the managed Codex installation.
- `BLOOM_OVIS=1 ./start.sh` temporarily restores the legacy launcher and bridge for existing Herdr panes and remote workspaces. Those controls share the host's Ovis credentials with every permitted Bloom client. By default the Ovis routes return 404 and its pin becomes Agents.

Run `npm run test:matrix -- AGENTS` for the two-window test with scripted providers. No signed-in account is used.

## Live views

Enable **Chat menu → Live view → Allow live views** with a tool-capable model. Try “Build a river journey with a route map, a lantern meter and two choices. Update them as we travel.” Drag the top edge or fill the chat on a phone. On desktop the view follows the chat when there’s space. Choices and field values are added to your draft when you choose. Sending stays under your control.

For a one-time change, tap the view title → **Update with a helper**. Choose a tool-capable model and a control, then describe the change (for example, “Spend two coins”). **Update once** sends your request and that control to the chosen provider. The result applies immediately without sending a chat message or changing your chat model. A local router may reload models. Use Stop to cancel. Only the last assistant reply on a branch with no later messages is eligible. Fork an earlier reply before updating it.

Views follow the branch and each successful change is saved with its reply. Hiding a view only changes this device. Turn off access to pause the model’s reads and updates. See the [live view controls](docs/MENU-PARITY.md#live-views).

## A first game

Try asking a connected model to make a small interactive game as a single fenced HTML block with inline CSS and JavaScript. Have it read its initial state from `window.bloom.state` and call `window.bloom.save({ ... })` on each move. A game needs to use that interface for saves to persist. No external libraries or network resources are available in the sandbox.

Select the game title in the reply for inline play, or expand it into Canvas. The Canvas picker covers HTML replies in the current conversation. A fork of the game message copies its save. Subsequent updates to those two copies are independent. Later model requests include a canvas marker and omit the saved state. The canvas can still load its save. Any signed-in owner session can open the canvas. Earlier requests may already have included saved data. This first version does not take an automatic snapshot of every ancestor's game at every dialogue turn.

A widget can offer a result with `window.bloom.result(actionId, value)`, using a unique action ID and a small JSON object. Review it inline or in Canvas. **Send to chat** creates one visible message and requests a reply. **Dismiss** skips it. Both preserve the draft. See the [Canvas contract](docs/APPLICATION-CONTROLS.md#sharing-one-canvas-result).

## Storage and behavior

- Default database: `~/.bloom-b/bloom.db`. Override the directory with `BLOOM_B_DATA`. Stop the server before copying the entire directory for backup.
- SQLite stores card originals and edits, chat trees, job checkpoints, notes, game saves and API connections. API keys are stored in plaintext in the local database and excluded from client state. Only connect models you trust with character and chat text.
- When explicitly enabled, legacy Ovis can keep recent Codex dialogue in this tab’s session storage. When Herdr identifies the terminal and its lifetime, Bloom saves up to 32 text turns or 32,000 characters per pane across eight recent panes. The preview excludes tool records, images, thinking, terminal excerpts and drafts. It can contain private chat text. Reloading the same tab can restore the preview while waiting for live history. Changing the reported session or terminal invalidates it. Clear site data to remove it explicitly. The preview never goes into Diagnostics.
- Look, pins, tabs, preset selection and the selected Ovis pane are local browser preferences. This browser saves unsent text and an attached image separately for each chat and reply in IndexedDB at this Bloom address. Return to that reply to resume its draft. Reloading reopens the selected conversation. A local preview or second pane may need to be reopened. Clear the text and remove the attachment to discard it. Clearing site data also removes saved drafts. Minimized applications stay mounted within the room.
- A running generation belongs to the server. Closing the browser leaves it running. A page that reconnects can replay missed updates. The server keeps up to 256 events or 2 MiB in memory. Opening a fresh page, missing more than that or reconnecting after a restart loads current state from SQLite.
- Stop reply cancels one generation. Hard Stop cancels all current generations, including title and summary requests. Bloom releases the chat and ignores late data even if a provider keeps computing.
- For a stopped or interrupted reply, tap Retry on the unanswered prompt or Continue on the saved text. An empty regeneration returns to the previous branch. These actions use the currently selected model. Continue uses the provider’s text completions endpoint. Nothing resubmits automatically. A server shutdown saves the partial reply. After a crash, Bloom recovers the last SQLite checkpoint.
- Retry and regeneration use the selected ancestry. Guided generation excludes the old reply. Correction includes it. Continue uses raw `/completions`, which some providers do not offer.
- Context estimates use character counts. Embedded card lore uses literal keys and matching rules. Standalone lorebooks also support bounded patterns, weighted groups and branch timers. GPU values appear when the host can run nvidia-smi.

Use **+** beside the message box to attach an image. Paste also works. The palette in **Chat menu → Appearance** opens chat and framing controls.

## History and statistics

The persona, author’s note, depth and system prompt follow the selected path. New branches inherit those settings. Use **Message actions → Edit message** to edit a user or assistant message in place on this branch. Save keeps later messages and makes no model request. Choose Regenerate on the reply to answer the revised prompt. Open the editor again for **Version history**. Restoring earlier text saves another version. Use **Branch from here** to create a separate path. Continuing an earlier reply with descendants also creates an alternative so later messages keep their original parent.

Use **Chats → Stats → Local backups** to save every path, message version, attachment, canvas save, live view snapshot, branch setting and generation record in one conversation. **Restore as new chat** creates a separate copy in the same room. The copy references the current room card. Re-enable live view access to see a restored scene. Its historical runs do not increase model-wide totals. These backups live in the same database and cannot recover a lost database file. JSON export is separate and does not include binary images or private canvas saves.

**Generation settings** shows each new call’s API type, context size, reply limit and translated sampler fields. This survives a server restart, even when a reply was continued or the API disconnected. Older calls may have no settings. The model has no debug-log access.

Tap **Compare replies** under an answer with alternatives. Search by text, number or recorded model. The checkmark identifies the current reply. Clearing search returns to it. On another page, use **Back to** followed by the current number. The same controls work in the branch tree. Browsing and switching leave generation totals unchanged.

**Chats → Branches** shows the active path, alternatives and child counts. Tap the pencil to name a path or clear its name. Tap the star to save it as a favorite. Search by name or filter to **Starred**. **Endings only** puts starred endings first. Names and stars follow an ending as it grows. A fork or regenerated sibling starts with its own blank label. Labeling an earlier point bookmarks that point. Collapse a branch to browse its siblings. Search includes collapsed descendants. **Chats → Stats** holds rename and JSON export, the active text estimate, and recorded usage across one path or all branches. Tap a token count beside a message to review that reply's model calls.

In **Chats → Stats**, tap the wand beside Rename to suggest a chat title. Bloom asks the selected model once, using up to six recent eligible messages on the active branch, each limited to 600 characters. Edit the suggestion, then tap **Rename** to change the conversation title. Neither names nor stars affect model prompts. **Chat menu → System prompt & author’s note** changes the current branch and future forks. Existing siblings keep their own settings.

Use **Chat menu → Prompt inspector** beside the composer to preview the selected branch and draft. Bloom sends the draft text and an image flag to your Bloom host for this preview. The model receives nothing until you send. An open preview refreshes after note or character edits, including changes from another device. Expand a message to see its sources. The input estimate includes instructions, message formatting and images. Bloom reserves the reply limit before fitting older messages.

In **Prompt inspector → Edit context**, search by message number or text, or use **Edit for model** inside an expanded message. Exclude a message or range, replace its text, or insert a system, user or assistant message before or after it. **Preview** checks the proposed input on the host without contacting the provider. **Save to branch** applies it to future requests on this path. The visible chat stays unchanged. Use the Edited filter to re-include a range or reset one message. Excluding a message also hides its image and insertion. Replacing text keeps its image. To continue an assistant reply, keep the original end of that reply in context.

Tap a reply’s avatar or token count to see the prompt sent for that generation. Choose a generation if you continued a reply. Bloom keeps up to 64 recent inputs across chats in server memory, capped at 8 MiB. Restarting the server clears this recent-input cache. Saved comparison inputs have separate persistent records. Usage statistics remain in SQLite.

**Models → Stats** reports usage by API display name and model across all rooms. It remains available without a connected API. A generation keeps its requested model and any reported model ID. Counts marked ~ are estimates. Missing values show a dash and are omitted from sums. First output measures the delay to visible or reasoning content. Speed divides output tokens by total elapsed time including prompt processing. Aggregate speed uses completed calls only. Earlier databases recover available usage for unambiguous single-call replies. Lost historical data cannot be reconstructed.

### Import chats

On a phone or laptop, open **Chats → Import chat**. Choose a JSON file up to 8 MiB. Review the text on this device and edit the title. **Import as new chat** copies up to 10,000 messages into the current character’s room. Each confirmation creates another conversation. For Bloom exports, only the active path is copied. Instructions, hidden reasoning fields, attachments, permissions, settings and usage records stay out. Cancel before confirming to discard the preview.

`node scripts/import-chat.mjs chat.json` adds a linear transcript to the running server. The file can be a Bloom **Export chat** JSON or a simple object another tool can write:

```json
{
  "room": "Sakura",
  "title": "Imported chat",
  "persona": "You",
  "system": "Stay in character.",
  "depth": 4,
  "note": "",
  "messages": [
    { "role": "user", "content": "Hello" },
    { "role": "assistant", "content": "Hi.", "thought": "optional reasoning", "model": "optional id", "at": 1760000000000 }
  ]
}
```

`room` accepts a room id or an exact card name. Replace it with `"card": { "name": "Mira", "description": "...", "first_mes": "..." }` to create a room. `--room`, `--card` and `--title` override the file. `--url` selects another server and `--dry-run` prints the payload. Only user and assistant text is imported; branches and images are not.

## Canvas and apps

Ask a character for a one-off HTML document. Bloom saves it in Canvas automatically. A laptop opens a movable window and leaves a reopen button in chat. A phone shows the document inline with Hide and Show unless the assistant requests a popup. Close the popup to return to the message. To keep a separate copy, choose **Save to Apps** in Canvas. You can also ask the assistant to install a standalone room app directly or open an available app. Editing a one-off preserves the installed copy.

## Development

The browser client uses React and TypeScript. The backend uses Node HTTP and node:sqlite. Production startup requires only Node and the supplied public files. Lucide icon licensing is in public/icons-license.txt.

On a development machine run `npm install` and `npx playwright install firefox chromium webkit`. Run `npm run build`, `npm run check` (including server checkJs), `npm test` and `npm run test:browser`. Use `SHOTS=/tmp/bloom-screens npm run test:browser` for screenshots. Each browser worker uses an isolated temporary HTTPS listener, a disposable database, test-only access, controlled model responses and simulated hardware and Ovis. The browser uses native requests, downloads and events. Use `npm run bench:library` to measure synthetic chat workloads and transfer sizes.

Run `BLOOM_TEST_BROWSER=chromium,webkit,firefox npm run test:reconnect` or `./test-bloom.sh --reconnect --browsers chromium,webkit,firefox` for native event streaming, interrupted connections, restart, Stop and recovery while reading a long reply. The npm command defaults to Firefox. Set `BLOOM_LAN_IP` as for normal startup if the host has several interfaces. Screen lock and wake still need the physical phone.

With a trusted local model, add `--tasks desktop` to a live test to check an initial display value and its next-turn update. Add `--render-desktop` to explicitly run the generated page in isolated Chromium, measure the visible text at phone and laptop sizes and restore the theme. The default check examines saved data only.

Use `npm run test:matrix` for the public browser suite, or `npm run test:matrix -- SETTINGS PI SAFE_AREA` for selected cases. Each gets a fresh process and a separate log and screenshot folder. Set `BLOOM_TEST_BROWSER=firefox,chromium,webkit` for multiple installed engines and `BLOOM_TEST_WORKERS=3` for concurrent functional checks. Typing and streaming benchmarks run alone. See the [cleanup checkpoint](docs/CLEANUP-SPRINT.md) for current results, limits and device checks.

### Test on a phone, tablet or laptop

Use `./test-bloom.sh --devices` **in place of** the normal server command. From Herdr you can use `BLOOM_DIAGNOSTICS=1 ./start-herdr.sh`. Open the usual HTTPS address, reload and choose **Recents → System tools → Diagnostics** on a phone or **Apps → Diagnostics** on desktop. This uses your existing data and the usual private LAN access. This launch automatically saves completed checks, keyboard measurements, feedback and finished recordings to the host. A normal restart disables uploads. For a download-only check on a normal launch, add `?diagnostics=1` to the URL. That shortcut has no host results or timed stream.

1. **Run checks** with the app visible. Check bar height, space below, reachable controls, overflow and scroll with and without blur. A phone should show a 34 px bar and five reachable controls. Report any visible gap separately. Three small updates leave the server over 400 ms. Arrival together can indicate buffering. No model runs.
2. Type a short sample, then dismiss the keyboard. Check for a hidden input or a jump. Input p95 is the delay to the next animation frame for 95% of samples. It does not measure physical screen response.
3. **Start recording** and reproduce the problem. Try Agents session changes, background and return, or reading during a long reply. Finish within a minute of the incident from **Recents** on phone, **Apps** on desktop or Diagnostics. A normal refresh finishes the recording and restores the last report in this tab. Abrupt browser termination can lose an active recording.
4. **Saved** and a short code confirm the report arrived in `data/diagnostic-runs/devices/`. **View report** lets you label a symptom and review measurements. Changes update the same receipt. Another run or a second recording starts a new report. During **Retrying**, keep this tab open. Pending reports survive refresh while tab storage is available and retry automatically. **Download JSON** keeps a copy on the device. **Clear results** drops the current local report and cancels pending retries for it. Previously saved host files remain.
5. **Only on this device** appears in download-only mode. These measurements stay separate even if the host later enables uploads. The recorder reports input handler time separately from time to the next frame callback. Browsers with long task support also report the count and longest duration.

The trace is opt-in and holds the last minute, capped at 1,024 events. It records timings and categories such as app switches, Ovis fallback, input, reply changes, focus, viewport size, connectivity and errors. It excludes typed text, messages, file and pane names, URLs, keys, screenshots and error text. For Ovis, the last value on a transcript event counts received turns. A reply frame event indicates an observed UI mutation and counts the stream’s direct child elements. It cannot prove the content was correct or visible. On the private LAN any connected Bloom client can submit measurements while the host option is enabled. The browser has no command to run the host suite.

### Run checks on the host

```sh
./test-bloom.sh --checks
./test-bloom.sh --matrix DEVICE SAFE_AREA CODEX --browsers firefox
./test-bloom.sh --all
```

The first command builds, type-checks and runs unit tests in a temporary copy. The last adds the public Firefox, Chromium and WebKit scenarios and a disposable native HTTPS reconnect test. Install the desired browsers and their system dependencies on that host. Exit 0 means passed, 1 means failed and 2 means blocked or invalid options. Diagnostics → Host tests shows the latest summary. Read `data/diagnostic-runs/latest.json` for individual reasons. Use `npm run test:matrix` directly when you want to keep screenshots and logs.

Live checks require separate flags even with `--all`. Replace both example values with the private endpoint and exact loaded model ID. The model receives synthetic requests for a reply, Notes read and write, and a Canvas edit in disposable rooms. The runner verifies saved results. Include `compare` in `--tasks` for an extra paired test. It queues two sampler variants (temperatures 0.2 and 0.8) on the same loaded model. The runner checks that both saved responses answer the synthetic challenge and that the sent and stored seeds and settings agree. A server without seed support is reported separately. This verifies what Bloom sends and records. The test cannot establish whether the engine honors the seed. It does not run generated HTML. `--llama-swap` checks residency before each request. Use `--confirm-loaded` only for a direct server whose load status you already checked. `--comfy` only reads system status. See `./test-bloom.sh --help` for filtering, timeouts and optional credentials.

```sh
./test-bloom.sh --live --endpoint http://127.0.0.1:5000/v1 --model EXACT_ID --llama-swap --tasks compare,reply,read,write,canvas --repeat 3
./test-bloom.sh --comfy http://127.0.0.1:8189
```

### Environment variables and browser test flags

Optional runtime environment variables:

- `BLOOM_B_DATA`: override the default `~/.bloom-b` data directory.
- `BLOOM_LAN_IP`: override the LAN/Tailscale IP printed in startup URLs and placed on the self-signed TLS certificate.
- `STABILITY_MATRIX_DATA`: path to a Stability Matrix Data folder for ComfyUI workflow/LoRA metadata sync.
- `VLLM_PROMPT`: override the prompt-format hint used by vLLM connections.
- `OVIS_CONFIG_DIR`, `OVIS_ENV_FILE`, `OVIS_URL`, `OVIS_TOKEN`: configure the local Ovis bridge directory, env file, URL, and token.
- `HERDR_PLUGIN_CONFIG_DIR`, `HERDR_SOCKET`, `HERDR_SOCKET_PATH`: configure the Herdr plugin config directory and Unix socket path.

Targeted Playwright browser suites can be run individually with `CHECK_<NAME>=1 npm run test:browser`, including `CHECK_ATMOSPHERE`, `CHECK_CODEX`, `CHECK_CONNECTIONS`, `CHECK_FILES`, `CHECK_GRID`, `CHECK_LORE`, `CHECK_PERSONAS`, `CHECK_POPUP`, `CHECK_REGEN`, and `CHECK_THEME` (in addition to the flags referenced in feature sections above).

### Optional coding tools

The [app-builder evaluation](docs/ROADMAP.md#app-builder-with-interchangeable-coding-tools) is planned work. For a second review of Bloom itself, use a separate clean clone and a model approved for its source. [Aider ask mode](https://aider.chat/docs/usage/modes.html) can answer codebase questions. Its [repository map](https://aider.chat/docs/repomap.html) sends selected source structure to the model. Keep Aider history and configuration local. Development, builds and publishing work without Aider.

## Publishing

**For the current checkout**, run `./publish-github.sh`. A dry run is optional. After changing the plan, browser sources or shared modules, run `npm run build` to regenerate the packaged app, printable plan and `build-manifest.json`. The publisher checks those files against the exact proposed Git snapshot. If a build is stale it lists the affected files and stops before committing. The manifest tracks build inputs and outputs by hash. It cannot check for private content in screenshots or verify app behavior.

On `main` the script checks the release files, creates a commit for additions, edits and deletions, and pushes to `origin/main`. When there are no release changes it pushes existing commits. Look for the final “Published” or “Already up to date” line with the commit on `origin/main`. The earlier commit count uses the last local record of the remote. Run the same command again after a connection failure. If the remote has moved ahead, reconcile the branches first. The script never force-pushes.

`./publish-github.sh --dry-run` previews the proposed commit and checks outgoing history against the last known `origin/main` offline. The checks cover release paths, starter IDs, private character names from your local snapshot and absolute home paths. Review screenshots and source for sensitive content before publishing. `--list` prints the release paths.

Files outside the release list stay local, including unrelated staged files, host reports, imported cards and editor settings. Outgoing commits containing excluded paths are rejected. If a release file has both staged and unstaged changes, the script stops so you can finish staging it. Use `./publish-github.sh --committed-only` to push existing commits and leave all edits alone.

In a fresh folder without Git metadata, `./publish-github.sh` creates an independent public `bloom` repository under your active GitHub account. Use `--private` for a private first release. Run `bash tests/publish.sh` to test both workflows locally.

See [the build plan](docs/ROADMAP.md) and [menu map](docs/MENU-PARITY.md).

## Review pull requests

Run `./fetch-prs.sh` from this checkout. It uses Git, GitHub CLI and jq to fetch open pull requests, including drafts, without switching branches or merging. Review `origin/pr/NUMBER` locally. The latest successful review directory is listed in `data/pr-review/latest.txt`. Its `open.json` contains descriptions and exact revisions. When issue lookup succeeds, `issues.json` includes open issue reports with PRs filtered out. Project Plan lists their numbers and titles. An unavailable issue list is marked separately. Each numbered diff compares a PR with its own base from their common ancestor. With Node available, a successful metadata fetch also updates **Pull requests.html** in Project Plan. The report marks shared paths for review. It does not check merge conflicts or run PR code. If metadata is unavailable, the script falls back to Git alone, which can also return closed PRs.
