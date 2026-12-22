# Chat extensions in Bloom

Architecture review · 21 December 2026 · Proposed design

**Keep one conversation service.** Start with the existing chat for reading and comparing replies. Give each extension a management page. Let a different chat app present that same conversation later. A new way of choosing a temperature should take one small change to the generation request, with no new chat implementation.

## What the user would see

Imagine asking Bloom, “For the next three rounds, compare my usual settings with a random temperature between 0.6 and 0.9. Leave everything else alone.”

1. Bloom previews two setups on the same turn. The preview says six replies will run and identifies the model, changed field and range. Nothing runs until the user starts it.
2. Standard chat shows the two sets of answers using its existing comparison controls. Each answer shows its actual temperature in Prompt & settings. Inspect explains which extension set it and what it replaced.
3. The user can continue from a reply without adopting its settings. **Use on this branch** would keep the behavior for future turns. Disabling it leaves previous replies and their records intact.
4. One **Extensions** entry in chat shows what affects this branch. Settings → Apps remains the installation-wide inventory. An extension page defaults to a description, scope, access, on/off control and last effect. Open a dedicated sandboxed HTML interface for richer controls. A broken or closed page cannot prevent disabling the extension.

These UI choices are proposals. A single list keeps the phone menu small. A separate chat app makes sense when the interaction itself changes, such as a fullscreen story told through a map.

## What already works

| Area | Existing implementation | Gap |
| --- | --- | --- |
| Chat and comparison | [Client requests](../src/main.tsx) submit ordinary turns and comparisons separately. [Chat](../src/chat.tsx) renders persistent alternatives. | Give both paths the same description of what changes for a run. |
| Prompt | [Prompt assembly](../server/prompt.mjs) combines tagged sources, examples, lore, conditional rules, edits and token budgets. | Allow a bounded change before the final budget check. Preserve source attribution. |
| Tuning | [Core](../server/core.mjs) resolves profiles and checks settings again after model loading. [Provider definitions](../server/providers.mjs) describe supported fields. | Resolve any extension changes on a copy, validate the final settings and show which changes won. |
| Comparison | [Comparison storage](../server/comparisons.mjs) keeps a frozen common prompt and assigns seeds by round before queue reordering. Model instructions and author’s notes can vary. | An arbitrary history selection or new summary needs its own recoverable prompt. Today Inspect reconstructs the variant from that common prompt. |
| Apps | [Installed apps](../server/installed-apps.mjs) stores descriptions and flags. [Canvas](../src/canvas.tsx) runs sandboxed HTML. | Installing a description cannot register executable behavior. A page may close or sleep while the server continues generating. |

**Evidence.** A disposable database and mock provider ran two variants of one model at temperatures 0.5 and 1.1 for three rounds. All six requests carried identical messages. Each pair had one seed. After reopening the database, all six prompts could be inspected and each job retained its temperature and seed. This verifies the existing comparison backend only. It does not test an extension, the UI or model quality.

## Where the code could get tangled

The risky spot is [core.mjs](../server/core.mjs). Model resolution, comparison setup, queueing, generation, tool dispatch and persistence meet there. Some paths prepare a prompt before execution. Ordinary sends assemble it during generation. A random operation inserted independently in preview, comparison and dispatch could run three times with three different results.

Extract one shared step for preparing a turn. Feed it the permitted history, generation settings and approved changes. Return the exact prompt, validated settings and a record of the changes. Use that result for inspection and execution. Keep the queue, network calls and writes outside this step. Preserve existing behavior with extensions off. Leave unrelated systems alone.

| Who owns it | Responsibility |
| --- | --- |
| Bloom | Select visible inputs, enforce permissions, order changes, check token and sampler limits, schedule work, handle Stop and save the result. |
| Extension | Describe when it applies and propose a small change to permitted inputs. Start with named operations such as picking a number in a range or inserting an approved example. |
| HTML or web app | Explain, configure and preview that behavior. A complex editor can live outside the main client. It uses the same approved operations as the assistant and standard controls. |

For the first version, reject two extensions changing the same setting and name both. Keep the order of prompt insertions visible. Avoid arbitrary server scripts. Add an isolated worker only when a real example cannot be expressed with the supported operations.

## What to build and where to stop

1. **Repair and isolate.** Address the [repair queue](ROADMAP.md#repair-queue), especially server enforcement of Pause. Test identical outgoing requests with extensions disabled across send, regenerate and compare. Keep auxiliary jobs such as titles and summaries outside the first experiment.
2. **One sampler change.** Use a versioned description and one host-rendered page for the temperature example. Resolve one draw per intended run before dispatch. Store the version, scope, chosen value and final parameters with that run. Reopening Inspect or retrying delivery must reuse the draw. A deliberate new round can draw again. Keep the provider seed shared between variants where supported. Do not promise identical output from a provider.
3. **One context change.** Compare the ordinary prompt against one with an extra approved dialogue example. Freeze the same starting history, apply the change to one variant and check its budget. Reuse the shared snapshot where possible. Save the differing input so Inspect and restore work after the extension changes or is removed. Verify that an old app cannot bring a hidden message into a newcomer’s prompt.
4. **Only then try composition.** Have the assistant translate a request into those same operations, show the proposed changes and try a custom HTML editor. Test independent installation, rollback and revocation. Treat director calls, persistent simulations and third-party execution as later work with separate budgets and permissions.

Randomness has different lifetimes. A randomized sampler belongs to a generation. A roll that already happened in a story belongs to that event on its branch. Record the latter once and reuse it when rendering or rebuilding context. A provider seed controls neither lifecycle by itself.

**Decision point.** After the first two examples, try adding another supported sampler through configuration alone. If it needs edits to the composer, queue, comparison display and provider code, revisit the shared step before adding more features.
