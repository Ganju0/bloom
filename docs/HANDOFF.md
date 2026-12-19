# Continuing Bloom

**Checkpoint · 18 December 2026** · The current milestone is branch-aware Live views. The next proposed implementation is an optional fast UI model. The original host's private folders, cards, screenshots, reports and other repositories are unnecessary for development.

Bloom is a single-owner browser desktop for character and game conversations, local model testing and creative tools. Prioritize real phone use, with laptop support throughout. Keep the full-width taskbar, the phone launcher under the raised chat and desktop menus attached to their chat window. Preserve native chat, drafts, permission controls and Stop when a character changes the interface.

## Start here

1. Read [AGENTS.md](../AGENTS.md), the [living design](design/language.md) and the [plan](PROJECT-PLAN.md). The plan's **Today** and **Next** paragraphs distinguish shipped behavior and goals. Historical test counts and old parity notes describe individual milestones. See [menu placement](MENU-PARITY.md) and [application permissions](APPLICATION-CONTROLS.md) when touching either.
2. Run `npm run plan:comments` on the installation you are working on. A fresh clone has no owner feedback. Preserve topic IDs. Update the design, plan and relevant companion docs when decisions change, then regenerate the client and printable plan.
3. Use Node 22.13+ and OpenSSL. The shipped client runs with `./start.sh`. For an isolated test installation use `BLOOM_A_DATA="$(mktemp -d)" PORT=3004 ./start.sh`. Both bind HTTPS on 0.0.0.0. The usual port is 3003. Restart the running server after backend changes. Rebuild and reload after changing client code or the plan.
4. Use a trusted LAN. Every permitted client can control the installation, including human-operated Ovis panes when configured. There is no development password. Keep the server off public networks. The default database is in `~/.bloom-a` and includes provider secrets. Stop the server before copying the data directory. Backups inside the database only protect against changes within that database.
5. Start a chat with Sakura and a tool-capable model. Enable **Chat menu → Live view → Allow live views**. Ask for a journey with four map stops, a lantern meter and two choices. Take a route, regenerate, then revisit the first answer. Check the marker, meter and draft. Use the simulated test below if a model is unavailable.

## Next proposed change

Give the owner an optional faster model for a view update while the main model handles dialogue. No helper is wired up yet. Start with a single explicit update. Automatic delegation, model selection scope and the experience when switching a large local model are open design decisions.

- Reuse the scene validator and per-chat access in [server/views.mjs](../server/views.mjs). The primary model already has `view_create`, `view_read` and `view_patch`. The current scene is inherited from the nearest saved ancestor. A new snapshot belongs to a successful reply. Preserve existing snapshots and sibling branches.
- Send the helper only the requested change, relevant view data and allowed operations. Keep private field contents, drafts, unrelated messages, character instructions, secrets and other app grants out of the payload. Capture a simulated provider request to prove this.
- Use existing scheduling and cancellation. Check the target chat, branch, scene identity, revision and current permission again before applying. Decide where a helper-only revision belongs before allowing writes at a turn with descendants.
- Prove that stale work, duplicate responses, Stop, revoked access and provider failure leave the prior view intact. Check focus, scroll position, composer, reload, restart and restore. A disabled helper must leave normal chat and comparisons unchanged.

## Implementation backlog

The order below is a recommendation. The [roadmap](ROADMAP.md) keeps the original phases and earlier checks.

| Area | Already in the checkout | Remaining work |
| --- | --- | --- |
| Views and app access | Scoped Notes reads, reviewed card and artwork proposals, one reviewed Canvas result, host-rendered views and local state | Optional helper above. Unify permission inspection, activity, cancellation, scoped file edits and opt-in diagnostics for one failed job. |
| Canvas and reusable apps | Inline and expanded HTML, per-turn saves, a conversation picker and a reviewed result bridge | Versioned saves and undo, download, delete, Save to Apps, HTML Vault, package import/export, installation list, background tools, rules, event limits and rollback. |
| Assistant and memory | Character and Assistant presets, editable prompts, per-character cross-chat memories, search and deletion | Anonymous side assistant, Sakura onboarding, narrow settings and history lookups, previewable edits, optional custom memory providers. Evaluate chunked summaries for oversized prompts. |
| Chat and prompt | Branch tree, versions separate from swipes, context-only edits, summaries, inspector, backups with a read-only preview and persistent run statistics | Independent cursors for two views of one chat, remembered descendants, message pinning, ordering and role changes, finer token counts and large-history performance. |
| Cards and lore | V2/V3 editing, portraits and separate wallpapers, history, personas, card lore and standalone books | CHARX, richer asset editing and history comparisons, trash and version conventions. Check imported lore placement and round trips. |
| Models and Studio | Shared stars, presets, provider filtering, saved comparisons with shared seeds, cross-chat local scheduling, llama-swap controls, ComfyUI workflows and Gallery | Connection editing, remaining engine-specific constraints, direct-engine detection, coordinated media recovery, diagnostics and thumbnails. Local server config editing and stage audio, video and Live2D are later goals. |
| Shell and release | Mobile and desktop layouts, two chat windows, theme controls, server jobs, event replay and SQLite | Window focus and tiling, notifications, wallpaper crop and presets, room isolation checks, server pagination, media range delivery, migration preview and rollback, backup drills and PWA checks. Electron is optional. |

**Owner boundaries** · Ship only Sakura and Pi. Keep imported characters private. Preserve ordinary model selection for comparisons and avoid a dedicated RPG switch. No generic shell or Ovis tools for models. Elevated operation is deferred to one owner-designated Pi profile behind authenticated, restricted access. Character names and Assistant presets confer no such privilege. The reference project's filler apps are out of scope.

## Code map

| Work | Entry points |
| --- | --- |
| Startup, sync and jobs | `server/index.mjs`, `server/lan.mjs`, `server/core.mjs`, `server/events.mjs`, `src/main.tsx`, `src/events.ts` |
| Chat state, snapshots and prompts | `server/trees.mjs`, `server/context.mjs`, `server/prompt.mjs`, `server/memory.mjs`, `src/chat.tsx`, `src/inspector.tsx`, `src/drafts.ts` |
| Apps and view rendering | `server/app-access.mjs`, `server/app-tools.mjs`, `server/character-edits.mjs`, `server/canvas.mjs`, `server/views.mjs`, `src/live-view.tsx`, `src/live-view.css` |
| Comparison and routing | `server/comparisons.mjs`, `server/swap-queue.mjs`, `server/inference.mjs`, `server/providers.mjs`, `server/engines.mjs`, `src/compare.tsx` |
| Media and local services | `server/media.mjs`, `server/comfy.mjs`, `server/llamaswap.mjs`, `server/ovis.mjs` |
| Project Plan | `docs/PROJECT-PLAN.md`, `server/plan.mjs`, `plan-html.mjs`, `src/plan.tsx`, `build.mjs` |

## Verification

Backup preview · Proposal implemented in Chats → Stats → Local backups. Preview backup reads counts for the selected snapshot on demand. No dialogue, prompts, image bytes or game state leave the server in the preview. Restore still creates a separate chat. Keep the backup picker separate from generation history so a Stats refresh cannot duplicate it. Check selection changes, removal on another device and scrolling at 320 px.

Verified · 174 automated tests, TypeScript, production build, launcher and publish checks, Firefox scenarios including `CHECK_BACKUP=1 npm run test:browser` at 320, 390 and 1280 px, and HTTPS reconnect passed. The disposable three-ending test edited every alternative, restarted and restored two independent copies with labels, revisions, image, context overrides and generation settings intact. Two Firefox sessions over local HTTPS verified that a delayed response cannot replace another selection and that remote removal clears the preview. A disposable restore preserved all 10,000 messages and parent links. All 30 Firefox scenarios passed on the follow-up build. A combined check with generation history paging confirmed one backup picker after refresh and reachable page controls. Verify the native picker and large snapshots on a physical phone and laptop.

The December 18 release file set rebuilt identically with the installed dependencies and passed TypeScript, 171 automated tests and the Project Plan and Live view browser scenarios. The publish test also loaded the backend and checked documentation links in a fresh local clone.

Run from the repository root. The default browser scenario and each named scenario run separately. Firefox uses a disposable database and simulated endpoints. The publishing test uses a local Git remote.

```sh
npm install
npx playwright install firefox
npm run build
npm run check
npm test
npm run test:browser
CHECK_PLAN=1 npm run test:browser
CHECK_VIEWS=1 npm run test:browser
CHECK_VIEWS=1 VIEW_MOUSE=1 npm run test:browser
bash tests/herdr.sh
bash tests/publish.sh
./publish-github.sh --dry-run
```

For related changes, use one flag at a time with `npm run test:browser`. Examples include `CHECK_ACCESS=1`, `CHECK_CHARACTER=1`, `CHECK_CANVAS=1`, `CHECK_COMPARE=1`, `CHECK_LLAMASWAP=1` and `CHECK_COMFY=1`. Run `npm run test:reconnect` on a host able to bind a LAN port. See [publishing](../README.md#publishing) for the owner's push command.

### Still needs live verification

The owner confirmed synchronized streaming from either device and working Codex chat in Ovis. Record model, devices, result and remaining gaps for the following checks.

- **Phone and laptop** — Open the keyboard halfway through a long reply. Check reading position, safe areas, mobile drag, rotation, app switching, split chat, lock, reconnect and Stop. Drafts are local to a browser and chat. The selected branch is currently shared.
- **Tool-capable provider** — Try a permitted Note, stale artwork proposal, preference recall after deleting the source chat, one Canvas result and ten view updates. Revoke during a request and check the provider payload and the restored branch.
- **Local GPU** — Overlap comparisons in two chats. Start with the loaded base and presets, then a large cold model. Check shared seeds, repeats, failure recovery, queue order, settings, speed and Stop against the provider. Test a real ComfyUI image and video, interrupt and reconnect.
- **Recovery** — Use disposable data. Check a conflicting Files edit, repeated import, a whole-tree restore and a separate data-directory restore. Confirm grants stay off on a restored chat. Verify normal generation statistics and saved comparison inputs after a restart.
