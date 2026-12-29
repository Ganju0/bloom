# Web Apps from a folder

**Planned external app review** · An app supplied by someone else will need agent inspection and owner approval before installation. A local folder alone does not establish who authored it. See [Apps connected to the PC](APPLICATION-CONTROLS.md#apps-connected-to-the-pc). The instructions below describe current sandboxed builds.

A Web App is a browser build you can develop independently of Bloom. A single HTML file can use this route too. Use an [HTML app](WEB-APP-LAB.md) when you want to edit the source inside Bloom. Use a Web App when you already have a project, a build process or large assets.

## Try the existing Freedoom port

In Bloom B, open **Apps** on laptop or **Recents** on phone and search for **Freedoom**. **Install Freedoom** opens a new installation in this room. If already installed, open **Freedoom**. Home also lists the shortcut. Use the full installation with a tool-capable local model for the character test. The separate demo has scripted replies.

1. Before Play, ask Sakura “Set Freedoom to level 3 and difficulty 2. Leave it ready for me.” Check the two selectors. Chat → Activity → Live apps shows whether the action completed.
2. Press **Play**. Use the touch pad, or click the game and use WASD, arrow keys, Ctrl and Space. Escape releases a captured mouse. The window menu offers fullscreen. If the game runs under Dialogue, keep Play and the controls clear of the conversation.
3. During play try “Hide the touch controls in Freedoom.” Tap **Touch controls** to bring them back. Level and difficulty are available again on a fresh launch.
4. Reopen from another device in the same room. Bloom retains level and difficulty. Touch controls follow this screen. The running game and in-game save slots are local to this frame and reset when it reloads or closes, including on a code update. Save per branch does not turn the game engine into a checkpoint system.

The optional preparation script uses the owner's existing open-source Freedoom Web build, including its engine, Phase 2 data, attribution, source and licenses. It writes only to a new or empty folder. The generated loader skips the IndexedDB mount and fullscreen probe. The [adapter](examples/freedoom/) supplies controls, launch settings and two live actions. To prepare a fresh installation from this checkout using the sibling OpenRoom project, run

```sh
node scripts/prepare-freedoom.mjs "${BLOOM_B_DATA:-$HOME/.bloom-b}/apps/freedoom"
```

An optional second argument names the original port directory. Bloom has no runtime dependency on OpenRoom. The game files stay outside this repository. Keep the original licenses and corresponding source with the package if moving it.

## Bring your own build

Build with your usual tooling on the host. Point the bundler’s base URL at `./` so assets load relative to the entry. Copy the **contents** of its output directory, including a manifest, to `~/.bloom-b/apps/<id>/`. A custom `BLOOM_B_DATA` moves this whole directory. The output is public to clients of this installation. Keep secrets, source projects, development servers and dependencies outside the folder.

```text
~/.bloom-b/apps/orbit/
  manifest.json
  index.html
  assets/main.js
  assets/planet.glb
```

```json
{"id":"orbit","name":"Orbit","version":"1.0.0","description":"Explore a small solar system."}
```

Use an ID of 1–64 lowercase letters, digits, hyphens or underscores starting with a letter or digit. The folder must match the ID. Name and version are required strings up to 80 and 64 characters. Description is optional and accepts 240 characters. Place the entry at index.html. Use URLs like `./assets/main.js`. Put modules referenced by other modules relative to the importing file.

Open the launcher again. Select **Install Orbit**. You can do this while Bloom is running. An invalid manifest appears as **Check folder**. Fix the build and reopen the launcher. A different room can install its own copy or receive a share.

### Update and recover

Finish copying the new build before choosing **App menu → Update from folder** in its home room. Bloom checks the folder again and takes a private copy under `web-builds/`. An identical build leaves the window alone. Editing a single asset can create a version even if its manifest version stayed the same. The updated code loads on connected devices. A malformed build that fails import leaves the existing version usable. Bloom cannot tell whether your application logic works.

Use **App menu → Versions → Rollback** to run earlier code with the latest Bloom save. Keep save formats compatible. A bad build that already wrote a new save can change that data. Test risky changes in a fresh room. Back up the whole Bloom data folder, including web-builds, for recovery. Removing the input directory stops new installs. The installed snapshots stay on disk. There is no automatic cleanup of old builds yet.

## Let an AI interact with it

Bloom injects `window.bloom` before app scripts. The same API works for installed HTML apps. Start with one small selection and one operation. Connect both the UI and the model to the same function. A model can ask which planet is selected and select another one without receiving the whole project.

```html
<!doctype html>
<meta charset="utf-8">
<button id="next">Next planet</button>
<output id="planet"></output>
<button id="ask">Describe this planet</button>
<p id="answer"></p>
<script type="module">
  const worlds = ['Earth', 'Mars', 'Venus'];
  const current = document.querySelector('#planet');
  function show(name) {
    if (!worlds.includes(name)) throw Error('Choose Earth, Mars or Venus.');
    current.textContent = name;
    const selection = { planet: name };
    if (bloom.state?.planet !== name) bloom.save(selection);
    if (bloom.exposed?.planet !== name) bloom.expose(selection);
    return selection;
  }
  show(bloom.state?.planet ?? 'Earth');
  document.querySelector('#next').onclick = () =>
    show(worlds[(worlds.indexOf(current.textContent) + 1) % worlds.length]);
  bloom.action('selectPlanet', 'Show a planet. Use {name:"Earth"|"Mars"|"Venus"}.',
    ({name}) => show(name));
  document.querySelector('#ask').onclick = () =>
    bloom.proposeTask('Describe ' + current.textContent + ' in one sentence.');
  addEventListener('bloom:task', ({detail}) => {
    if (detail.status === 'done') document.querySelector('#answer').textContent = detail.text;
  });
</script>
```

- **Save** stores small JSON progress in Bloom. Only call it when something changes. Large game files need another storage strategy.
- **Expose** publishes a small object up to 4 KiB. The character can read it through the existing live app tools. Use null to clear it. Publication does not prompt the character.
- **Interact** starts one character response in the current primary conversation from a real player gesture. Call `bloom.interact('Picked Mars')` from the click handler. Leave it out of shared render and action code. A sandbox returning to a new document needs a host reload to reconnect. See [Initiative](WEB-APP-LAB.md#initiative) for scope and examples.
- **Action** declares one of up to eight live controls. Validate arguments, make the change, and return a small confirmation. A click, pointer lock, or audio start can still require the person’s gesture.
- **Propose task** asks the person to review a prompt and select a model in Bloom. The result arrives as a bloom:task event. The frame receives no provider credentials. For character conversations use the existing app chat, reply sharing and links as in [Starfall and Darkroom](WEB-APP-LAB.md).
- Pausing Canvas stops model interaction. The HTML Apps source editor and its Pi tools cannot write these folders. A person or a separately authorized host coding agent builds and updates the project.

## Runtime limits

One static entry, loaded in an isolated frame with scripts and pointer lock. Relative JS and ES modules, CSS, WebAssembly, binary data, GLB, glTF, textures, fonts, images, audio, video and byte-range reads are supported. See [the file list](../server/web-builds.mjs). Use local assets. Remote fetches, workers, external frames, direct Bloom API access and ordinary origin storage are unavailable. Some engines need a single-threaded build or an adapter. Bloom does not start arbitrary package scripts or backend servers. ZIP import and automatic migration of saves are still open.

Allow 16 KiB for the manifest, 8 MiB for index.html, 1 GiB total, 20,000 entries and 24 path segments. Avoid links. Hidden files, source and license directories, dependency folders, likely credential filenames and unsupported formats are skipped. Filtering by filename cannot identify every secret.

For the compiled module, approved model task, save and rollback test run `node tests/folder-apps-browser.mjs` after building Bloom. Add `CHECK_FREEDOOM=1` on the original host and `BLOOM_TEST_BROWSER=chromium,firefox,webkit` to exercise the port and all three browser engines. These tests use temporary data and scripted model responses.
