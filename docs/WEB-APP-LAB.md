# Testing a desktop made of apps

Use **Project Plan → Document → HTML App lab**. Install adds an app to this room. Open uses a matching title, including a copy you edited. The shared demo supplies sample data and scripted responses. Use the full installation for a real model and for editing code. No model request runs simply because you installed an example.

| Experiment | What to try | Where to look |
| --- | --- | --- |
| [Moonrise Café](examples/moonrise/) | Pick a drink while your character is in the current chat. Leave the café visible. | The order appears under Desktop in chat. The counter changes to ready only after the model calls the app’s serveDrink action. A stopped or missed order can be cleared. |
| [Wayfarer](examples/wayfarer/) | Keep it visible under Dialogue. Ask “Add two Moon Pearls”. Equip a different item and reopen the satchel. | The app implements inventory, equipment and undo. It shares the selected item, quantity, equipment and total. Its saved inventory stays in the app. |
| [Darkroom](examples/darkroom/) | Install both apps. Share a treasure from Wayfarer, pick Darkroom, choose Share once and accept the subject. Review a refinement and save it. | The task receives the approved text. The image prompt collection stays in the app. This example stops before image generation. |
| [Starfall](examples/starfall/) | Choose a line or type one. Let the answer finish. Open the journal, then return from a second device. | A dedicated App chat holds the prompt and reply. The scene stores its expression and the latest 24 exchanges within the save limit. A first-click handoff preserves the player’s line when creating that chat remounts the app. |

## Initiative

Open **Chat menu → Initiative** in a solo chat. Try one interaction on the phone with a draft in the composer. On a laptop, watch the same conversation. Each browser chooses its own initiative level per chat. The chat, including Desktop events, stays shared. Use sample text on the shared scripted demo. The full installation uses your selected model and its ordinary billing or compute costs.

**Interactive** is the default. In a participating app, a person’s deliberate move can start a single reply. Saving progress, publishing a selection, rendering a page or running a character action is silent. Older apps need to add the call. A game can use this with a legal move after the player chooses a destination.

```js
moveButton.onclick = () => {
  const move = playSelectedMove()
  if (!move) return
  bloom.save(gameState())
  bloom.expose({ move, board: publicBoard() })
  bloom.interact('Played ' + move)
}
```

Use a short description up to 240 characters in a real click, primary pointer release, or Enter or Space handler. It returns true when the frame dispatches the move. Only the chat and action receipts prove that the model answered or changed anything. Use a visible app on the selected path of the primary chat. A bound app in a different chat cannot target this one. If a greeting is still streaming, Bloom can hold one move for that reply. It drops the move if the reply fails, stops or leaves the current path. Apps receive no transcript or model output through this call. Use `bloom.action` for a move back, or `bloom.propose` for a separate conversation like Starfall.

**Reactive** adds deliberate launches from Home, Apps, Recents and the taskbar. Try Notes, Files, Media Studio, Lorebooks, Canvas or an installed app. Bloom waits 1.2 seconds for the choice to settle and limits ordinary opening reactions to one per chat every 15 seconds. It skips background app changes, restored windows and model launches. A saved note title or shared text filename can appear in the workspace if already covered by an ongoing grant. Drafts and private saves stay out. Ordinary scrolling, typing and hovering do not start a reply.

**Proactive** also lets a model call `check_back` once for a 5–300 second delay or the next eligible app opening within five minutes. The visible browser takes a fresh workspace snapshot for that one reply. It cannot schedule another check-in from the check-in. Nothing polls the model. A new turn, leaving the chat or branch, losing the connection, hiding or reloading the tab, switching models, changing levels or **Cancel check-in** ends the wait. Hard Stop also cancels pending check-ins. Stopping a running reply cannot undo a completed action.

A Desktop event is recorded with its reply on the current path. It uses the primary model once, even in Studio. Phrase rules skip these events. The character can read and operate live apps and use permitted desktop and live view actions. The event cannot start a shell command, edit a card, spend a one-use grant or run a media job. An ordinary typed request retains the usual controls. The current limit for event replies is four tool rounds and eight calls. A model without tool support can answer a move in text but cannot operate the controls or schedule a follow-up.

## Scope of the lab

The original blueprint describes an external apps directory. The four current examples are explicitly named in `server/web-app-examples.mjs`. Installing one copies its entry page and two assets into the Vault. Editing the folder later does not update an installed copy.

HTML apps keep their existing limits of 32 secondary files, 256 KiB each, 1 MiB total and a 512 KiB entry. For projects that ship a separate build, large assets or WebAssembly, use [Web Apps from a folder](WEB-APPS.md). Both use the same live actions, app windows and Bloom saves. The folder route keeps versioned builds on disk.

## What to keep separate

A chat Canvas and an installed app can both publish values, declare named actions and report a failure category. A Canvas belongs to a conversation. An installed app has an identity and code history of its own. It can receive a reply, propose a separate model task and offer data to another app. A saved app starts with its ordinary room save. Branch linking, a shared world save and sharing the same code across rooms remain explicit choices. Switching branches never implies a rollback of app code, a host file or an external action.

Use `bloom.save` for private app progress and `bloom.expose` for a small selection the character should be able to read. Use `bloom.action` for the operations a model may request. Validate the arguments in the app and return what actually changed. The [shared authoring hints](../server/app-authoring.mjs) and the four source folders show the calls. These examples need no shell access. Enable **Settings → AI Access → HTML Apps** to let a character delegate builds or edit these apps. Leave **Pi Agent & shell** off for app-only work.

## Take an app with you

1. Open the app menu and choose **Download app**. A single document stays HTML. An app with separate assets comes as one `.bloom.json` file. Leave the extension in place.
2. On the full installation, choose **Files → Upload** and then the file. If the file is already there, just select it.
3. Check the room name and choose **Install app**. Uploading and installing leave the app closed. **Open** starts the new copy. Repeated names get a number. A broken package leaves your other copies alone.
4. Look for the fresh copy on Home from another device. Return to the same room to use the same copy. Installing it again starts another save.

The download carries the current source, including whatever the author put in it. Review it before sharing. Separate saves, version history, chat links and permissions stay behind. A script can still contain private text. Only open apps you trust. The Bloom interface for saves, actions and chat runs inside Bloom. A browser tab opened directly on the downloaded HTML may show only the visual part.

## A useful change to try

1. Put a Moon Pearl in Wayfarer. Check the Pearl Shell icon too.
2. In **App menu → Edit app**, ask “Give only the item named Moon Pearl a round iridescent icon. Include items already saved.”
3. Preview opens with fresh data. Add a Moon Pearl there. Look at Pearl Shell as well. A working script can still change the wrong thing.
4. Apply, check the original inventory, then open **Versions**. Restoring earlier code leaves the current save intact. Older code may not understand a newer save format.

A detected script failure offers **Repair app**. Review the model and failure description and choose **Test repair**. Single-file apps use a complete replacement document. Bundles use Pi with only map, read and exact patch operations. Neither editor path requires a chat or a shell. The UI tests startup in an isolated copy. A script that fails later may only reveal the problem when you try a control. No repair installs itself.

A character can delegate a build when explicitly enabled. That route uses the character’s existing model configuration, stages file changes and publishes a single version when the build finishes. Standalone Pi keeps its own Direct save and review options. An independently selected model for delegated builds remains a separate consideration.

## Reproduce the checks

Run from the checkout with browsers installed. The browser tests use disposable data and scripted model responses.

```sh
npm run build
node tests/web-app-lab.test.mjs
node tests/initiative.test.mjs
BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/initiative-browser.mjs
BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/gesture-browser.mjs
BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/moonrise-browser.mjs
BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/web-app-lab-browser.mjs
BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/wayfarer-browser.mjs
BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/darkroom-browser.mjs
BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/starfall.browser.mjs
```

The separate local Qwen 4 trial used a test Sakura, disposable rooms and disabled host tools. Qwen changed an existing stack of pearls, refined a prompt in one request, and answered as Liora. It generated a fourth app through Pi and fixed a deliberately broken variable in that app. A browser verified the preview and restored count. This is evidence for these examples and this model. Physical keyboards, the phone lock screen, safe areas and losing a connection mid-edit still need device checks.
