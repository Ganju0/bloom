# Bloom

A fresh, single-owner browser desktop for character and game conversations. New databases start with Sakura and Pi. See the [living design](docs/design/language.md) for scope and current status. The build runs independently of OpenBloom and other project directories.

**Continuing development?** Start with the [handoff](docs/HANDOFF.md) for the next proposed change, shipped features, remaining work, code map and real-device test list. The reconciled [project plan](docs/PROJECT-PLAN.md) and [application controls](docs/APPLICATION-CONTROLS.md) travel with this repository.

## Project Plan

On a phone, tap **Home** and swipe vertically through the app icons above the chat grip and bottom bar. Raising chat covers them. **Recents** lists open and minimized apps and offers Wallpaper. On desktop, open **Apps**. Select **Project Plan**, use Contents or the desktop index to find a topic, then select the comment icon. You can edit, resolve, reopen or delete comments. Search includes comments. Use the Open comments filter for review.

The [source document](docs/PROJECT-PLAN.md) drives both the app and the [complete printable edition](public/project-plan.html). Run `npm run build` after plan edits. Comment drafts are local to this browser. Submitted comments are visible to every client with access to this installation, stored separately from chats and excluded from the printable edition. To read outstanding feedback on the host use `npm run plan:comments`. Restart the backend after updating server files.

The document dropdown opens **Topics & comments**, the **Printable plan** or a shared HTML report. Choose **Upload HTML** to add a UTF-8 .html or .htm file up to 2 MB. It opens immediately. Uploads live in the server data directory under `plan-uploads/`. Every connected client can read and delete uploads. Duplicate filenames require a rename. Only the main plan supports topic comments.

For a read-only report, place a self-contained HTML file in this checkout’s ignored `data/plan-documents/` folder. The list refreshes on focus and every 30 seconds. Reports open in a sandbox with inline styles and embedded data images. Scripts and remote assets are blocked. Restart the backend once after installing this update.

## Start in Herdr

Run `./start-herdr.sh` in a Herdr shell with jq installed. It opens a sibling pane, preserves focus, and checks for the LAN startup message. Read the HTTPS address in that pane. Use Ctrl+C there to stop the server. To list panes without starting anything, use `./start-herdr.sh --list`.

The local skill in `.agents/skills/herdr/SKILL.md` comes from `herdr --skill` in Herdr 0.9.5. The launcher needs access to the active session's control socket. Run `bash tests/herdr.sh` to check routing against a simulated CLI without modifying a live session.

## Start on the LAN

Run `./start.sh` or `npm start` on the host with Node 22.13 or newer and OpenSSL. Open the printed HTTPS URL on your phone and laptop. LAN access is required on every launch. The client is already built, so no install is needed to run it. The host also has [local access](https://127.0.0.1:3003). Use `PORT` to choose a different port.

1. In chat, press **Connect model**, or open **Models** from Home on a phone or Apps on desktop.
2. Choose the provider and enter your server's OpenAI-compatible base URL, for example `http://127.0.0.1:8888/v1` for a local router on port 8888. The Node process contacts the model server. Select a model after discovery.
3. Send a message. **Samplers** controls per-request settings and saves named presets on this device. Leave thinking on Model default until you know which options the model supports.
4. Use **Characters** to load a PNG or JSON card. Use **Chats** to select a branch. Change the persona name or author’s note from the composer menu.
5. If you have the Ovis bridge running, open **Ovis** to browse Herdr workspaces, read agent chats and respond to prompts. The terminal is available separately. See the LAN access notes below.

## Switching models and providers

Use **Chat menu → Switch model** on a phone or the chat header on a laptop. Stars sync across devices for each connection. Loaded models and favorites appear first. Open an older browser once to import its saved stars. Tap the model name to switch. The choice applies to the next request in either chat pane on this device. A running reply keeps its original model. Bloom remembers tuning for each connection and exact model ID, including IDs containing a colon. If a refresh removes the selected model, choose another one and press Send when ready. Bloom keeps the draft open.

Set the provider for an existing connection in **Models → APIs**. This setting is shared across devices. Existing connections keep their provider. New connections default to **Auto-detect**. Unidentified models start with OpenAI-compatible controls. Use **Refresh models** on existing connections to pick up the optional `supported_parameters` list for each exact model. Explicit sampler choices remain available across backends. Bloom translates provider wire names. An engine can still reject unsupported settings. Bloom retains a reply cap. Provider routing belongs to the connection. For OpenRouter, zero reasoning budget switches Thinking off. Turning it on again clears that zero. Individual models, templates and server versions can impose further limits.

The [provider profiles](server/providers.mjs) target OpenAI-compatible endpoints. For example, the [OpenAI chat API](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) uses `max_completion_tokens`. Bloom leaves temperature and Top P unset by default for OpenAI. [Ollama](https://docs.ollama.com/api/openai-compatibility) uses reasoning effort and [OpenRouter](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens) uses a reasoning object. For local model servers, select [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md), [TabbyAPI](https://github.com/theroyallab/tabbyAPI/blob/main/common/sampling.py), [vLLM](https://docs.vllm.ai/en/latest/features/reasoning_outputs/), [SGLang](https://github.com/sgl-project/sglang/blob/main/python/sglang/srt/sampling/sampling_params.py) or [KoboldCpp](https://github.com/LostRuins/koboldcpp/blob/concedo/koboldcpp.py) to use the matching controls.

### Comparing models in chat

Use **Compare with another model** on an assistant reply to keep that answer and test alternatives. **Switch model** selects one model for chat. Choose a candidate, adjust **Samplers** and **System & note**, and tap **Add to comparison**. Tap **Start** in the empty bubble to run it. Swipe to focus the result you want to continue from before sending. **Chat menu → Number of regens** sets how many attempts the regeneration button requests. **Regen all** repeats every model in that comparison. A round shares one seed where supported. The local queue groups work by loaded base model across chats and finishes a preset’s repeats before moving on. Tools are off for comparison runs.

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
- **Settings → Apps → Permissions & activity** shows the current chat’s grants and which tools a normal reply can use. **Chat menu → Activity** groups the last 30 actions by reply. Filter by app or current branch. The shared history leaves out private contents and raw errors.
- **Settings → Apps** separates app visibility from Notes access and AI character editing. Notes grants cover future edits to selected notes. Character access can expose saved fields to your provider. Changes to cards or artwork require review. See [permissions and limits](docs/APPLICATION-CONTROLS.md).

## OpenBloom characters

Existing databases keep their rooms. Only Sakura and Pi ship in `server/starters.json`. Private snapshots and captures stay in the ignored data directory. Startup ignores the private snapshot by default.

The **OpenBloom** appearance option uses saved palette colors, chat and bubble settings, and text size. It starts selected for rooms with saved transparency settings unless the browser already has an appearance preference. Switch to **Room glass** for adaptive tint or **Classic** for the original flat look. Wallpapers follow the phone or desktop layout. The two local HTML backgrounds run in sandboxed frames. Video, Live2D, app permissions, conversation history and model configuration are outside this import.

Only the optional migration needs the original character store and sibling OpenRoom assets. For an explicit private local migration run `BLOOM_A_IMPORT_LOCAL=1 node server/openbloom.mjs`, then `BLOOM_A_IMPORT_LOCAL=1 ./start.sh`. Staging replaces the local snapshot. Without that flag the staging command selects only Sakura and Pi. It reads the character list in `~/.openroom` and copies the referenced local media into the ignored snapshot. Previously imported IDs are skipped. Use `CHECK_OPENBLOOM=1 npm run test:browser` to check this snapshot against a temporary database.

## Connect your phone and laptop

Bloom listens on `0.0.0.0:3003` over HTTPS. Open the printed phone URL on the same private network. The wildcard address is for the server only. The browser uses the host's LAN address.

There is **no password** during development. Clients on private IPv4 networks, Tailscale's `100.64.0.0/10` range and localhost have full access to chats and model controls. Use a trusted network and keep the port off the public internet. The self-signed certificate may cause a browser warning. Compare the fingerprint to the terminal.

For a device outside the LAN, open `https://<tailscale-ip>:3003`. To print the tailnet address and put it on the certificate instead, start with `BLOOM_LAN_IP=<tailscale-ip> ./start.sh`.

If the host has several interfaces, select the address printed in the URL and used on the certificate with `BLOOM_LAN_IP=192.168.1.194 ./start.sh`. The bind address stays `0.0.0.0`.

The native Ovis app talks to the local Ovis bridge from Bloom's server and uses Herdr's unix socket for `agent.prompt`. It does not expose Herdr directly to the network beyond Bloom's existing LAN listener, but it does give every Bloom client on the trusted LAN the ability to operate Ovis panes through the host's Ovis token. Keep Bloom on private networks until owner authentication is added.

## Live views

Enable **Chat menu → Live view → Allow live views** with a tool-capable model. Try “Build a river journey with a route map, a lantern meter and two choices. Update them as we travel.” Drag the top edge or fill the chat on a phone. On desktop the view follows the chat when there’s space. Choices and field values are added to your draft when you choose. Sending stays under your control.

For a one-time change, tap the view title → **Update with a helper**. Choose a tool-capable model and a control, then describe the change (for example, “Spend two coins”). **Update once** sends your request and that control to the chosen provider. The result applies immediately without sending a chat message or changing your chat model. A local router may reload models. Use Stop to cancel. Only the last assistant reply on a branch with no later messages is eligible. Fork an earlier reply before updating it.

Views follow the branch and each successful change is saved with its reply. Hiding a view only changes this device. Turn off access to pause the model’s reads and updates. See the [live view controls](docs/MENU-PARITY.md#live-views).

## A first game

Try asking a connected model to make a small interactive game as a single fenced HTML block with inline CSS and JavaScript. Have it read its initial state from `window.bloom.state` and call `window.bloom.save({ ... })` on each move. A game needs to use that interface for saves to persist. No external libraries or network resources are available in the sandbox.

Select the game title in the reply for inline play, or expand it into Canvas. The Canvas picker covers HTML replies in the current conversation. A fork of the game message copies its save. Subsequent updates to those two copies are independent. Later model requests include a canvas marker and omit the saved state. The canvas can still load its save. Anyone with access to this password-free development server can open the canvas. Earlier requests may already have included saved data. This first version does not take an automatic snapshot of every ancestor's game at every dialogue turn.

A widget can offer a result with `window.bloom.result(actionId, value)`, using a unique action ID and a small JSON object. Review it inline or in Canvas. **Send to chat** creates one visible message and requests a reply. **Dismiss** skips it. Both preserve the draft. See the [Canvas contract](docs/APPLICATION-CONTROLS.md#sharing-one-canvas-result).

## Storage and behavior

- Default database: `~/.bloom-a/bloom.db`. Override the directory with `BLOOM_A_DATA`. Stop the server before copying the entire directory for backup.
- SQLite stores card originals and edits, chat trees, job checkpoints, notes, game saves and API connections. API keys are stored in plaintext in the local database and excluded from client state. Only connect models you trust with character and chat text.
- Look, pins, tabs, preset selection and the selected Ovis pane are local browser preferences. This browser keeps unsent text and one attached image per chat in IndexedDB for this Bloom address. Branches share the draft. Reloading restores it without sending it. Clear the text and remove the attachment to discard it. Clearing site data also removes saved drafts. Minimized applications stay mounted within the room.
- A running generation belongs to the server. Closing the browser leaves it running. A page that reconnects can replay missed updates. The server keeps up to 256 events or 2 MiB in memory. Opening a fresh page, missing more than that or reconnecting after a restart loads current state from SQLite.
- Stop reply cancels one generation. Hard Stop cancels all current generations, including title and summary requests. Bloom releases the chat and ignores late data even if a provider keeps computing.
- For a stopped or interrupted reply, tap Retry on the unanswered prompt or Continue on the saved text. An empty regeneration returns to the previous branch. These actions use the currently selected model. Continue uses the provider’s text completions endpoint. Nothing resubmits automatically. A server shutdown saves the partial reply. After a crash, Bloom recovers the last SQLite checkpoint.
- Retry and regeneration use the selected ancestry. Guided generation excludes the old reply. Correction includes it. Continue uses raw `/completions`, which some providers do not offer.
- Context estimates use character counts. Embedded card lore uses literal keys and matching rules. Standalone lorebooks also support bounded patterns, weighted groups and branch timers. GPU values appear when the host can run nvidia-smi.

Use **+** beside the message box to attach an image. Paste also works. The palette in **Chat menu → Appearance** opens chat and framing controls.

## History and statistics

The persona, author’s note, depth and system prompt follow the selected path. New branches inherit those settings. Use the pencil to edit a user or assistant message in place on this branch. Save keeps later messages and makes no model request. Choose Regenerate on the reply to answer the revised prompt. Open the pencil again for **Version history**. Restoring earlier text saves another version. Use **Branch from here** to create a separate path. Continuing an earlier reply with descendants also creates an alternative so later messages keep their original parent.

Use **Chats → Stats → Local backups** to save every path, message version, attachment, canvas save, live view snapshot, branch setting and generation record in one conversation. **Restore as new chat** creates a separate copy in the same room. The copy references the current room card. Re-enable live view access to see a restored scene. Its historical runs do not increase model-wide totals. These backups live in the same database and cannot recover a lost database file. JSON export is separate and does not include binary images or private canvas saves.

**Generation settings** shows each new call’s API type, context size, reply limit and translated sampler fields. This survives a server restart, even when a reply was continued or the API disconnected. Older calls may have no settings. The model has no debug-log access.

Tap the counter between the arrows on a reply to compare alternatives. Search by text, number or recorded model. The checkmark identifies the current reply. Clearing search returns to it. On another page, use **Back to** followed by the current number. The same controls work in the branch tree. Browsing and switching leave generation totals unchanged.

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

## Development

The browser client uses React and TypeScript. The backend uses Node HTTP and node:sqlite. Production startup requires only Node and the supplied public files. Lucide icon licensing is in public/icons-license.txt.

For a fresh development machine run `npm install` and `npx playwright install firefox`. Use `npm run check`, `npm run build`, `npm test` and `npm run test:browser`. To refresh screenshots use `SHOTS=/tmp/bloom-screens npm run test:browser`. The browser suite routes requests to the actual HTTP handler in process, bridges event records into Firefox and supplies a controlled model response and a simulated Ovis bridge. It uses a disposable database.

`npm run test:reconnect` uses two Firefox sessions, a temporary LAN HTTPS port, a disposable database and a simulated model. It exercises native event streaming, interrupted connections, restart, Stop and recovery while reading a long reply. Set `BLOOM_LAN_IP` as for normal startup if the host has several interfaces. Test screen lock and wake on the physical phone separately.

### Environment variables and browser test flags

Optional runtime environment variables:

- `BLOOM_A_DATA`: override the default `~/.bloom-a` data directory.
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

Run `./fetch-prs.sh` from this checkout. It uses Git, GitHub CLI and jq to fetch open pull requests, including drafts, without switching branches or merging. Review `origin/pr/NUMBER` locally. The latest successful review directory is listed in `data/pr-review/latest.txt`. Its `open.json` contains descriptions and exact revisions. Each numbered diff compares a PR with its own base from their common ancestor. With Node available, a successful metadata fetch also updates **Pull requests.html** in Project Plan. The report marks shared paths for review. It does not check merge conflicts or run PR code. If metadata is unavailable, the script falls back to Git alone, which can also return closed PRs.
