# Bloom A project plan

## Direction

### One workspace, many rooms
<!-- vision | In progress | Blueprint §0.1, §1 • Owner direction -->
Keep a conversation open while editing a card, tuning a model, running a game or checking the GPU. Bloom brings the work people split between SillyTavern, Open WebUI, ComfyUI, llama-swap and coding tools into a single self-hosted workspace. Phone workflows matter most.

Today • Independent apps share one browser shell. Minimized apps retain their state in a room. The core works with a simulated provider. The target of roughly 90% parity covers important OpenBloom workflows and has no measured percentage yet.

Next • Start a conversation on a laptop, edit a card with chat still visible on a phone, then return to the same draft and branch. Use that journey to judge the design.

### How the plan evolves
<!-- planning | Verified | Owner request • Bloom A -->
Read the original Bloom v2 blueprint for the reasons behind each feature. The 56 UI pins record corrections to that design. Later owner decisions win where they conflict. The OpenBloom audit records reference behavior. A feature can be absent there and still belong here.

Today • This document supplies the Project Plan app and the printable HTML edition. Use the document menu to open HTML summaries or upload a report for the phone and laptop. Return to the interactive plan to comment on a topic. Each topic has a stable identifier. Owner comments live separately from character chats and can be resolved or reopened. Filter for open comments to see what still needs review. The printable copy omits feedback. A comment stays a review item until a decision is recorded.

Next • Read open comments before the next pass. Update this document, the design summary and the relevant companion notes together. Keep the reason for each change. Rebuild, verify the result and link the decision back to its topic.

### Scope and boundaries
<!-- boundaries | Decision | Blueprint §1.2 • Later owner decisions -->
Build Bloom A independently. Keep the original data untouched. Ship only Sakura and Pi. Preserve local cards without redistributing them. The user owns one installation across devices. Skip filler games and social apps, multi-tenant accounts, quota systems and media scraping.

Today • Fresh databases use the two intended starters. Private import is explicit. Development uses password-free HTTPS on 0.0.0.0, normally port 3003. Every connected client on the permitted LAN or tailnet shares the installation, including plan comments.

Next • Keep ordinary character apps isolated. Reserve future privileged work for exactly one owner-designated Pi profile behind an authenticated, restricted deployment. A card name or prompt can never enable that role.

## The room and the OS

### Phone first
<!-- phone | In progress | Blueprint §0.2, §0.7, §2.3 • Pins 5, 6, 15, 39 • Updated by owner -->
Protect screen space for prose and art. Use one draggable sheet with Peek, Half and Full positions. Half resizes the app above chat. Full can reveal a running app through the glass. Keep Recents, Close, Home, Chat and Hard Stop on the full-width bottom bar. Home minimizes. Close quits.

Today • The 820 px breakpoint, 34 px bar, compact grip, conditional chat tabs and horizontal pages exist. `overflow: clip` keeps the grip unclipped on composer focus, while `nav.mobile` stays strictly `34 px` tall flush at the bottom (after physical-phone feedback showed `--safe-t`/`--safe-b` inset expansion doubled the bar height with dead space underneath). Pull down from the top of the message stream (`scrollTop <= 1`) to collapse `Full -> Half -> Peek`. Mobile window headers use `40 px` height (`44 × 36` buttons, ellipsized title, desktop Minimize omitted). `Hard Stop` stays neutral when idle and highlights red only while active. On phones, app icons sit in the bottom half of Home, above the chat grip and taskbar. Swipe vertically through the icons to reach extra rows. Raising chat covers them from the bottom. Recents contains open apps and the wallpaper shortcut. Desktop keeps its Apps launcher. The phone composer holds chat and model navigation and morphs `Send` into `Stop` while running. Tap arrows to change alternatives without colliding with page swipes.

Next • Test upward movement from the first touch, reversed gestures, URL bar changes, keyboard, safe areas and a short landscape viewport on real devices. Keep vertical scrolling available over rows. Preserve drafts and scroll when switching apps.

### Windows, tabs and notifications
<!-- windows | In progress | Blueprint §0.6, §2.2 • Pins 34, 53, 56 • Owner direction -->
The stage stays clear until the owner opens an app. Keep one baseline above a 34 px taskbar with pinned apps on the left and system controls, wallpaper, tiling, Stop, chat, split and clock on the right. A tappable notification at the top can bring back a hidden reply.

Today • Windows minimize, maximize, resize, snap and tile. Chat starts on the right at 436 px. Two movable chat windows have tabs, distinct drafts and menus that follow their window. Desktop can switch model in its header.

Next • Test overlapping windows and the left-edge fallback for menus. Support a four-window grid and predictable focus cycling. Opening a menu in one chat must preserve the other chat’s focus, branch and work.

### Reading, touch and quick controls
<!-- ergonomics | Review | Blueprint §0.2, §0.8, §2.4 • Visual guide • Pins 1–3, 7, 10–11, 14, 22–24, 27–29, 35, 38–39 -->
The original visual guide calls for generous touch targets and edge-to-edge prose. The blueprint also calls for dense 34 px bars and portrait cards. The proposed compromise is to keep slim persistent controls, expand hit areas where space permits and use larger rows inside full apps. Offer a prose layout without a permanent avatar column.

Today • On phones (`<= 820 px`), Cards move the avatar, speaker name, `#idx · ~tok` and alternative counter into an inline header so prose spans full card width, with a spaced action row (34 px latest, 30 px older, `Delete` right-aligned) and no duplicate bottom alternative pager. Cards and bubbles coexist, and a floating `↓` button returns to the bottom when scrolled up. Quick settings use left labels, dimmed `Auto` sliders, secondary `Save default` and `Token limits`. Appearance pairs `Sheet opacity` with an `Accent` + `Auto tint` row. Settings → Theme includes a UI scale slider (80%–125% via a scoped `--ui` multiplier that scales menu text and spacing independently of chat prose and root `rem`) and a Prevent iOS input zoom toggle (defaulting On on iOS and Off on Android) that applies a 16 px floor to phone inputs, textareas and selects.

Next • Compare quick controls near the composer with the top appearance preview. Aim to expose the lower two thirds of chat while tuning. Verify tap-outside dismissal, safe scrolling beside sliders, smooth swipes, a visible Back action, iOS Safari focus without zoom across all phone forms and expansion into a full app.

### Themes, wallpaper and atmosphere
<!-- atmosphere | In progress | Blueprint §2.1–2.4 • Pins 2, 12–14, 24, 35, 37, 44, 46–47 -->
Let the room change the stage without washing out words. Sample artwork deterministically, target at least 4.5 to 1 text contrast and keep a neutral fallback. Support manual changes and optionally let a character propose a palette with a preview, contrast check and reset. No character-specific color rules.

Today • Imported styles, Room glass, Classic, accent, app and popup color, opacity and blur, display-specific chat settings, per-room UI font selection (nine bundled SIL OFL fonts plus private custom `.otf`/`.ttf`/`.woff2`/`.woff` uploads), wallpaper upload and reset work. Auto tint can sample a still or portrait. Browser checks covered six profiles. A separate test sampled 120 synthetic gradients.

Next • Add gallery selection, image preview, independent crop and fit, and presets such as Catppuccin, Gruvbox, Nord, Dracula, Tokyo Night, One Dark and Solarized. Test optional CRT, hearth, vignette and paper treatments as whole scenes. Keep effects off by default and controls stable during preview.

### Room isolation and sharing
<!-- isolation | In progress | Blueprint §0.5, §4 • Owner direction -->
Each character or assistant has a room with its own conversations, memory, media, stage, favorite tools and visible apps. Enter through Characters. Sharing should be an explicit choice such as Share globally or All rooms.

Today • Chats, notes, wallpaper and card history use room IDs. Switching rooms clears temporary menus and recents. Drafts are per chat across its branches. This browser saves unsent text and one image locally for the current Bloom address. Other devices keep their own drafts. Device preferences and installation-wide model connections have different scopes. Two devices viewing one chat currently share its selected path.

Next • Test rapid switches while generating. Decide how to preserve unsaved app edits without leaking them into another room. Verify a private asset cannot appear in another room’s suggestions or prompt without sharing.

## Chat, characters and memory

### Who remembers what
<!-- memory-scope | In progress | Owner decision • Character and Assistant permission presets -->
Built-in memory is either off or available across all conversations with the same character or assistant. The Character or Assistant toggle sets permission defaults. Assistants start with memory on and quietly save lasting preferences. Edit the Memory prompt to guide what the model saves and when it searches. Only a permitted search adds saved information to a prompt. See the results in Inspect. Review, correct or delete entries and optionally show save notifications. Deleting a conversation leaves saved memories intact. Memory access never opens another transcript.

Today • Characters → Edit → Memory (and Prompt inspector → Memory) provides the Character/Assistant role toggle, Memory switch, optional Save notifications toggle, editable Memory prompt (with role defaults) and searchable manual add/edit/delete list. Switching to Assistant defaults Memory on and never grants operator access. When enabled, Bloom passes model-directed `memory_search`, `memory_save`, `memory_update` and `memory_delete` tools backed by per-room SQLite FTS5 + recency storage (`server/memory.mjs`) without preloading saved memories into prompts, falling back cleanly if a model rejects tools. Deleting a chat via Chats → Stats → Delete chat preserves saved memories with their source marked unavailable (`Original chat deleted`) and no deleted transcript retained. Prompt inspector and Message details show each turn’s memory searches, recalled entries, sources and saves.

Next • Test live model tool calling across local and hosted providers (llama.cpp, TabbyAPI, vLLM, OpenRouter, OpenAI) on the physical phone and laptop. Compare custom memory prompts (“Only save what I ask you to remember” vs durable preferences), verify optional save notices and touch editing on mobile, and evaluate optional semantic/embedding recall or custom pluggable memory providers later.

### Branches and alternatives
<!-- branches | In progress | Blueprint §0.7, §4 • Pins 54–56 • Owner clarification -->
A branch stays in its conversation. Give paths searchable names and stars. Allow an editable model suggestion for the conversation title. Preserve them as an ending grows, across devices and through local backup and restore. A new branch inherits the context settings that apply at the fork. Later changes belong only to the edited branch, even for messages shared with another path. A new chat creates another history. Keep alternatives as siblings, remember the selected descendant and allow a branch to open in another tab or window. Show model, speed and a preview when the owner taps the alternative counter.

Today • The original web app showed a list. The blueprint planned a tree. Chats → Branches adds names, stars and search across collapsed paths. The pencil names a path. Clear the field to remove its name. Starred filters the tree. Endings only puts favorites first. Labels follow an ending as you continue it and stay with the original when you regenerate or fork. Label an earlier point to bookmark it. The numbered return button reveals the current row. The reply counter opens alternatives with recorded models and speed. Chats → Stats has a wand beside Rename. Ask the selected model for a title, edit it and tap Rename to save it for the conversation. Chat menu → System prompt & author’s note applies to the current branch and new forks. Existing siblings keep their own settings.

Next • Verify long paths, paging, stars, title suggestions and keyboard changes on the physical phone. Check cross-device updates. Keep opening edits in the greeting list and use Branch from here for another opening. Continue creates an alternative when a reply already has children. Check saved speeds with a live model. Remember the selected descendant on each path and give two views of the same chat independent branch cursors.

### Writing, corrections and thinking
<!-- writing | In progress | Blueprint §0.10, §2.4 • Pins 8, 17–18 -->
The pencil edits a message on the current path. Keep the later conversation and save earlier versions separately from swipes. Mark messages with model-only changes. Correction includes the previous reply and asks the model to fix it. Guided generation starts again from the previous user turn and excludes the unwanted answer. Both produce alternatives. Raw continuation should append to edited text without restarting thought.

Today • Tap + to the left of the message field (compact `32 px` `--ui`-scaled composer buttons and `Send`/`Stop`) to attach an image, or paste one. On phones, the placeholder passively displays the active model (`Message <Name> · <Model>…`) truncated cleanly to a single line when empty so long model names never expand the composer, and `Send` morphs into an inline `Stop` button above a slim running bar during generation. The compact hamburger menu holds model switching, a 3-way `Auto | On | Off` Thinking selector, samplers, Prompt inspector, chats, new chat, correction, guidance, system prompt, author’s note and Appearance. The header keeps the token estimate. Rich prose supports bold/italic/bold-italic, blockquotes, lists, fenced code and dialogue/narration styling without raw HTML. Edit a user or assistant message with the pencil. Save updates the current branch and its future prompts without calling the model. Later messages stay in place. To get a different reply, tap Regenerate on that reply. Reopen the pencil and choose Version history to preview or restore earlier wording. Thinking has its own quiet disclosure and starts collapsed in chat. Continue uses a Play icon and appends to the edited reply.

Next • Check editing on the phone while the laptop has the same message open. Test Retry with a real model after deleting a reply and editing the user prompt. Verify live thought counts, copy, delete, reasoning limits, exact continuation suffix and a clear explanation for unsupported providers. Keep hard stop in reach.

### Characters and card history
<!-- cards | In progress | Blueprint §4, §7 • Pins 36–40, 42–48, 50 -->
Make browsing hundreds of cards as easy as editing one. Offer compact rows, a gallery, favorites, tags and search. Give Edit and Enter room distinct targets. Keep card data separate from local room options. Show the current portrait and let the owner choose from the gallery or upload a replacement.

Today • Library pages hold 24 cards. The editor shows the character name in the header, labels `History` visibly, highlights `Save` as primary only when dirty, and covers V2 and V3 fields across Profile, Greetings, Lore, Creator and Data (where `Card format` now lives). Saved revisions can be restored. JSON and PNG metadata round trips are tested. Advanced structures still use JSON.

Next • Add visual asset editing, CHARX, trash and richer version comparison. Record every save automatically. Use a same-day minor revision and a new major revision on another day while preserving the creator’s own version string. Track imports, user edits and AI drafts separately.

### Personas and lorebooks
<!-- lore | In progress | Blueprint §4, §5.2 • Pins 41–43, 49 -->
A persona describes the person speaking to the character. A lorebook decides what the model should know on this turn. Give personas their own editor and a default selector. Support global, room and chat books with import and export.

Today • **Characters → Personas** lets you choose a default for new chats across devices. **Use here** copies a saved persona onto the current branch. **Reset to You** clears that copy. Changes in the library leave earlier copies intact. Choose where to insert the description, its message role and how many messages follow it. Portraits stay out of model requests. **Characters → Edit → Lore** supports always-on entries, insertion order and placement around the character. **Matching rules** controls case, whole words, how many recent messages to scan and four secondary key conditions. Bloom checks the edited branch and draft, using five messages unless overridden. Inspect shows matching keys and skipped conditions. Regular expressions are treated as literal text.

Next • Verify portrait upload and branch switching on both devices. Build a Lorebooks app with global, room and chat assignments and standalone import and export. Reuse the card rules. Add safe regex matching, recursion, budget, at-depth placement, probability, groups, sticky duration, cooldown and delay. Explain every match and keep timed state branch-local. App-created rules remain planned.

### What goes into a prompt
<!-- prompt | In progress | Blueprint §0.10, §5.2 • Owner decisions on inspection and programmable context -->
Keep the visible conversation and the context sent to the model independently editable. Use SillyTavern as the minimum workflow reference and allow Bloom to go further. Keep ordinary chat simple. Advanced controls should let the owner exclude messages or ranges, substitute text only for the model, insert hidden messages, reorder or pin content, change roles and apply conditional rules. Inspect exactly why a reply received a piece of context. Assemble global and character instructions, positioned lore, character details, persona, a compact app summary, examples, the selected path and post-history instructions. Insert notes and depth lore at their chosen positions.

Today • Labels in the chat identify excluded messages, replacement text and inserted context. Chat menu → Prompt inspector → Edit context searches the selected path. Exclude or re-include a range, replace text or insert one message before or after a turn. Choose its role. Preview the result before saving to this branch. Reset a message from the edited list. The transcript, existing sibling branches and past generations stay unchanged. Lore matching and token estimates use the edited input. The draft preview follows edits to the author’s note, persona and character even when the selected message stays the same. Tap a reply’s tokens to see the original input sent for a recent generation. Expand messages to see instructions, matched lore, notes and dialogue in request order. Bloom reserves reply space, trims older messages and explains omissions. Generated HTML becomes a marker. Saved canvas data stays out of the prompt. Token counts are estimates. Ordinary chat inputs expire on server restart. New comparisons save their inputs with the test. Tool definitions follow model capabilities and count toward the prompt estimate. Tool results must also fit the remaining context before another request.

Next • Add pinning, reordering, role changes for existing messages and conditional rules. Keep edits branch-specific. Compare the breakdown with a real provider on the phone and laptop. Add provider-specific tokenizers and positioned lore. Cap app summaries near 120 tokens. Support time, date and recorded dice rolls alongside character and user macros.

### Long chats and context limits
<!-- context-limits | In progress | Owner decision • Configurable context management -->
Start with Auto checked. Show the effective context limit for the selected model and API. Identify the fallback when the server reports no usable limit. Keep unsent estimates on the device. Uncheck Auto to reveal the manual slider. Reserve space for the reply and warn the user before the next request would lose context. Keep the original conversation intact and respect branch-specific edits. Offer “Summarize first half” as the primary action. Show a single divider for the summarized range. Summarize only the oldest half of eligible dialogue on this branch. Leave character card content, system prompts and other injected instructions alone. If the user does nothing, continue with the sliding window. Never start a summary just because the warning was ignored.

Today • Auto uses the last limit reported for this API and model, including loaded llama-swap models probed through `/running` and `/upstream/<model>/...` without loading unloaded models. Newly swapped llama-swap models update automatically after completing a reply, and learned limits survive refreshes. For an existing connection use Models → APIs → Refresh models. Chat menu → Samplers → Limits labels the 16,384-token fallback and offers a manual context limit, while Reply limit defaults to Auto (omitting max_tokens so the model or API decides) with an optional manual cap. The header estimates input plus any manual reply limit. At 85% the composer shows remaining space. Prompt opens the inspector and Limits opens Generation. Tap Summarize first half here or in Prompt inspector. Review the source messages, generate a preview, edit it and apply or discard. The divider opens summary history and undo. Editing covered dialogue retires the affected summary. Older history still slides if you just send. Bloom keeps drafts that cannot fit and disables Send.

Next • Test long chats with live models on the phone and laptop. Check summary quality, estimated savings, time to first token and cache reuse. Shifting long prompts can still be expensive. Try an oversized paste and review a preview on the other device. Recheck the transcript and sibling after undo. The first version requires the full selected half to fit in one request. Compare chunking, per-message updates, a living story document and memory retrieval as future options.

### Lasting chat and model statistics
<!-- statistics | In progress | Blueprint §4 • Owner extension -->
Keep model and usage history after API changes. The owner also wants model and sampler settings saved. Count each generation once, including continuations. A copied branch costs nothing. Separate visible text estimates, actual prompt usage, generated tokens, first output delay and total time.

Today • Chats → Stats and Models → Stats read persisted generation records. Requested and reported model IDs survive disconnect. Estimates carry a tilde. Missing counts stay unknown. Speed includes prompt time. Aggregate speed uses completed generations. Legacy records are recovered only when unambiguous. New generations store the API type, context size and source, reply limit and translated sampler settings. Choose Generation settings on a run, even after a continuation, disconnect or restart. Older runs may lack settings.

Next • Compare a real provider’s counters with saved runs, including interruption, retry and reconnect. Decide whether to add separate decode-only speed, time charts and per-preset comparisons. Keep historical numbers available without an active API.

## Models and local compute

### APIs, models and complete presets
<!-- models | In progress | Blueprint §0.9, §3.1 • Pins 20, 25–30, 32–33, 53 -->
An API determines the engine. Pick or detect it when configuring the connection. Use one compact model row with Load and Edit. Selecting a model changes the active choice and the next request can load it. Keep comparison and detailed statistics out of those rows.

Today • New connections in **Models → APIs** default to Auto-detect. Existing connections keep their provider until you change it there. Bloom recognizes the standard OpenAI and OpenRouter URLs and remembers each ready llama-swap engine by API and exact model ID. An unidentified model starts with OpenAI-compatible settings. Check the engine in **Samplers → Extras** or pick a provider manually for the connection. Bloom combines reported supported_parameters from the API and the running model. The server filters optional controls against that list and otherwise uses the provider profile. Reply limit stays available for manual capping and defaults to Auto. **Models** and **Switch model** share compact, searchable rows. Ready models come first, then favorites and natural name order. Stars live in Bloom’s SQLite database. Reopen each earlier browser at the same address to merge its old stars once. A later import cannot restore a star the owner removed. Start loads a model and selects it. The square unloads it. An explicit selection survives another device’s swap. Use **Follow loaded model** to resume automatic selection. Tap a name in Models for tuning, named custom models and Stats. Tap a name in Switch model to select it for chat. Custom models share a name, base, system prompt and complete provider-specific tuning across devices. Bloom checks the saved revision before replacing or deleting a preset.

Next • Check Auto-detect on a live mixed-engine llama-swap connection with a loaded model and a cold start. Verify the original phone stars after the server restart. Verify live switching, custom model presets, and model capabilities on llama.cpp, TabbyAPI, vLLM, SGLang, KoboldCpp, Ollama, OpenRouter and OpenAI on the physical phone and laptop. Add a top-level connection action, connection editing, and detection for direct local engines.

### Samplers and templates
<!-- tuning | In progress | Blueprint §3.2 • Pins 19–24, 32–33 -->
Change per-request settings without editing server configuration or reloading a model. Quick tuning starts on the essential controls. Keep the quick sheet to one page. Open as app should reveal five swipeable pages. Filter controls and outgoing settings by the selected API and the exact model’s reported parameters. Keep dialogue out of the visible request preview until the owner asks for it. Keep rows dense, labels readable and the numeric field and reset within reach.

Today • Chat menu → Samplers opens one compact page with collapsible `DRY` and `Reasoning tokens` sections (the latter holding both `Reasoning budget` and `Reasoning message` when supported) plus `Token limits` for context and reply size. Open as app reveals Core, Penalties, Thinking, Extras and JSON. Swipe or tap a tab. Core holds presets and defaults. Depending on the model, tune DRY, XTC, dynamic temperature, sampler order, thinking, template variables, stop strings, prompt reuse, Mirostat, GBNF grammar and provider routing. On vLLM and Custom, import a Jinja file from this device or edit its text. OpenRouter budget zero disables thinking. Neutralize leaves adaptive sampling unset and preserves hidden values. JSON starts with the next chat request’s settings. Include messages adds the current draft and context locally. Image bytes stay out. Titles and summaries use their own prompts without chat templates, custom variables, grammar or stop strings. Model details use the same controls and JSON preview. Custom creates a named model from a base. Preset edits its name and instructions. Use Save to apply changes across the tabs. Quick tuning saves immediately. Ordinary device presets and defaults stay local.

Next • Verify the preview with real models, including template files and routing. The expanded preview matched a captured text request in Firefox using a simulated provider. Add schema constraints, logit bias, banned strings and carefully scoped extra engine flags. Complete custom model profiles separately.

### Sequential model comparison in chat
<!-- compare | In progress | Blueprint §3.3 • Pins 25, 53 -->
Owner revision · Choose multiple models in Switch model, then type in the normal chat. Run the ready local model and its variants first and wait for each new base to load. Use a conversation as a repeatable model test. Compare large lineups sequentially on a local GPU. Browse model replies horizontally at the prompt, keep normal reply actions and choose which answer becomes the next turn’s history. Revisit earlier tests to add candidates, rerun a model with its own settings and inspect the original prompt and sampler settings. Preserve older runs.

Today • Open Chat menu → Switch model or the laptop model button. Check the models and presets you want, or search and select all matches. Tap Done, then type and send in chat. The send button shows the number of destinations. Your selections stay with this chat on this device. For a single model, leave just one checked. There is no separate comparison mode or four-model limit. Bloom sends the draft and optional image to one model at a time, using a shared history that fits the smallest input budget. Each model keeps its own instructions and sampler settings. Tools stay off. Switch chats and start another test while the first runs. On the same endpoint, Bloom finishes the current preset’s repeats and looks for work using the loaded model in either chat before swapping. If the second chat asks for a model that has already unloaded, Bloom may load it again. Waiting for server shows how much of this chat’s batch has finished. Stop affects just that chat. Hard Stop cancels all chats. Other endpoints can run independently. Swipe horizontally under the prompt, use the arrows or jump to a model by name. The first successful answer is active by default. Swiping previews another answer. Use reply picks that branch and model. Your next message uses the currently checked models. Edit a reply or adjust its samplers. In Chat menu → Number of regens, choose 1–100 new replies per model. Each chat starts at 1 and remembers the count on this device. The circular arrow repeats just the displayed model. Regen all uses the distinct models and presets on this comparison, even if you changed the picker. With two models and a count of 3, the ready model finishes three replies before the next runs three. Stop keeps finished replies. Ordinary chat repeats appear as swipes. Send and + Model still run once per destination. Tuning a preview leaves the chat’s selected model alone. The run selector keeps prior attempts. Prompt & settings shows what went into that run. Switch model → Comparison history searches earlier prompts and models. Use + Model on an old test to run only the models you add against its saved input. Your later chat and draft stay in place. Branch here continues from an earlier answer. The later path remains in Branches. New comparison inputs survive restart and tree backup. Earlier results can be recovered where generation records survive, but expired inputs cannot. Bloom warns before rebuilding one.

Next • Check two overlapping tests from the phone and laptop. Check long answers, keyboard, lock, reconnect and cross-device branch choices. Test a loaded base plus its presets, a large cold model and its presets on the real GPU. Compare the saved inputs, settings and timings to provider logs. The simulated queue ran 45 models and added another after restart.

### llama-swap and GPU status
<!-- router | In progress | Blueprint §2.4, §3.1 • Pins 20, 28, 31 • Owner direction -->
A model swap can look like a frozen chat. Put one slim loading or error line above the composer only while needed. Include elapsed time, VRAM, logs and Stop. Give llama-swap its own app for loaded models, live logs, activity and unload.

Today • For a multi-model send, Bloom runs the ready llama-swap model and its selected presets first. It groups the rest by base, requests a warm-up and checks readiness before sending. It allows up to ten minutes per base and retries a failed warm-up once. If a base fails, the other presets for it are skipped and the queue continues. Stop cancels the current wait and remaining work. A process already started by the router may finish loading. **llama-swap** (`src/llamaswap.tsx`, `server/llamaswap.mjs`) is an owner-only runtime console (no AI tools, YAML untouched) bridged server-side to any configured llama-swap connection’s runtime API and `/api/events` SSE stream. Model catalog management (favorites, Start/Stop, per-model Samplers, Custom Models, Stats) lives in **Models**, while **llama-swap** focuses on live runtime details across swipeable **Runtime**, **Logs**, and **Activity** pages: Bloom host GPU VRAM telemetry, currently loaded models with detected engine, TTL, Unload / Unload all, and launch commands with common credentials masked (`cmd` & `proxy`), optional profile switching, live streaming Upstream & Proxy logs with search and auto-follow pause, in-flight request cancellation, and throughput metrics. Above the chat composer, a slim status strip appears only while a llama-swap swap is loading or has errored, showing elapsed time, VRAM, a **Logs** shortcut for the affected connection and separate controls for unloading and stopping a chat request. Clicking the desktop taskbar VRAM readout opens **llama-swap** when configured. Runtime separates ready, loading and unloading models. Unload all requires confirmation and is blocked during active requests. Logs interleave both streams in receipt order. Actions reject stale connection IDs.

Next • Verify cold start, auto-following the loaded model, manual load/unload, launch command inspection, live streaming logs through translucent glass, an out-of-memory error and recovery without losing the user’s message on the physical phone and laptop. Future owner goal: manage llama-swap and TabbyAPI model configs directly inside Bloom once configs live in Bloom’s data folder.

## Living apps and creative tools

### Inline work, Canvas and HTML Vault
<!-- canvas | In progress | Blueprint §0.3, §6 • Pins 4, 9, 16 -->
Let the assistant build small interactive tools on demand without requiring a new menu entry or extension for each task. A one-off menu or game belongs in the message that created it. Expand on demand. Keep Canvas as a history library because the owner later requested a way to recover past work. Promote a reusable creation into an independent app through HTML Vault.

Today • Sandboxed HTML can expand and save state per turn. Canvas lists HTML in the conversation. A fork copies a game save. Complete room history and installable bundles remain open.

Next • Try a generated dice roller. Let code determine the roll, show the result and pass it back to the character once. Test replay and reload without rolling again. Save all canvases with a top-left picker, load, download, delete and Save to Apps. Keep versions, branch-specific snapshots and undo. Vault should handle real single-file and multi-file apps with manifests, guides, icons, assets, JS and WASM. Install and export zip or .bloomapp packages outside the repository.

### Transforming views and the fast helper
<!-- transform | Planned | Blueprint §0.3–4, §6 • Pins 9, 12 • Later owner decisions -->
Let the model build a map, dashboard, visual novel or game using the same general UI tools. Build a view once and patch state, named slots or styling in small updates. Keep the native composer, permissions and Stop available. Drop the dedicated Tavern RPG skin switch.

Today • HTML responses can draw custom interfaces. Live structured patching and a dedicated helper model are still proposals for implementation.

Next • Offer an optional fast UI model so the primary model can stay focused on dialogue. Send the helper only the relevant view and allowed changes. Validate the revision, preserve input focus and roll back a failed patch. Verify that one scene can evolve over ten turns without regenerating its HTML.

### Ask an assistant from any app
<!-- popup-assistant | Planned | Owner decision • Help and actions throughout Bloom -->
Start with a fresh, anonymous assistant that answers directly. Let the user customize its instructions and personality. On first launch, Sakura should use interactive HTML examples to explain how Bloom works and offer to become the side assistant. Only switch after the user accepts. Keep help separate from the story. Load an app’s skill and relevant information as needed. The active character can use the same tools under its own permissions.

Today • Bloom stores individual messages and generation records. Inspect shows the assembled prompt. The pencil saves earlier wording in the message’s version history on this branch. The popup, recent action history and tools for reading and editing selected ranges are planned. Choosing an assistant grants no operator privileges.

Next • Test a settings question without loading the conversation. Ask for recent actions or recent chat context and fetch just the relevant records. From the context warning, open settings or request a branch-specific summary. Preview, apply and undo a change. Reject stale edits. Compare independent per-message summaries with short groups of messages for accuracy, time and cache reuse.

### App actions and permission controls
<!-- actions | Planned | Blueprint §6.2–3 • Owner extension -->
An app can tell the AI what happened. The AI can send an action back and get the result. Let the model invent new interactions within the access the owner gives it. For example, after the user reports a crash, a character could add an error reporter to its game. The next failure could bring back the exact error. Opening a terminal, reading it and typing in it all stay outside ordinary character access.

Today • OpenRoom used this loop for built-in apps. OpenBloom let characters write HTML apps that could report their own events. Bloom A can restore a canvas save when the user reopens it. Sharing a result with a model is a separate planned action. Live app events, source editing and background rules are planned.

Next • Prove a Notes lookup and a two-way canvas interaction. Show what the AI can see and send, and which events can start a turn. Track changes and results in Activity. Test a repeated error, Stop, undo and a branch switch.

### Apps with or without a window
<!-- custom-apps | Planned | Owner exploration • Proposed design -->
Ask a character to build a tool, decide what events matter and define actions the tool understands. A game might report a crash. A journal might check each new message for promises and bring one up on its due date. Either can have a screen, a background routine or both. Bloom controls access to outside data and actions.

Today • OpenRoom’s development tools built apps with predefined actions. In OpenBloom the character itself could write the event logic inside a running HTML app. Bloom A has a sandboxed canvas. The proposed app builder and background routines are still to come.

Next • In Settings → Apps, list every installation, including background and paused tools. Open a tool to see its rules, version, author, access and last run. Pause or remove it there. Try one memory tool across characters with separate data, an override and memory off. Test live updates, a request for more access and rollback.

### What can trigger an app?
<!-- app-boundaries | Planned | Owner question • Proposed access rules -->
Let users and characters invent rules. Choose an event, an optional condition and an effect. A game can report when the party runs out of food. A timer can expire while the app is closed. A phrase in chat can add a note before the next reply. Bloom can often check the condition itself without sending private data to app code. A basic HTML app starts with its own interface, interactions and saved data.

Today • The canvas can reload its own save. The server keeps saves out of chat history responses, Inspect and new model requests. The model sees a canvas marker. Existing saves work without migration. Earlier requests may already have included saved data. Installed rules and sharing results are still planned.

Next • Let a user share a specific result without disclosing the rest of a save. Let the owner see who created a rule, what starts it, what information leaves Bloom and what it can change. Test an app-defined event, a timed reminder and a phrase match with no extra model call. Test edits, branches, two devices, pause and revocation.

### Notes and files
<!-- files | In progress | Blueprint §1, §6.3 -->
Give the owner a phone-friendly Markdown and text workspace. A character can help write a guide or edit a selected file only within an authorized scope. A success message should mean the owner can actually open the saved item.

Today • Room notes are stored in the database. A general file browser, import and export, Markdown preview and verified model edits are pending.

Next • Create a dedicated files area outside the code checkout. Support browse, search, edit and recovery. Read back the saved path, content and byte count before telling either participant a write succeeded.

### Media Studio and the stage
<!-- media | In progress | Blueprint §1, §4, §7 • Pins 44, 46, 50–52 -->
A single gallery should serve chat, cards, wallpaper and ComfyUI. Preserve the original file, thumbnail, prompt and workflow. Let the owner inspect a reaction’s prompt, generate a prompt, preview the loop and press Save. Use natural gallery proportions and explicit sharing.

Today • **Media Studio** (`src/media.tsx`, `server/comfy.mjs`, `server/media.mjs`, `server/stability-matrix.mjs`) connects to a ComfyUI server (e.g. `http://127.0.0.1:8189`), syncs saved workflows from `/api/userdata?dir=workflows` or a local **Stability Matrix** `Data` folder (compiling both UI graphs with ComfyUI subgraphs/bypassed nodes via `/object_info` and pasted/uploaded API or UI JSONs), and auto-maps standard slots (prompt, negative, input images, resolution, seed) plus custom node inputs into a clean phone-first **App View** with named presets and a visual field mapper (**Create**, **Gallery**, **Workflows**, **Queue**). Stability Matrix integration reads `settings.json` (detecting ComfyUI packages), syncs workflows from `Workflows/` and `Packages/*/user/default/workflows/`, and indexes installed models/LoRAs with Civitai sidecar metadata (`*.cm-info.json` / `*.civitai.info`) for 1-tap trigger word pills on Create and the AI `comfy_list_models` tool. Generated images and videos save durably on disk (`<data>/media/`) with HTTP Range playback, natural aspect-ratio masonry gallery, cross-room sharing toggle, wallpaper apply, and gallery/upload input-image pickers. WebSocket `/ws` streams live progress and **Stop** / **Hard Stop** interrupts ComfyUI jobs. Per-profile **ComfyUI tools** (defaulting **On** once ComfyUI, Stability Matrix, or any workflow is configured, with optional **Ask before running** off by default) in **Characters → Edit → Memory** expose `comfy_list_workflows`, `comfy_inspect_workflow`, `comfy_list_models`, `comfy_list_media`, `comfy_import_workflow`, `comfy_configure_ui`, `comfy_send_to_studio` (pre-fills Media Studio’s Create form with an inline **Open in Media Studio** card in chat), `comfy_set_wallpaper` (applies a Gallery image or resets wallpaper), and `comfy_generate` (supports optional `setWallpaper` on completion), rendering inline progress, 1-tap approval cards, and finished images/videos inside chat bubbles with activity recorded in Prompt inspector. Animated reaction stages, local audio and Live2D remain open. Create keeps Generate within reach and pairs width with height. Workflows collapses setup after connection. Open a chat draft directly on Create. Dismissing an older draft keeps newer drafts intact. Review proposed inputs and wallpaper changes before approval. Studio checks room access when reusing an image. Gallery loads 40 items at a time. If Stop arrives during submission, Bloom waits for the job ID and targets that job. A failed cancellation can leave work running on ComfyUI.

Next • Test live image and video generations against `127.0.0.1:8189` (Krea-2 Turbo, MiniMax H3 image/video, style-reference uploads, and live WebSocket progress/Interrupt) from the physical phone and laptop. Add failed-job owner diagnostics sharing, 256 px gallery thumbnails, local audio, keyed reaction video and optional Live2D assets while respecting reduced motion.

## Reliability, power and release

### Jobs, sync and Hard Stop
<!-- jobs | In progress | Blueprint §0.11, §5.1 • Owner request for reconnect recovery -->
A phone lock should never end a server job. Save the prompt and target first, checkpoint text and reasoning even when a burst pauses, and deliver events in order. Preserve each screen’s reading position through keyboard changes. Recover unsent text and one image per chat on this browser. Nothing resends automatically.

Today • The owner saw phone and laptop stream together. Bloom replays missed events or reads a fresh SQLite snapshot after a gap. Stop reply cancels one request or its remaining batch in that chat. Hard Stop cancels running and queued generations across rooms, including titles and summaries. Bloom ignores late output and refreshes open chats even if live updates stall. Restarts mark unfinished jobs interrupted. Retry reuses an unanswered prompt. Continue appends to saved text if the selected API supports text completions. An empty regeneration restores the old branch. Drafts survive reloads and rejected sends. A slow confirmation preserves new typing. Conflicting tabs or unavailable storage trigger a warning.

Next • Scroll up on the phone during a long reply and open the keyboard. Check that the phone keeps its place while the laptop follows new text. Lock the phone mid-reply with a real provider. Verify the laptop keeps streaming, then resume and check the draft, scroll position and Stop before and after output. Add shared media, comparison and operator queues. Reactivity starts off. Allow selected semantic events with a cooldown, reply limit and call budget. Hard Stop cancels active and queued work, then pauses reactions until the owner speaks again.

### Pi and the operator workspace
<!-- operator | Decision | Blueprint §0.11, §6.3 • Later owner restriction -->
Character and Assistant rooms use approved app actions. Exactly one designated Pi power-user profile may eventually operate the selected project workspace and controlled host tools. Ordinary chat menus never include agent mode. The owner may eventually authorize the privileged assistant to edit text across multiple branches. Require a restorable backup of the entire conversation tree before making those changes.

Today • [omp] Pi is a starter with no elevation. Ovis was previously tested on the physical phone and laptop: it is a native Bloom app backed by the local Ovis herdr plugin bridge, with three swipe pages like other Bloom page sections: Workspaces (select a connected device to open its workspaces/panes, device enable/disable, workspace create/rename/close; expanded workspace rows show `tab name • /folder`), Ovis (the active conversation/terminal with prompts, an icon-only send button, an inline expand control inside the prompt box that opens a larger pop-out editor without losing the draft, input and keys; refresh, terminal, and on phones `Close Ovis` unified into a single `40 px` top tab bar with tighter mobile padding/gaps), and Chats (open agent chats grouped by workspace in collapsible dropdown cards like Workspaces, with Herdr status dots; shell panes are excluded; Antigravity weekly/5h colored mini bars beside the heading with a dropdown for Gemini + Claude/GPT limits, plus an on-demand Codex usage dropdown with Refresh). Desktop shows Antigravity `w: x% 5h: y%` in the Ovis window title bar (and phones show it on the right of `.ovisStatus`). Conversation text renders safe Markdown (headings, emphasis, inline/fenced code, lists, blockquotes, tables, links and strikethrough) without raw HTML. The Bloom server reads the local Ovis token from the plugin config (or `OVIS_TOKEN`/`OVIS_URL`) and calls the local or machine-scoped Ovis HTTP API on `127.0.0.1:7317`. Remote agent sends use Ovis `pane/input`; local agent sends use Herdr's `agent.prompt`. It no longer embeds Ovis in an iframe or needs Ovis's certificate or browser login; device and pane selections are local browser preferences. Because Bloom is password-free on the trusted LAN, any Bloom client can operate Ovis panes. Drag the Ovis composer’s top edge up to grow it while the bottom stays fixed. The expand button is also at the top. Arrow keys adjust the focused grip and a double click resets it. If Ovis opens before the native Codex transcript is available, Bloom displays recent marked questions and replies from the pane. This view can be incomplete. Show terminal reveals the original output. A local Codex chat keeps its composer and last structured transcript when a poll returns terminal scrollback at the end of a reply. A missing agent label on the same pane keeps follow-ups on Herdr’s agent prompt route. Terminal view remains available by choice.

Next • Check keyboard clearance and resizing on the phone and laptop. Verify two successive prompts on a live Codex pane after a long reply. The simulated completion check sent the follow-up through the agent with no shell input. Optional follow-ups include queued/held submit and Claude draft guards if direct `agent.prompt` proves insufficient, live event streaming instead of polling, session creation/resume and richer agent metadata. Keep privileged Ovis access on trusted networks and require owner authentication before exposing Bloom beyond the LAN. Require owner authentication before enabling any privileged runtime. Use existing model connections and a workspace selector. Keep raw output in a separate Run Log. Prefer touch dashboards over a phone terminal. Keep operator capabilities out of model-generated views and ordinary character grants.

### Storage, migration and portability
<!-- storage | In progress | Blueprint §4, §7 • Owner release request -->
Keep one lightweight Node server and a durable SQLite database. Store metadata, messages, job records, settings and revisions together. Place full-resolution media, 256 px thumbnails, app bundles, files and Live2D assets in update-safe directories.

Today • Bloom A uses its own data directory and SQLite with write-ahead logging. Some binary assets still live in the database. A staged, explicit OpenBloom profile import preserves local edits. Chats → Stats → Local backups saves a whole tree in the same database, including images, canvas saves, branch settings and generation history. Restore opens a new chat without adding to model usage. A separate copy of the data directory is still needed for disk recovery. A CLI imports Bloom chat exports or a simple message list into an existing room or a new card; images and branches stay out. Complete history migration remains open. Bloom has an independent GitHub repository. Run ./publish-github.sh to check, commit and push release changes on main in one step. Use --dry-run for an offline preview or --committed-only to leave local edits alone. After a connection failure the same command retries the saved commit. Fetch pull requests for local review without changing branches or merging. Keep review files and private assets out of releases.

Next • Index and page large collections at the server. Support media range requests. Test backup and restore, a previewable read-only import, repeated imports and rollback on a disposable copy. Restore a complete tree after a bulk edit and compare every branch, alternative, attachment, context override and generation record. Keep private captures and cards out of releases.

### Delivery order and release checks
<!-- release | Review | Blueprint §7 • Proposed sequence for Bloom A -->
Use the five original phases as a dependency guide. Work already spans several of them. A prototype phase marked complete in the old planner provides no proof about this build.

Today • The blueprint is reconciled. The backend, OS shell and studios are partial. The local build combines reconnect recovery, prompt inspection, model capability filtering, five Samplers pages, a Send preview and branch navigation. The owner confirmed live streaming from either device. Branch settings, local recovery and generation snapshots are in place. Check reading position and drafts through keyboard changes, sleep, Stop and model switching.

Next • Check prompt edits, summary preview and undo, Home scrolling and named branches on physical devices. Verify provider translation and Stop with live APIs. Check named model presets and sequential comparison with live providers. Complete engine-specific controls and the shell. Complete the studios and app bridge. Enable the separate operator only after access controls. Verify a phone PWA before considering an optional Electron package. Review the order here whenever priorities change.
