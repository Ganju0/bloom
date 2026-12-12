# Menu parity with OpenBloom

Use the [design audit](../../OPENBLOOM-DESIGN-AUDIT.md) and [reference captures](../../design-audit/screenshots/) alongside this map. The focus is character and game conversations, app switching and model controls. MiniMax’s bundled social and casual game apps are outside this pass.

| Entry point | Implemented in Bloom A | Remaining differences |
| --- | --- | --- |
| Chat menu · m21–m23 | Attach or paste one image, quick model search, thinking toggle for supported providers, samplers, recent chats, new chat, correction or guided generation, chat instructions and author’s note depth | Agent mode is deliberately excluded. Future agent access belongs only to the designated Pi power-user profile. Thinking support depends on the provider and model. |
| Composer gear · 51 | Chat and Framing & text pages, card or bubble layout, home icons, separate sheet and message controls, tint, size, position, zoom and recenter | Album selection, animated stage editor, video sound and HTML scene import |
| Apps → Settings · m04, 30, 31 | Per-room app visibility, theme colors, app and popup opacity and blur, local fonts, reduced motion, model management, wallpaper shortcut, monitor, device-wide pre- and post-history instructions | Uploaded fonts, follow-up suggestions, ComfyUI provider setup and privileged device controls |
| Characters · 32–34, x32–35 | Search by name or tag, favorite filter, list and grid, import, editing, version review and restore, reusable name and description personas applied per chat | Trash, persona avatars, visual asset editor and per-action access grants |
| Models and Samplers · 40–41, m11, x23–24 | Models and APIs pages, OpenAI-compatible connections, provider selection, search, provider-specific sampling controls, reasoning budget, neutralize, model defaults, named presets, translated chat parameter preview | Custom model aliases, automatic capability discovery, full request preview and a separate connection test |
| Recent chats and Chats · 74, m12, chats | Recent picker, new chat, search by title, collapsible branch tree or endings, return to current selection, chat name, JSON export, message and token estimates, alternative previews with model search and speed | Independent branch cursors, session import, archive and restore, token graphs. JSON exports reference image turns without including their binary attachments. |
| Phone taskbar · m03, m06 | Five persistent controls. The grid lives on Home beneath the draggable chat. Recents holds open apps and wallpaper. | Music and video volume depend on media playback. |

## Bloom A additions

Open Project Plan from Home on a phone or Apps on desktop. The document menu switches between the interactive plan and HTML summaries. Upload adds a shared report. The reader, search and section comments share a window. The full HTML view is suitable for printing.

Open **Inspect** in the chat header or **Chat menu → Prompt inspector** for the active path and draft. Tap a reply’s avatar or token count for **Message details**. If the reply has continuations, choose a generation to see its original prompt. Expand each row for the source text. The panel stays with its chat in split view. Note and character edits refresh the draft preview while recorded prompts retain their original inputs.

Select a provider when connecting or in **Models → APIs**. Use **Chat menu → Switch model** on a phone or the model button in the laptop chat header. Matching model IDs show the connection name first. A zero OpenRouter budget sets the Thinking switch to Off. Turning it on clears zero. Check the flow with `CHECK_PROVIDERS=1 npm run test:browser`.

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

Run `npm run test:reconnect` on the LAN to exercise phone and laptop viewports together over HTTPS. Check the draft and reading position after a long answer, a Notes edit during restart, both Stop controls and the second chat in split view.
