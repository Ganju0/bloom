# Bloom

A fresh, single-owner browser desktop for character and game conversations. New databases start with Sakura and Pi. See the [living design](docs/design/language.md) for scope and current status. The build runs independently of OpenBloom and other project directories.

## Project Plan

On a phone, tap **Home** to see the app icons. Raising chat covers them. **Recents** lists open and minimized apps and offers Wallpaper. On desktop, open **Apps**. Select **Project Plan**, use Contents or the desktop index to find a topic, then select the comment icon. You can edit, resolve, reopen or delete comments. Search includes comments. Use the Open comments filter for review.

The [source document](docs/PROJECT-PLAN.md) drives both the app and the [complete printable edition](public/project-plan.html). Run `npm run build` after plan edits. Comment drafts are local to this browser. Submitted comments are visible to every client with access to this installation, stored separately from chats and excluded from the printable edition. To read outstanding feedback on the host use `npm run plan:comments`. Restart the backend after updating server files.

## Start in Herdr

Run `./start-herdr.sh` in a Herdr shell with jq installed. It opens a sibling pane, preserves focus, and checks for the LAN startup message. Read the HTTPS address in that pane. Use Ctrl+C there to stop the server. To list panes without starting anything, use `./start-herdr.sh --list`.

The local skill in `.agents/skills/herdr/SKILL.md` comes from `herdr --skill` in Herdr 0.9.5. The launcher needs access to the active session's control socket. Run `bash tests/herdr.sh` to check routing against a simulated CLI without modifying a live session.

## Start on the LAN

Run `./start.sh` or `npm start` on the host with Node 22.13 or newer and OpenSSL. Open the printed HTTPS URL on your phone and laptop. LAN access is required on every launch. The client is already built, so no install is needed to run it. The host also has [local access](https://127.0.0.1:3003). Use `PORT` to choose a different port.

1. In chat, press **Connect model**, or open **Models** from Home on a phone or Apps on desktop.
2. Enter your server's OpenAI-compatible base URL, for example `http://127.0.0.1:8888/v1` for a local router on port 8888. The Node process contacts the model server. Confirm the selected model after discovery.
3. Send a message. **Samplers** controls per-request settings and saves named presets on this device. Keep thinking on Model default unless the backend accepts `chat_template_kwargs.enable_thinking`.
4. Use **Characters** to load a PNG or JSON card. Use **Chats** to select a branch. Change the persona name or author’s note from the composer menu.
5. Open **Ovis** and set the address where your existing Ovis client runs. Press **Open Ovis**, then select the Herdr workspace and agent pane. This is a launcher that opens a separate tab or window. Bloom never reads terminal sessions or submits messages to them.

## OpenBloom characters

Existing databases keep their rooms. Only Sakura and Pi ship in `server/starters.json`. Private snapshots and captures stay in the ignored data directory. Startup ignores the private snapshot by default.

The **OpenBloom** appearance option uses saved palette colors, chat and bubble settings, and text size. It starts selected for rooms with saved transparency settings unless the browser already has an appearance preference. Switch to **Room glass** for adaptive tint or **Classic** for the original flat look. Wallpapers follow the phone or desktop layout. The two local HTML backgrounds run in sandboxed frames. Video, Live2D, app permissions, conversation history and model configuration are outside this import.

For an explicit private local migration run `BLOOM_A_IMPORT_LOCAL=1 node server/openbloom.mjs`, then `BLOOM_A_IMPORT_LOCAL=1 ./start.sh`. Staging replaces the local snapshot. Without that flag the staging command selects only Sakura and Pi. It reads the character list in `~/.openroom` and copies the referenced local media into the ignored snapshot. Previously imported IDs are skipped. Use `CHECK_OPENBLOOM=1 npm run test:browser` to check this snapshot against a temporary database.

## Connect your phone and laptop

Bloom listens on `0.0.0.0:3003` over HTTPS. Open the printed phone URL on the same private network. The wildcard address is for the server only. The browser uses the host's LAN address.

There is **no password** during development. Clients on private IPv4 networks and localhost have full access to chats and model controls. Use a trusted network and keep the port off the public internet. The self-signed certificate may cause a browser warning. Compare the fingerprint to the terminal.

If the host has several interfaces, select the address printed in the URL and used on the certificate with `BLOOM_LAN_IP=192.168.1.194 ./start.sh`. The bind address stays `0.0.0.0`.

Ovis has a separate address and login. Bloom does not expose Herdr to the network.

## A first game

Try asking a connected model to make a small interactive game as a single fenced HTML block with inline CSS and JavaScript. Have it read its initial state from `window.bloom.state` and call `window.bloom.save({ ... })` on each move. A game needs to use that interface for saves to persist. No external libraries or network resources are available in the sandbox.

Select the game title in the reply for inline play, or expand it into Canvas. The Canvas picker covers HTML replies in the current conversation. A fork of the game message copies its save. Subsequent updates to those two copies are independent. Later turns receive a summary marker and up to 3,000 characters of state in place of the full HTML. This first version does not take an automatic snapshot of every ancestor's game at every dialogue turn.

## Storage and behavior

- Default database: `~/.bloom-a/bloom.db`. Override the directory with `BLOOM_A_DATA`. Stop the server before copying the entire directory for backup.
- SQLite stores card originals and edits, chat trees, job checkpoints, notes, game saves and API connections. API keys are stored in plaintext in the local database and excluded from client state. Only connect models you trust with character and chat text.
- Look, pins, tabs, preset selection and Ovis address are local browser preferences. Unsent drafts stay in memory per chat. Minimized applications stay mounted within the room.
- A running generation belongs to the server. Closing the browser leaves it running. The client refreshes from SQLite on reconnect. Stop retains partial text, or removes the empty reply and retains the user message. A server restart marks unfinished jobs interrupted.
- Retry and regeneration use the selected ancestry. Guided generation excludes the old reply. Correction includes it. Continue uses raw `/completions`, which some providers do not offer.
- Context estimates use character counts. Embedded card lore uses simple keyword matching. GPU values appear when the host can run nvidia-smi.

## History and statistics

**Chats → Branches** shows the active path, alternatives and child counts. Collapse a branch to browse its siblings. Search includes collapsed descendants. **Chats → Stats** holds rename and JSON export, the active text estimate, and recorded usage across one path or all branches. Tap a token count beside a message to review that reply's model calls.

Tap **Inspect** beside the chat token count or open **Chat menu → Prompt inspector** to preview the selected branch and draft. Bloom sends the draft text and an image flag to your Bloom host for this preview. The model receives nothing until you send. Expand a message to see its sources. The input estimate includes instructions, message formatting and images. Bloom reserves the reply limit before fitting older messages.

Tap a reply’s avatar or token count to see the prompt sent for that generation. Choose a generation if you continued a reply. Bloom keeps up to 64 recent inputs across chats in server memory, capped at 8 MiB. Restarting the server clears those inputs. Usage statistics remain in SQLite.

**Models → Stats** reports usage by API display name and model across all rooms. It remains available without a connected API. A generation keeps its requested model and any reported model ID. Counts marked ~ are estimates. Missing values show a dash and are omitted from sums. First output measures the delay to visible or reasoning content. Speed divides output tokens by total elapsed time including prompt processing. Aggregate speed uses completed calls only. Earlier databases recover available usage for unambiguous single-call replies. Lost historical data cannot be reconstructed.

## Development

The browser client uses React and TypeScript. The backend uses Node HTTP and node:sqlite. Production startup requires only Node and the supplied public files. Lucide icon licensing is in public/icons-license.txt.

For a fresh development machine run `npm install` and `npx playwright install firefox`. Use `npm run check`, `npm run build`, `npm test` and `npm run test:browser`. To refresh screenshots use `SHOTS=/tmp/bloom-screens npm run test:browser`. The browser suite routes requests to the actual HTTP handler in process, bridges event records into Firefox and supplies a controlled model response and Ovis test page. It uses a disposable database.

## Publishing

Run `./publish-github.sh` to create the public `bloom` repository and push the initial commit. It stages only the listed source, test and documentation files, refuses any starter other than Sakura and Pi, and rejects local character names and absolute home paths. `--list` prints the file set, `--dry-run` shows the staged summary, and `bash tests/publish.sh` checks the list and both guards.

See [the build plan](docs/ROADMAP.md) and [menu map](docs/MENU-PARITY.md).
