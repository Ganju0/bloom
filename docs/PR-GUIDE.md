# Bloom PR assignments

22 December 2026 · Assignments A–E are complete in this review. Use the checks below to verify a change or reproduce a regression. Check the actual base of your branch. The [audit](INTEGRATION-FINDINGS.md) describes an older revision. The [repair queue](ROADMAP.md#repair-queue) tracks current status.

## Prompt for a fresh agent

Copy the paragraph below and replace **A** with one assignment letter. Give each agent its own branch and checkout.

> Work on assignment **A** in `docs/PR-GUIDE.md` in the Bloom repository. Read `AGENTS.md` and `docs/HANDOFF.md`, then follow the guide and linked design for your assignment. Start from the current main branch and check for overlapping work. Reproduce the problem on this revision with disposable data. If it has already been fixed, show the evidence and identify any missing regression coverage. Otherwise write the failing test, implement the smallest complete fix, update the relevant plan and design, rebuild and verify. Prepare one focused PR with before/after evidence, exact checks and remaining device or provider gaps. Leave unrelated work untouched. Do not merge, push to main or run the publisher in push mode.

## Assignments and merge order

| Assignment | Goal | Coordination |
| --- | --- | --- |
| A · F-02 | Make Pause effective for built-in tools | Fixed in this checkout. Verify the regression and browser checks on the target branch. |
| B · F-08 | Preserve a CHARX main icon | Fixed in this checkout. Verify the regression on the target branch before assigning. |
| C · F-06 | Stabilize the Live view phone regression | Fixed in this checkout. Verify touch and mouse coverage before assigning. |
| D · F-09 and F-10 | Correct diagnostic requests and disclosure scope | Fixed in this checkout. Verify diagnostics and activity regressions on the target branch. |
| E · F-11 | Report actual tool activity | Fixed in this checkout. Verify successful effects and restart, including model tasks and app shares. |

For a regression, reproduce it on the target branch first. Merge ready independent fixes individually. Rebase the remaining branches and regenerate the build after resolving source conflicts. All branches may touch shared plan documents and generated files. Preserve unrelated edits and stable plan IDs. Do not accept an entire generated bundle from one side of a conflict.

## Shared setup and completion

Bloom is a single-owner browser desktop for phone and laptop. A room contains private character data. Chats have branches. A generation can outlive a browser tab. Server checks must survive a second client, a restart and stale UI state.

1. Verify the checkout with `git status -sb` and `git log -1 --oneline`. Compare with current upstream when accessible. Report the local revision if offline. Use Node 22.13+ and OpenSSL. On a clean clone run `npm install` and `npx playwright install firefox` if needed.
2. Run `npm run plan:comments`. Read [the design](design/language.md), [plan](PROJECT-PLAN.md), [menu inventory](MENU-PARITY.md) and [application controls](APPLICATION-CONTROLS.md) for the relevant area. Use the finding ID in the [audit](INTEGRATION-FINDINGS.md) to locate the original evidence. Confirm paths and functions in the current source. Keep private feedback and local captures out of the PR.
3. Use the fixtures and mock providers. Browser scenarios use temporary data. For a separate manual test instance, use `BLOOM_A_DATA="$(mktemp -d)" PORT=3004 ./start.sh` on the trusted LAN. Preserve the existing HTTPS, LAN and development login behavior. Leave the owner's running instance and data alone.
4. Update the matching plan topic, design and affected companion notes. Mark a repair complete only with evidence. Keep the audit as the historical record. Run the checks below and the assignment's targeted checks. Each browser flag needs its own invocation. Rebuild before testing the browser.

```sh
npm run build
npm run check
npm test
CHECK_PLAN=1 npm run test:browser
git diff --check
```

If a test file fails without details, rerun it with `node --test --experimental-test-isolation=none tests/canvas-vault.test.mjs` or the relevant filename. The handoff sandbox denied one loopback listener with EPERM. Report actual failures in your environment. Keep all assertions enabled.

5. Include the failing case, the fix, proof of the changed behavior, exact test results and any unresolved risks. Separate simulated, physical phone, physical laptop and live provider checks. Use synthetic examples. Flag database changes and rollback limitations. Check the diff for secrets, personal cards, reports or local data.

## A · Enforce Pause across devices

**Already covered by App chat.** Preserve the one-reply checks in `server/vault-chat.mjs`, queued cancellation in `server/core.mjs` and independent Stop. Test `tests/vault-chat.test.mjs` and `tests/swap-queue.test.mjs` when integrating A. This covers the new standalone chat path only. Other built-ins and inline Canvas still need the audit.

**Reproduce.** Use the Notes probe in [the audit brief](INTEGRATION-AUDIT.md) and `tests/app-fixture.mjs`. Grant a note, verify the provider can request it, pause Notes on the other client and repeat. Capture both the advertised tools and the executed result. The old bug persists a flag while the provider still has access.

The 22 December mock probe returned `paused=true`, `preview=true`, `offered=true` and `received=true` while paused. Keep the first value true and make the other three false. The granted and resumed controls must still succeed. Explicit revocation already blocked the read.

**Work.** Trace `appPause` in `server/core.mjs`, the six built-in IDs in `server/installed-apps.mjs`, `promptTools` in `server/prompt.mjs`, the client preview in `src/sampler-controls.tsx` and the tool dispatch and commit sites. Share the paused-state check. Cover Notes, memory, character edits, Live views including the helper, Media Studio and Canvas result handoff. Canvas uses a reviewed action outside ordinary tool calls. Keep ordinary chat, manual edits and saved work usable.

**Acceptance.** While paused, omit affected capabilities in preview and actual requests. Refuse stale, forged or queued actions. Recheck work at the last point before a read, write or dispatch. Proposed boundary for work in flight is to block remaining effects and late commits where possible, while acknowledging anything already sent externally. Do not claim that Pause recalls sent data. Test each built-in, restart, a second client, queueing, Pause during a call, Resume with the grant intact and Resume after an explicit revoke. A one-use grant must not be consumed by a blocked action.

Run `node --test tests/installed-apps.test.mjs tests/access.test.mjs tests/activity.test.mjs tests/views.test.mjs tests/memory.test.mjs tests/character-edits.test.mjs`. Exercise the affected Media Studio and Canvas tests. Run browser flags `CHECK_APPS`, `CHECK_ACCESS` and `CHECK_ACTIVITY`, each set to 1. Keep rule automation and the extension runtime out of this PR.

## B · Preserve CHARX artwork

Round-trip a synthetic V3 card with a `ccdefault:` main icon and a second remote asset through `writeCharx` in `server/charx.mjs`. The first export has no uploaded portrait. Both assets must survive. Repeat with a portrait and verify a single embedded replacement, the other asset and its metadata. Keep embedded-file validation and archive size limits. Never download the remote fixture. Run `node --test tests/charx.test.mjs` and `CHECK_CHARX=1 npm run test:browser`.

## C · Make the phone helper test trustworthy

Trace `field.focus()` and the scroll measurement around the one-control update in `tests/views.mjs`. Record whether movement precedes the response. Wait for focus-driven layout to settle before positioning the scroller. Keep the same scroll, focus, draft, pointer, privacy and element identity assertions. Avoid fixed sleeps or looser tolerances. Change the app only if the trace proves an actual regression. Run `node --test tests/views.test.mjs`, repeat `CHECK_VIEWS=1 npm run test:browser` three times and run `CHECK_VIEWS=1 VIEW_MOUSE=1 npm run test:browser`.

## D · Correct job diagnostics

Inspect the explanation call in `server/core.mjs` and payload assembly in `server/inference.mjs`. Capture a mock provider request and verify 450 maximum output tokens, temperature 0.2, the two intended messages, no tools and no private paths or credentials. In `server/diagnostics.mjs` and the settings action scope disclosure history to the requested room before applying the limit. Check two rooms and stale selections. Verify the Job diagnostics label and filter in `src/activity.tsx` and the correct room in `src/notes-access.tsx`. Preserve explicit one-job approval. Run `node --test tests/diagnostics.test.mjs tests/activity.test.mjs` and browser flags `CHECK_DIAGNOSTICS` and `CHECK_ACTIVITY`.

## E · Make Last run accurate

App chat records Canvas activity and the Notes timestamp fallback now filters to Notes reads and lists. Trace the remaining successful tool effects to `server/installed-apps.mjs`. Use existing redacted activity and the built-in mapping from A. Verify all six timestamps independently after restart. Preview, viewing settings, failed permission checks and paused or cancelled actions must not appear as successful runs. Verify that the UI discloses no input or result contents. Run `node --test tests/installed-apps.test.mjs tests/activity.test.mjs` and browser flags `CHECK_APPS` and `CHECK_ACTIVITY`.

## After these repairs

Event rules and local Ask are in place. Verify them with two devices before adding automation. Group rooms, shared worlds, alternative chat interfaces, Pi and Aider are design directions. Keep them out of repair PRs. Before adding extension behavior, use the [integration review](CHAT-EXTENSIONS.md) to plan one behavior-preserving change to request preparation and compare real outgoing mock payloads for send, regenerate and comparison.
