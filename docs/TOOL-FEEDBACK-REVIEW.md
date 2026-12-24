# Display tool feedback · review for Command Code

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
