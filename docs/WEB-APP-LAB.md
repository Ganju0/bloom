# Testing a desktop made of apps

Use **Project Plan → Document → HTML App lab**. Install adds an app to this room. Open uses a matching title, including a copy you edited. The shared demo supplies sample data and scripted responses. Use the full installation for a real model and for editing code. No model request runs simply because you installed an example.

| Experiment | What to try | Where to look |
| --- | --- | --- |
| [Wayfarer](examples/wayfarer/) | Keep it visible under Dialogue. Ask “Add two Moon Pearls”. Equip a different item and reopen the satchel. | The app implements inventory, equipment and undo. It shares the selected item, quantity, equipment and total. Its saved inventory stays in the app. |
| [Darkroom](examples/darkroom/) | Install both apps. Share a treasure from Wayfarer, pick Darkroom, choose Share once and accept the subject. Review a refinement and save it. | The task receives the approved text. The image prompt collection stays in the app. This example stops before image generation. |
| [Starfall](examples/starfall/) | Choose a line or type one. Let the answer finish. Open the journal, then return from a second device. | A dedicated App chat holds the prompt and reply. The scene stores its expression and the latest 24 exchanges within the save limit. A first-click handoff preserves the player’s line when creating that chat remounts the app. |

## Scope of the lab

The original blueprint describes an external apps directory. The three current examples are explicitly named in `server/web-app-examples.mjs`. Installing one copies its entry page and two assets into the Vault. Editing the folder later does not update an installed copy.

A temporary Bloom B database was started with a sample project in `apps/sample/` containing a manifest, an entry page and a script. It never appeared in the launcher. A Vault import of the same script worked. The importer rejected a WebAssembly module, a binary data asset and a 270,000-byte script. See `server/canvas.mjs` for allowed formats and the size limits of 32 secondary files, 256 KiB each, 1 MiB total plus a 512 KiB HTML entry.

The next proof is to run a separate browser-ready project without changing Bloom source or rebuilding Bloom. Load local assets and use a named action, a save and a model request. A browser build and a backend process have different startup requirements. For this proof, load an already built directory and keep any backend launch explicit.

## What to keep separate

A chat Canvas and an installed app can both publish values, declare named actions and report a failure category. A Canvas belongs to a conversation. An installed app has an identity and code history of its own. It can receive a reply, propose a separate model task and offer data to another app. A saved app starts with its ordinary room save. Branch linking, a shared world save and sharing the same code across rooms remain explicit choices. Switching branches never implies a rollback of app code, a host file or an external action.

Use `bloom.save` for private app progress and `bloom.expose` for a small selection the character should be able to read. Use `bloom.action` for the operations a model may request. Validate the arguments in the app and return what actually changed. The [shared authoring hints](../server/app-authoring.mjs) and the three source folders show the calls. These examples need no shell access. Enable **Settings → AI Access → HTML Apps** to let a character delegate builds or edit these apps. Leave **Pi Agent & shell** off for app-only work.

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
BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/web-app-lab-browser.mjs
BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/wayfarer-browser.mjs
BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/darkroom-browser.mjs
BLOOM_TEST_BROWSER=chromium,firefox,webkit node tests/starfall.browser.mjs
```

The separate local Qwen 4 trial used a test Sakura, disposable rooms and disabled host tools. Qwen changed an existing stack of pearls, refined a prompt in one request, and answered as Liora. It generated a fourth app through Pi and fixed a deliberately broken variable in that app. A browser verified the preview and restored count. This is evidence for these examples and this model. Physical keyboards, the phone lock screen, safe areas and losing a connection mid-edit still need device checks.
