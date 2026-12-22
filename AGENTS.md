# Bloom A development priorities

For a pull request, use [the fresh-agent guide](docs/PR-GUIDE.md) alongside the handoff. Match the assignment to the current source before editing. Treat the old integration findings as reproduction notes. Keep each PR focused on the assigned behavior and its regression tests.

- Always host Bloom A on the LAN. Both launch commands must start HTTPS on 0.0.0.0 for the phone and laptop without a password during development. Fail clearly if the LAN listener cannot start. Keep the host's loopback address as an additional convenience.
- Design for the phone first. Spend roughly five times as much design, implementation and testing effort on phone use as laptop use. Keep laptop workflows working.
- The owner's two test devices are a phone and a laptop on the LAN. Verify touch gestures, keyboard open and close, safe areas, scrolling long replies, app switching, split view, locking the screen mid-generation, reconnecting and Stop. Check laptop layout and cross-device continuity too.
- Distinguish physical device testing from browser viewport checks. Report anything that could not be verified live.

## Keep the design current

- Read [Bloom A's design](docs/design/language.md) before implementation and check the relevant sections of the menu map, application controls and roadmap. Use the original OpenBloom audit as historical evidence only.
- On every new goal, change or removal, update the design immediately. Identify whether it comes from the original, an owner decision or a proposal. Record the intended behavior, status and what will verify it. Update affected companion docs in the same change.
- Reconcile actual behavior with the design as each change lands. Before reporting completion, record the checks run, remaining gaps and physical-device checks still due. Keep removed and deferred goals visible so a later parity pass cannot silently reintroduce them.

## Planner and feedback

- Before work, read [the project plan](docs/PROJECT-PLAN.md) alongside the design summary. Start with [the contributor handoff](docs/HANDOFF.md) for the current checkpoint and test commands. The original blueprint (`../bloom/PROJECT.md`) and owner pins (`../bloom/UI_COMMENTS.md`) are optional planning references on the original host. A standalone clone includes the reconciled goals and decisions. Avoid reading or reusing the old implementation.
- Run `npm run plan:comments` from this directory to review open feedback in the local installation. This is a read-only listing. Treat feedback as design input, keep private comments out of published files, and preserve unresolved questions for owner review.
- When scope changes, update the relevant plan topic and design summary first. Keep the topic ID in its Markdown comment stable when changing its title, order or status. Preserve original goals and reasons alongside later overrides. Use `npm run build` to regenerate both the app and the complete HTML view. Verify with `npm test` and `CHECK_PLAN=1 npm run test:browser`.
