# Interactive desktop · next agent brief

23 December 2026 · Proposed implementation. Read [the owner decisions](design/language.md), [roadmap](ROADMAP.md#next-pr) and [handoff](HANDOFF.md). Use the existing branch or a checkout containing the latest local changes. Check for `server/desktop-appearance.mjs`, `src/desktop-appearance.mjs`, `tests/decoration-tools.test.mjs` and `tests/desktop-appearance.mjs` before coding. These files may still be uncommitted. Never overwrite another agent’s changes or use personal chats as fixtures.

**Status · PR 1 implemented in this checkout.** `server/values.mjs` (`display_values`), `src/decoration-frame.tsx`, `server/index.mjs` (decoration bootstrap), `src/live-view.tsx` (`bind` rendering), `server/app-tools.mjs`, `server/prompt.mjs`, `server/core.mjs`, `server/activity.mjs`, `server/desktop-appearance.mjs` and `server/views.mjs` implement the read-only bindings and model write path. Verified by `node --test tests/shared-values.test.mjs`, `CHECK_VALUES=1 npm run test:browser` and the handoff checks. Live model tool choice, physical phone and laptop checks, screen-reader review and PR 2 remain. Open questions for owner review: value clearing/lifetime, click/touch and automatic delivery to the character, and an explicit room-shared simulation scope. The sections below remain the requirements record.

## What went wrong

In testing, a character displayed dialogue in two places. It patched a native panel while the ornate HTML box still contained the opening line. Another reply claimed to have changed the clock without making any write. The two copies had independent storage. Bloom can now edit the decoration’s source and report actual tool actions, but the model still has to keep those copies synchronized.

**Goal** · Let the author design an interface once. Give the model a small set of named values it can change. A value can be shown wherever the author explicitly binds it. State changes are real server actions. Never infer them from narrative text.

## PR 1 · One value, two displays

1. Start with a disposable chat. Reproduce the current mismatch. Read `server/views.mjs` for branch snapshots and staged writes, `server/desktop-appearance.mjs` for scope and Undo, `server/core.mjs` for dispatch and `server/prompt.mjs` plus `server/app-tools.mjs` for model instructions and schemas. Trace `server/index.mjs`, `src/main.tsx` and `src/live-view.tsx` through to both renderers.
2. Propose a minimal versioned state format. Prefer the existing branch snapshot mechanism where it fits. The state must work with the native panel hidden or absent. Define small named display values and explicit bindings. Allow independent names created by users or models. Avoid two mutable copies. Keep a layout edit separate from a value change.
3. For example, a decoration might contain `<span data-bloom="label">Waiting</span>` and a native text block might reference `label`. A single patch sets `label` to new text. This syntax is illustrative. Start with plain text and numbers. Preserve fallback content when unbound. Use textContent, never HTML interpretation or dynamic script evaluation.
4. Bind the HTML through Bloom’s sandbox boundary. Disclose only the values intended for that surface. Validate frame identity, scope, session and revision. A script in that frame can read anything delivered to it. Keep secrets, hidden prompts and unrelated state out. Preserve the existing inert decoration, taskbar clearance and reduced-motion behavior. A value patch must not replace the iframe, restart animations, overwrite app saves or produce a second chat send.
5. Let the character discover the available keys and update them through the existing tool infrastructure. Describe actual capabilities and limits. Keep prompts compact. A successful state change should report its revision and affected bindings. Distinguish staged changes from committed ones. Acknowledge a missing binding honestly. Keep the existing HTML edit path for structural changes. Leave old unbound HTML alone.
6. **Proposed default pending owner feedback** · Keep presentation at its current chat or room scope. Keep story values on the selected branch, inheriting at a fork and diverging afterward. A new chat starts independent. Permit future room-shared simulation state through an explicit scope. Never silently turn a room theme into shared story progress.

### Acceptance

- One generated turn changes two visible displays. A later turn changes them again. Verify the rendered content, unchanged HTML and iframe identity, one canonical transcript and no extra inference. Repeat with unrelated names in a second workspace. A radio show and a troubleshooting display should use the same implementation.
- Test branch select, regeneration, Stop, failed reply, stale edits, Pause, restart, reconnect and two clients. Another chat, room, old frame or inactive branch must never receive the update. Test literal markup as data. Cover history and restore with the chosen persistence mechanism.
- Keep the draft, composer, normal chat, standalone apps and Canvas working. Use existing mock fixtures first. Run `npm run plan:comments`, `npm run check`, `npm run build` and `npm test`. Add a browser check for the combined result and run the relevant [existing scenarios](HANDOFF.md). Report simulated Firefox, physical phone, laptop and actual model evidence separately. Exercise touch, keyboard, rotation, split view and reload. Keep LAN hosting intact.
- Stop after the working read-only bindings and model write path. Record decisions, open questions and remaining device checks in the design and roadmap.

## PR 2 · Touch and events

Keep decorative HTML passive. A full-screen iframe with pointer events enabled captures touches even over transparent pixels. Prototype bounded interactive regions or separate sandboxed windows. Test tapping a control and dragging a native window through adjacent empty space. Keep taskbar, Stop and recovery reachable. Allow touch and mouse, with keyboard and accessible labels.

Separate local UI effects, scoped state changes, opening a permitted window, filling the native draft and sending an event to the character. Local interactions should work without inference. Default suggested dialogue to the draft until the owner decides otherwise. Where automatic delivery is allowed, require an explicit capability, verify the actual target and deduplicate event IDs across reconnects. Never replay a send on restore. Use the existing app links, queue, Stop and Activity mechanisms where applicable. No permission prompt per ordinary click.

## Later

Let additional Canvas or installed app windows bind selected values independently. Explore the floating native composer, optional choices, window arrangements, theming and an always-reachable transcript. Avoid a dedicated Scene toggle or a second dialogue engine. Keep the original installed visual novel and its saves intact.
