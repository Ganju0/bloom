# Remote assignment · Use chat while the desktop stays visible

Looking for the integrated agent? Use the separate [Pi Agent assignment](PI-AGENT.md) instead. Each brief covers one independently reviewable milestone.

**Proposed implementation assignment.** Use this brief when the owner assigns it. The shorter [verification prompt](PR-GUIDE.md#prompt-for-a-fresh-agent) is for an audit alone. This assignment covers the existing [chat presentation goal](PROJECT-PLAN.md#chat-on-the-desktop). It does not authorize new model permissions, automatic events or general interaction inside wallpaper HTML.

## Paste this into the coding agent

> Implement the complete desktop chat milestone in docs/REMOTE-AGENT.md on a fresh branch from the supplied Bloom revision. Work through the acceptance tests, fix failures and return one reviewable change. Use synthetic data and the existing simulated provider. You can decide reversible implementation details within the brief. Keep going when a physical device or live model is unavailable and list those checks separately. Do not publish, merge, deploy or use real credentials. If interrupted, leave a concise checkpoint with the next failing check and exact command.

## What the user should be able to do

Keep an illustrated desktop or a workspace in view while reading a short reply, picking a suggestion and typing into Bloom's existing composer. Open the full transcript to review or edit a message, then return without losing the draft, selected branch or artwork. The same system must work with no generated HTML. A radio booth and a project dashboard are **test data only**.

Read `AGENTS.md`, the opening checkpoint of [HANDOFF](HANDOFF.md), the [design](design/language.md), plan topic `chat-presentation` and [desktop brief](INTERACTIVE-DESKTOP.md). Use the menu and application controls documents for affected behavior. No sibling repository, personal screenshot, previous agent conversation or model key is needed. If the branch already implements a step, verify and improve it rather than duplicating it.

## Work in order

1. **Capture the gap.** Extend `tests/shared-values.mjs` with a separate fixture. Bind text to a desktop decoration, put a meter and choices only in the native Live view, then update both through simulated tools. Exercise desktop Toggle chat and the phone sheet. Check which targets are present and visible, then restore the transcript. Keep the original shared-binding case. Record the baseline without freezing the current disappearance as a permanent requirement.
2. **Separate composing from reading history.** Start with `src/main.tsx`, `src/chat.tsx` and `src/drafts.ts`. Provide a compact, discoverable way to keep the real composer and latest assistant text on the desktop without the full transcript. Allow returning to both the full chat and an unobstructed desktop. Preserve existing default layouts. Reuse the same draft, model selection, attachment, streaming, Stop, send and history paths. No duplicate input state, second conversation or new chat engine. Reuse native controls and styling. Keep history and recovery one action away.
3. **Keep native information usable.** Render existing bound meters and choices in the compact presentation when present, without showing the whole panel over the artwork. Reuse `src/live-view.tsx` and the existing append-to-draft action. Respect Hide on this device. Long content and many choices must remain reachable. A choice preserves existing text and sends nothing until the user submits. Keep the decorative frame inert. Do not infer buttons from arbitrary text or make the entire wallpaper clickable.
4. **Exercise the complete loop.** Run the scripted interaction in two unrelated fixtures. Check phone portrait at 320 and 390 px, short landscape, and laptop at 1280 px or wider. Check sheet movement, keyboard focus, long replies, touch, mouse and keyboard activation, and the taskbar. Inspect screenshots or recordings for clipping and overlap. Confirm an active stream survives switching presentation and Stop still works. Switch chats and branches, test a reference pane and reload. Verify one user action produces one message in the intended chat, with no replay or cross-chat draft leakage. Fix regressions before moving on.

Keep existing access checks, Pause, history, Undo and reset behavior. Do not add a Scene mode, genre presets, an extra model call, screen capture for characters, new value lifetime rules or cross-room sharing. Automatic delivery and arbitrary desktop touch targets remain open decisions. If one becomes necessary, finish the independent parts and explain the smallest unresolved choice.

## Run from the repository root

Use Node 22.13+, npm, Git, OpenSSL and Playwright Firefox. On a clean Linux runner with permission to install OS libraries, use `npx playwright install --with-deps firefox` in place of the Firefox install below. A pre-provisioned runner can skip installation. The test harness creates disposable data and intercepts browser requests. It does not need the owner's server. Never expose an unauthenticated preview publicly.

```sh
git status -sb
git log -1 --oneline
npm install --no-package-lock --no-audit --no-fund
npx playwright install firefox
npm run plan:comments
npm run build
node scripts/check-display-feedback.mjs
```

While iterating, run just the affected scenario after rebuilding. Before delivery run this block in Bash. Each browser scenario needs a separate process. Retain synthetic evidence outside the repository.

```bash
set -e
npm run build
npm run check
npm test
evidence=$(mktemp -d)
echo "Evidence in $evidence"
for scenario in VALUES COMPOSER RECOVERY DESKTOP_APPEARANCE VIEWS PLAN; do
  env "CHECK_${scenario}=1" SHOTS="$evidence/$scenario" npm run test:browser
done
git diff --check
git status -sb
```

For video, add `RECORD_VIDEO=1` to a browser invocation. If recording is unavailable, keep screenshots and verify the interaction assertions. If installation is blocked, report the missing dependency and complete available checks. Never weaken tests to get a pass. Browser mocks cannot establish that a real model picks the right tool or a real phone keyboard behaves correctly.

## Finish line

- A reviewer can repeat the entire interaction from a clean checkout using the commands above. Include regression assertions for visibility, draft preservation, choice activation, single delivery, Stop and navigation. Include before and after evidence if the review environment supports attachments.
- Update the existing plan topic without changing its ID, the design, affected controls and handoff. Rebuild and include generated outputs. Keep package caches, screenshots, recordings, reports and personal data out of Git.
- Return a PR-ready branch or patch with changed behavior, test results, remaining risks and a short phone and laptop checklist. End after this milestone. Do not silently advance into unrelated roadmap work.
