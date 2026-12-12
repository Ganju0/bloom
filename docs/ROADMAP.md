# Bloom A development sequence

The [project plan](PROJECT-PLAN.md) is the member of this documentation set displayed in Bloom. Its topics describe what works, why each feature exists and the next check. The [design summary](design/language.md) records the owner’s decisions. The [menu inventory](MENU-PARITY.md) compares the web app. Use the original [Bloom blueprint](../../bloom/PROJECT.md) and [owner annotations](../../bloom/UI_COMMENTS.md) for rationale.

## Suggested next checkpoint

The [prompt inspector](PROJECT-PLAN.md#what-goes-into-a-prompt) now covers drafts and recent generations. Verify the estimates against a live provider and check that the phone and laptop show the same recorded input after a branch change.

Run a real conversation across the phone and laptop. Inspect the prompt, change the model, lock the phone, resume the stream and use Stop. Keep chats, unsent work, model history and active apps intact. Test that pulling chat over Home hides the icons under it and that Recents restores a running app. Review open Project Plan comments before deciding the next implementation slice.

## The five original phases

This is a proposed delivery order for Bloom A. Several phases have partial builds. The status of another implementation cannot establish completion here.

1. **Blueprint and independent foundation.** Keep a single-owner browser OS, independent Node and SQLite code, an explicit migration and private local data. Update the plan when decisions change. Publish the standalone project to a new GitHub repository named bloom. Keep local data outside the initial commit. The phone has Home icons and a separate Recents view. Desktop keeps its full-width launcher and window controls.
2. **Backend.** Complete resumable job events, interruption recovery and a shared cancellation policy. Add endpoint-specific inference translation, runtime router and GPU telemetry, indexed media, thumbnails and safe bundle storage. Verify backup, rollback and read-only migration before moving real data.
3. **Shell, chat and tuning.** Verify the compact phone sheet, independent desktop windows, branch cursors, prompt breakdown and response metadata. Add the five tuning pages, wire preview, complete custom models, a llama-swap app, active load and error strip, and sequential comparison. Keep records after disconnect.
4. **Studios and app control.** Finish cards, personas, scoped lorebooks, notes and files. Connect Canvas history, HTML Vault, app bundles, scene patches, an optional fast UI worker and Media Studio. Use [approved app actions](APPLICATION-CONTROLS.md) for drafts, inspections and ComfyUI jobs. No dedicated RPG mode.
5. **Operator, stage and release.** Reserve elevated operation for one designated Pi profile after owner authentication and network restrictions. Keep the current password-free build unprivileged. Plan the Run Log, scoped workspace, dashboard actions and an authorized Ovis client. Test reaction video, optional Live2D, PWA installation and an optional Electron package. Keep shared media and private room history distinct.
