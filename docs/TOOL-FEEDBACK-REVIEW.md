# Display tool feedback · review for Command Code

## App action receipts · 27 December

**Proposal implemented in B** · A character twice described feeding a fish without calling the app. Open **Chat menu → Activity** and choose **Live apps** to check recent actions. A new **App confirmed** entry shows the declared action name when the app acknowledges the request. **Unconfirmed** means Bloom sent the request for dispatch and could not verify the outcome. Check the app before trying again. Requests rejected before dispatch show no action name. Text alone creates no receipt.

The list keeps its existing 30-action limit across tools. It omits app titles, arguments, results and saves. Older receipts keep their generic descriptions. This change starts no replies and adds no subscriptions.

**Verification** · Five focused Node suites and both type checks passed. The workspace browser test passed on Chromium, Firefox and WebKit with a disposable build. At phone widths it checked three confirmed actions after reload, a 320-pixel layout and no extra model request when reviewing. A simulated Canvas save conflict on desktop displayed **Unconfirmed**. A real phone and laptop check is still due.

## Character access to HTML Apps · 27 December

**Owner direction · Implemented in B** · In Settings → AI Access, turn on **HTML Apps** to let a character read, create and revise apps owned by its room. A direct edit saves a version immediately. A delegated build runs with tools for one target and saves at the end of the build. No host commands, host files or general Pi tasks come with this switch. The chat model can use `pi_list_webapps`, `pi_read_webapp`, `pi_edit_webapp` and `pi_build_webapp`. The prompt inspector, request preview, token estimate and next-reply list use the same grants. Chat activity separates HTML Apps from host and general Pi actions.

**Broad access** · **Pi Agent & shell** gives the character `pi_bash`, `pi_read`, `pi_write`, `pi_edit` and `pi_task`. General Pi can work across rooms, including apps, files and notes, even when the room’s direct HTML Apps switch is off. A regression test caught a mismatched database argument that prevented `pi_task` from starting. The corrected command records the originating room. The existing **Enable tools and shell** and **Restrict access** shortcuts change both grants. Standalone Pi and the installed app editor have their own controls. Chat Canvas tools appear when a Canvas exists on this branch. Canvas Pause blocks those tools and HTML Apps.

**Revocation** · Turning a grant off removes its tools from subsequent rounds and blocks calls already requested by the model. Revoking during a matching operation stops that reply and cancels the operation, including any staged app build. Turning access back on applies to the next reply. A completed save, a host write already in progress or a detached background command can outlive Stop.

**Upgrade** · Back up the database before upgrading. Reload each browser before using Settings. Version 5 copies the previous combined choice to both switches for versions 1–4. The earlier unnumbered builder and later host switch used the same field. For an unnumbered database Bloom keeps the builder choice and leaves host access off because that field alone cannot establish consent. New rooms and imported characters start with both off.

**Verification** · Both TypeScript checks and ten focused Node suites passed on disposable data. The character permission and database tests cover separate and combined access, unsupported models, unavailable calls, room boundaries, import, Pause, restart, revocation during inference and cancellation during both kinds of delegation. Chromium, Firefox and WebKit exercised ACTIVITY, APPS and PI. Phone touch emulation checked the permission rows at 320, 360, 390 and 412 pixels. The new shortcut check first timed out in Firefox during tab motion. Checking it on the initial Settings page passed in all three engines. Physical touch, keyboard, lock and reconnect during a delegated build still need a phone and laptop pass.

## Earlier review

23 December 2026 · Observations and proposed work. This review leaves the running app and saved conversations unchanged. Read [the handoff](HANDOFF.md) and [shared display values](APPLICATION-CONTROLS.md#shared-display-values) first.

**Status · 23 December follow-up** · Recommendations 1–4 are implemented (effective reads/targets, structured failures, budget/final-pass notices, branch-scoped last outcomes and timing aggregation). The diagnostic script now shows resolved effective displays, structured error fields, budget warnings and the final-pass notice. Visual verification, the inert-decoration tap boundary and PR 2 remain proposals or follow-ups.

## Reproduce offline

Run `node scripts/check-display-feedback.mjs` with Bloom’s Node version. It uses `tests/app-fixture.mjs`, a disposable SQLite database and simulated provider requests. The output is a diagnostic snapshot. It should change as these issues are fixed.

- `view_read` retains authored defaults “Standby” and 5. Its `effective` fields and `values_read` targets resolve to “Running” and 63. The sample reports visibility as unknown.
- A 201-character label rejects the entire patch. The same reply receives `invalid_values`, key, length, limit, revision and `changed: false`. The next turn can see a compact blocked outcome on the selected path. Raw failed arguments and exact errors stay out of subsequent prompts.
- At the default budget the last result warns that the next pass has no tools. A final instruction reminds the model about unfinished work. Empty final replies still discard staged panel and value edits. Desktop styling has separate immediate history.
- Server-side targets describe bindings. Hidden, scrolled or covered panels still require device checks.

## When the desktop stays open and chat closes

The standard browser example binds the same meter value in two places. That can mask a missing desktop target. In a disposable Firefox test at 1908 × 1142, bind three text fields in the decoration and put two meters only in the native panel. Set both numbers. Use **Toggle chat** on the taskbar. The panel and its progress elements leave the DOM while the three text fields remain. Reopen chat and both progress elements return with their saved values. This was a scripted reproduction. The owner screenshot independently shows text with no meters or choices.

See `src/main.tsx` for the desktop chat mount condition and `src/chat.tsx` for the panel inside it. The decoration frame is inert. A label that looks like a button there cannot receive a tap. Tell the model where a value has a target and whether that target supports interaction.

**Visual verification proposal** · Ask the originating client for a small report keyed to the current chat, branch and revision. Distinguish missing binding, unmounted panel, outside viewport and unknown. Geometry alone cannot prove readability. Test a phone and laptop viewing the same branch with different layouts and reject stale replies. Consider optional one-frame inspection by a vision-capable model under a revocable session grant. Limit it to an isolated Bloom surface, omit private inputs and other panes, and decline if isolation cannot be ensured. Check revocation, retention and the destination before sending. The existing user-operated screenshot action saves to Files and gives the model no automatic feed.

## Original recommendations · historical rationale

1. **Return effective state in a single read.** Keep authored fallbacks distinct. Include the current panel revision, values revision, resolved text or clamped meter, and target names for each binding. Reuse the renderer’s conversion rules. Resolve against staged data inside a turn. Include pending, saved, unbound and invalid states. Keep device visibility unknown unless a current client acknowledged it. Preserve both Pause gates, branch selection, tool eligibility and disclosure limits.
2. **Give actionable failures and a finish signal.** On a rejected patch, return a stable error code, invalid key, actual length or type, limit, current revision and whether anything changed. Report all bad fields within a bounded response. Add rounds and calls remaining, including a warning when the next pass is final. Tell the model what is still pending or failed before final prose. Piggyback on existing results. Avoid an extra model invocation on every turn, automatic retries or silently increasing limits.
3. **Remember outcomes across turns.** Keep short, server-generated records for recently relevant actions on the selected path. Include failures that a retry of the same request should know about. Expose the last outcome and current revisions concisely or allow a scoped lookup. Keep stale branch results, raw tool arguments, arbitrary error text, hidden reasoning, HTML, credentials and unrelated app content out of later prompts. Track successful writes separately from blocked calls. Never count a blocked attempt as a successful change. Distinguish staged actions from their final commit or discard in Activity.
4. **Measure where the time goes.** Time each provider round and tool dispatch separately. In `server/core.mjs`, `sumUsage` currently adds token counters across calls but keeps the latest reported timings. Do not compare total output against only the final pass’s completion time. Compare a small display change and a full layout edit, recording total elapsed time, requests, output and repeated reads. Use direct tools for small changes. Trial a delegated worker later for substantial HTML generation or debugging where isolation can offset the extra inference.

## Regression targets

Extend `tests/shared-values.test.mjs` and `tests/activity.test.mjs`. Exercise stale revision, too-long text, a mixed valid and invalid patch, helper edits, numeric meter fallback and clamping, unbound names, changing both surfaces in one reply, the final allowed call, empty final output, Stop, Pause, reload, retry and switching branches. Compare tool-reported effective content against `CHECK_VALUES=1 npm run test:browser` on phone and desktop widths. Keep the existing privacy and rollback assertions. Record real-model and physical-device checks separately.
