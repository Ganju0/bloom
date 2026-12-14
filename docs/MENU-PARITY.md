# Menu parity with OpenBloom

Use the [design audit](../../OPENBLOOM-DESIGN-AUDIT.md) and [reference captures](../../design-audit/screenshots/) alongside this map. The focus is character and game conversations, app switching and model controls. MiniMax’s bundled social and casual game apps are outside this pass.

| Entry point | Implemented in Bloom A | Remaining differences |
| --- | --- | --- |
| Composer + | Attach or paste one image. Preview and remove it before sending. | Additional file types and multiple attachments |
| Chat menu · m21–m23 | Quick model search, thinking toggle for supported providers, samplers, Prompt inspector, recent chats, new chat, correction or guided generation, chat instructions and author’s note depth | Agent mode is deliberately excluded. Future agent access belongs only to the designated Pi power-user profile. Thinking support depends on the provider and model. |
| Chat menu → Appearance · 51 | Chat and Framing & text pages, card or bubble layout, home icons, separate sheet and message controls, tint, room UI font selector (nine bundled open-source fonts plus custom uploads), size, position, zoom and recenter | Album selection, animated stage editor, video sound and HTML scene import |
| Apps → Settings · m04, 30, 31 | Per-room app visibility, theme colors, app and popup opacity and blur, UI scale (80%–125%), Prevent iOS input zoom toggle, local fonts, reduced motion, model management, wallpaper shortcut, monitor, device-wide pre- and post-history instructions | Uploaded fonts in Settings, follow-up suggestions, ComfyUI provider setup and privileged device controls |
| Characters · 32–34, x32–35 | Search by name or tag, favorite filter, list and grid, import, editing, version review and restore, reusable name and description personas applied per chat | Trash, persona avatars, visual asset editor and per-action access grants |
| Models and Samplers · 40–41, m11, x23–24 | Models and APIs pages, OpenAI-compatible connections, provider selection, search, provider-specific sampling controls, reasoning budget, neutralize, model defaults, named presets, model parameter discovery, five swipeable Samplers pages and a chat request preview | Custom model aliases, more engine-specific options and a separate connection test |
| Recent chats and Chats · 74, m12, chats | Recent picker, new chat, search by title, collapsible branch tree, names, starred paths or endings, return to current selection, chat name, JSON export, message and token estimates, alternative previews with model search and speed, local backup and restore as a copy | Independent branch cursors, portable session import and export, token graphs. JSON exports reference image turns without including their binary attachments. |
| Phone taskbar · m03, m06 | Five persistent controls. The bottom half of Home holds a vertically scrolling app grid beneath the draggable chat. Recents holds open apps and wallpaper. | Music and video volume depend on media playback. |

## Bloom A additions

**Chat menu → Samplers** opens just the core controls. Use the arrow in the header to open the full app. Swipe between Core, Penalties, Thinking, Extras and JSON. Model restrictions come from Models → APIs → Refresh models when the server reports them. Extra controls vary with the model. Include messages is opt-in and Copy JSON includes only what the preview shows.

**Stop reply** targets the current request. **Hard Stop** on the full-width bar cancels all live generations. At the current branch tip, a stopped or interrupted answer shows **Continue** beside its status. An unanswered prompt shows **Retry**. These replace their matching message icons until the next generation or a change of branch or version. Both use the selected model and preserve the composer. An empty regeneration returns to the old answer.

**Composer** keeps unsent text and one attachment per chat in this browser across reloads. Branches share the draft. A rejected Send preserves it. Work typed while Send is waiting stays in the box. Opening the keyboard while reading earlier messages keeps the same scroll position. At the end, the chat continues to follow the reply.

**Pencil → Save** changes a user message, assistant reply or greeting on this branch. Later messages stay in place. **Pencil → Version history** opens earlier text and thinking after the first edit. **Back to draft** preserves work in progress. **Restore version** saves the selected text as a new version. **Branch from here** creates an alternative. Chat labels show context-only changes. Review those in **Inspect → Edit context**.

**Chats → Stats → Local backups** saves an entire conversation tree. Choose a timestamp to restore as a new chat or remove a backup. **Generation settings** expands inside a recorded run in Stats or message details. A restored run counts in the copied chat’s history only. The system prompt, author’s note, depth and persona follow the active path. Reopen settings if the active branch changed during editing.

Open Project Plan from Home on a phone or Apps on desktop. The document menu switches between the interactive plan and HTML summaries. Upload adds a shared report. The reader, search and section comments share a window. The full HTML view is suitable for printing.

With an idle model selected the header shows estimated input (plus any manual reply limit) and the percentage of the context window used. Otherwise it shows the chat token estimate. Open **Chat menu → Prompt inspector** beside the composer for the active path and draft. Tap a reply’s avatar or token count for **Message details**. If the reply has continuations, choose a generation to see its original prompt. Expand each row for the source text. The panel stays with its chat in split view. Use Edit context to search this branch, filter edited messages and preview changes. Edit for model jumps directly from an expanded row. Exclude a message or range, replace text, or add an insertion with a role. Save to branch applies the proposal. Reset message removes its overrides. Historical prompts are read-only. Keep bulk changes across branches out of the menu. Note and character edits refresh the draft preview while recorded prompts retain their original inputs.

Select a provider when connecting or in **Models → APIs**. Use **Chat menu → Switch model** on a phone or the model button in the laptop chat header. Matching model IDs show the connection name first. The star beside a model moves it into the favorites at the top of both lists. Starred models still follow search. Tap the name to switch. A zero OpenRouter budget sets the Thinking switch to Off. Turning it on clears zero. Check the flow with `CHECK_PROVIDERS=1 npm run test:browser`.

**Chat menu → Samplers → Limits** or **Samplers app → Core → Generation** shows the active context size and source. Clear **Auto** to reveal a slider and exact token field. **Reply limit** defaults to **Auto** (omitting `max_tokens` / `max_completion_tokens` so the model or API uses its own default) and can be capped manually or reset back to Auto. At 85% of the window the composer shows remaining tokens. **Prompt** opens Prompt inspector. **Limits** opens Generation. If older messages would be left out, sending still works. A required prompt that cannot fit stays in the composer. “Summarize first half” opens a source review. Generate preview runs the model once. Discard leaves context unchanged. Apply summary adds a divider with access to history and undo. The same actions are available from Prompt inspector. “Ask assistant” remains planned. Ignoring the warning leaves the sliding window active and never starts a summary.

Planned permission shortcut. Use the Character or Assistant preset and one Memory switch. On spans that profile’s chats. Group the editable prompt, saved entries and optional save notifications in the profile editor. A chat deletion leaves entries intact. Inspect shows searches and returned sources. Operator access remains separate.

Proposal. Put a default memory provider in Settings with an optional per-profile override. Add Installed to Settings → Apps alongside room visibility. Search all tools including hidden, paused and background entries. Filter by character or background operation. Show status and last run. Tap for rules, author, version, access, data and pause or removal controls. A chat-created rule without a window still has an entry. Use Activity for individual runs and Inspect for context additions. Avoid a new chat menu for each tool.

Planned assistant setup. Start with an anonymous assistant and let the user adjust its instructions and voice. Sakura should introduce Bloom with interactive HTML examples and offer to become the side assistant. Declining leaves anonymous help available. Keep the popup separate from the character transcript.

**Chats → Branches** uses the pencil to name a path and the star to mark it. Search includes names. Starred filters all levels and Endings only sorts stars first. **Chats → Stats** has Suggest title beside Rename. The title applies to the whole conversation. **Chat menu → System prompt & author’s note** applies to the selected branch and future forks.

The reference exposes a chat list and token history. The searchable tree and permanent generation records are new requirements. Chats → Stats holds rename, export and run history. Models → Stats groups recorded usage by provider name and model even after disconnection. See [current design](design/language.md) for implementation and verification status.

## Behavior to preserve

- Horizontal pages use native scroll and snap. Buttons navigate the same pages. Content scrolls vertically inside each page. Reduced motion disables animated tab changes. Sliders keep their own horizontal gestures.
- Characters render in groups of 24. Model lists scroll continuously. Other pickers use 20 results per page and search across the loaded collection. New large collections default to list view. Grid or list preference, favorites, model tuning and app visibility live in this browser. SQLite stores character versions, named personas, chat-specific instructions and attachments.
- Streaming checkpoints carry the active reply. Brief disconnects can replay checkpoints without fetching the tree. Opening a thread, changing its structure, finishing a job or recovering from a gap still loads the full text tree. Move initial history reads and search into indexed server queries before testing very large archives.
- Branch numbers identify messages in the chat. Alternative numbers count replies to the same message. Clear search or tap the numbered return button to reveal the current row. Run `CHECK_BRANCHES=1 npm run test:browser` to check both pickers, reload and unchanged generation totals.
- Imported glass uses the character palette. For highly saturated painted surfaces on bright artwork, mix the surface toward a dark neutral and keep the accent lighter. Live wallpapers retain their original room colors. Contrast samples are specific to the tested wallpaper, greeting, crop and settings.

## Verification

Use `CHECK_PROMPT=1 npm run test:browser` to compare the phone preview with a simulated provider request and check generation selection, keyboard navigation and split chat.

Run `npm run check`, `npm run build`, `npm test` and `npm run test:browser`, then `CHECK_FEATURES=1 npm run test:browser`. With the local character snapshot, run `CHECK_OPENBLOOM=1 npm run test:browser` and `CHECK_OPENBLOOM=1 CHECK_MENUS=1 npm run test:browser`. Add `SHOTS=/tmp/bloom-review` to keep captures. Menu fixtures use a disposable database and simulated model. Verify touch, keyboard, safe areas, model-specific parameters, image support, lock and reconnect on the actual phone and laptop separately.

Run `CHECK_SAMPLERS=1 npm run test:browser` for the compact sheet, five pages, sampler order, preset recall, provider restrictions, templates, routing and comparing the JSON preview with a captured Send.

Run `CHECK_RECOVERY=1 npm run test:browser` for a laptop stopping a phone request, a silent event connection, Retry, Hard Stop, reload, Continue and a dropped provider stream.

Run `CHECK_COMPOSER=1 npm run test:browser` for keyboard height changes during streaming, Home, split chats, reloads, failed and delayed sends, conflicting tabs and blocked storage.

Run `npm run test:reconnect` on the LAN to exercise phone and laptop viewports together over HTTPS. Check the draft and reading position after a long answer, a Notes edit during restart, both Stop controls and the second chat in split view.
