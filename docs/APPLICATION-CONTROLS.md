# How characters should operate Bloom

**Proposal for the next stages.** A character can work with the user in any app, compose a temporary interface for the task, and report what the app actually did. A user can inspect, limit, stop and reverse changes. A new kind of roleplay should work with the same tools as a writing session. There is no separate RPG mode.

## Profile boundary

Reserve future agent mode for one designated Pi power-user profile. Omit it from the ordinary chat menu and app settings. Only a server-side owner assignment can make a profile eligible. A card named Pi, a copied card, a persona or a requested model cannot grant access. The shipped Pi starter has no special access today. Ordinary characters can still use separately approved app actions. This includes requesting a wallpaper change with a preview and reset. In OpenBloom the registry dispatched SET_WALLPAPER to the shell, which restored saved scene state on reload.

## What exists today

In the original fork, app guides and metadata describe available actions. Characters dispatches named actions such as `LIST_CHARACTERS` and stages edits for review. Image Studio inspects saved workflows. The job system distinguishes host operations from actions that need an attached browser. See the fork's [job design](../../OpenRoom/PROJECT.md#81-work-log--durable-server-jobs-html-app-persistence-multi-user-hosting-and-cleanup), [character editor](../../OpenRoom/apps/webuiapps/src/pages/Characters/index.tsx), [Image Studio](../../OpenRoom/apps/webuiapps/src/pages/ImageStudio/index.tsx) and [sandbox bridge](../../OpenRoom/apps/webuiapps/src/lib/sandboxBridge.ts).

Bloom A currently has a human-operated action API, server generation jobs, and a sandboxed HTML canvas with per-turn saves. The model can produce a fenced HTML document and see saved state in later context. The controls described below remain planned. The human API is **not** a model tool list. Visibility in Settings only controls placement.

## A shared contract for apps

- Each app publishes a versioned list of narrowly defined operations. Each operation declares a stable ID, input and result schemas, affected resource, read or write effects, limits, where it runs, and how to undo it. Menus and model tools use the same domain handlers. The model sees only available operations and short instructions, with detailed schemas on demand.
- Address a field by app, resource and stable field name. For example, a draft update identifies a character, its revision and the proposed description. The app validates it and shows the same draft on phone and laptop. The model never has to guess text labels, drive pointer coordinates or replace a user's unsaved typing.
- A server dispatcher binds the call to the current user, device, room, chat, branch, generation and permission grant. It validates inputs and checks permission again before execution. Browser-only actions also target a specific attached view. If that view closes, return an unavailable result or a resumable draft. Never silently target another tab.
- Give calls stable IDs for retry. Record an event with the action, redacted arguments, resource revision, status and result. Distinguish proposed, waiting for approval, running, completed, rejected, failed, cancelled and stale. A completed write returns the new resource ID and revision. Verify it by reading back a summary before reporting success. A staged change is still a draft.
- Return bounded, structured results to the requesting generation. Lists support search and cursors. Large files and images return handles. App output is data and cannot expand a grant. Restrict diagnostics to relevant job IDs, parameters, timings and redacted errors.

## User control

**Settings → App access** manages grants by character and app. Begin with no grants for new capabilities. Allow a read once, for this conversation, or until revoked. Separate read, stage, apply and costly job permissions. Require an explicit preview of the exact resource and changes for sensitive writes. Any change to approved inputs or revision invalidates approval. A downloaded character, generated app or workflow cannot authorize itself.

**Chat → Activity** shows the running action, target, elapsed time, and Cancel. Expand for the proposed diff, result, retry, or undo. Group a chain under its initiating message. Put a ceiling on calls, time, token usage and media jobs per turn. Hard Stop cancels the generation and outstanding actions, invalidates queued follow-ups and prevents automatic resumption. Reconcile any already submitted job that cannot be cancelled. Undo creates a new revision and cannot refund compute.

There is no general shell, arbitrary URL fetch, raw SQL, arbitrary DOM evaluation or direct terminal input in the model interface. Host management and Ovis stay separate. Introduce authenticated identities before enabling privileged actions on the current password-free LAN build.

## First workflows to prove

| User goal | Allowed steps | Evidence of completion |
| --- | --- | --- |
| Help edit a character | Read selected fields, propose changes to description, tags or greetings, show diff, apply on approval | Read-back of saved revision, linked previous version, undo |
| Help with a ComfyUI workflow | Inspect selected graph JSON, describe available inputs, patch named nodes in a draft, validate node types, resources and output limits, preview diff, submit to the configured provider after approval | Job ID, queue status, cancel, redacted diagnostics, stored Album asset ID and thumbnail |
| Debug a failed generation | Read selected job summary and recent app diagnostics, suggest a parameter change, ask before retry | New job linked to original, actual response or failure |
| Play an interactive story | Create a canvas, declare actions and state, present choices, consume a player action, draw a new scene | Saved scene revision, action receipt, branch-specific snapshot that survives reload |

## Transforming the interface

The model can propose a small view tree of approved components, including text, fields, lists, buttons, images, progress, canvas and split views. Actions bind to registered operations with typed arguments. The shell chooses how to lay it out at the available width. A map can sit beside chat on a laptop and open in a draggable sheet on a phone. Preserve input focus, scrolling, drafts and the user's layout when a view updates. Pin, dismiss, restore and Stop stay under user control. Permission prompts and system controls always belong to the shell.

When components are insufficient, the model can create its own sandboxed HTML canvas with drawing and interaction logic. Version the document, its state schema and supported actions. The frame can request a bounded state save or report an event through a validated bridge tied to the specific window and turn. Keep host access behind the dispatcher. Throttle event feedback and require a user gesture or explicit subscription before an event can start another model turn.

An RPG can consist of a character, narrative history, a map and inventory drawn on canvas, and saved world state. A branch forks the exact document and state at that turn. Replaying a prior choice restores its own snapshot without overwriting a sibling. Changing layouts never changes permissions or forces a chat mode.

## Delivery order and release checks

1. Implement the registry and a read-only notes lookup. Check denial, stale IDs, offline views, pagination, cancellation and duplicate requests.
2. Add draft fields and versioned character edits. Test simultaneous edits from both devices, approval expiry, rejected drafts and undo.
3. Add view composition and the canvas action bridge. Test state restoration, screen lock, branch isolation and a generated app attempting an undeclared action.
4. Add ComfyUI graph inspection, validation and approved jobs. Test interrupted requests, job recovery, cancellation, and one persisted asset per submission.
5. Extend the same contract to more apps only after each has documented effects and test coverage. Keep PC management opt-in and separately authorized.

## Constraints recovered from the Bloom blueprint

- Keep inline turn content, reusable apps and transforming views independent. Canvas remembers earlier outputs and offers promotion. HTML Vault installs persistent app bundles outside the repository. A live view receives small state or slot updates and leaves the native composer available.
- An optional secondary model may prepare UI patches. Its inputs contain only the view, task and permitted state. Validate the result against the current revision. It inherits no authority from the primary model or the user.
- Cover readiness, state changes, scoped storage, user actions, semantic events and requested images in the host bridge. Keep reactivity disabled until opted in. Start with the blueprint’s proposed 15-second cooldown and 120-token limit, then test against event storms. Hard Stop pauses it until user input.
- Keep project feedback, uploaded HTML and local reports outside the character tool registry, chat history and model context. Owner review of plan comments is a separate development step.
