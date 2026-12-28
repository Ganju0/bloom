# Chat, Studio and Dialogue

## Reading and browsing · 28 December

**Owner decision · Implemented** · Expanded native Glass Chat uses the whole usable phone height. With a single conversation the character and title share a header when space allows. Assistant answers use the available text width in Cards. In Bubbles only the individual messages receive blur. The header arrow returns to the bottom without covering text.

**Chats** lists conversations once. Select a conversation to inspect its tree without moving either chat pane. The chevron opens later messages, the regen count opens unused replies and **Read full message** expands text. Search reaches folded paths. **Jump** opens the chosen turn, including earlier turns. Later paths remain saved. On desktop the options menu can open a split. Use the branch count in Chat to switch quickly between recent endings.

**Study** · [Long replies](../public/long-replies.html) uses synthetic conversations and separate sample controls. Try reading version 17 of 20, then return to the paragraph and unsent draft. The measured transcript height on a 390 × 844 Chromium viewport with one tab grew from 440 px to 628 px at the same text size.

## Reply navigation · 27 December

**Owner direction · Implemented in Bloom B** · Chat shows one reply at a time. Previous and next arrows move through regenerated answers in place. Studio groups answers by prompt so a reader can compare models directly. Dialogue keeps the latest line and the same composer over the room.

### Chat

**Design choice** · Regenerate streams in the message and opens the newest completed answer as a local preview. Long replies follow the bottom until you scroll up. Stop leaves the previous selection in place. With more than one answer the arrows flank a position such as **2 / 4**. Use Left and Right when an arrow has focus. Openings still have their own chooser because unused greetings can come from the character card.

Each preview has its own draft on this device. **Return to branch** restores the original ending and draft, including any messages after the reply. Stepping back onto the original path with an arrow does the same. **Message actions → Use reply** selects an answer without sending. Sending continues from the preview. Live view fields still clear on a path change. The chat composer saves its text and attachment separately.

### Studio

Choose **Chat layout → Studio → Compare models** to prepare the next prompt. To test a saved answer use **Add model** beneath the answer or **Message actions → Compare with another model** from Chat. Staging a model leaves it ready until **Start**. The lineup for new prompts applies only in Studio.

Each prompt has a pair of answers with the model name, output count and speed when available. Studio stacks the pair in narrow panes and aligns them side by side from 440 px. When there are more replies, **Compare against** changes the second answer while the current one stays in place. **Preview** switches the local composer to that answer. The reply count opens searchable history with three-line previews of long answers. **Read full reply** expands an answer. **Model tools** opens the displayed comparison run for prompt inspection, tweaking, rerunning or saving a setup. A comparison rerun uses its own saved choices with tools off. The full tree and continued paths remain available separately.

### Verification

In disposable HTTPS fixtures the BLOOM_B, COMPARE, REGEN, BRANCHES, REPLY_DRAFTS and VIEWS scenarios passed in Chromium, Firefox and WebKit. Checks covered 320–1920 px viewports, keyboard focus after switching replies, a 221-reply history, separate drafts, split chat, preserving a continued path, staged models, reruns and Stop. The keyboard and completion checks were repeated after fixing a race between the job list and the transcript. Node tests cover the original path and clearing stale partial streams from the transcript cache.

Physical touch, the on-screen keyboard, safe areas, sleep during a generation, reconnecting and a phone-to-laptop handoff with a live model remain to be checked.

## Historical brief · Late Night Frequency

Desktop design and test history · 23 December 2026

## Current direction · Named desktops

The owner chose a desktop that people and authorized characters can transform at any time. Save a named configuration, switch to another and restore it. A conversation can use its own environment. The radio show tests whether a local model can compose that desktop. Try saving the entire booth theme as the default, then use it in a different conversation without bringing the booth’s open windows or story progress along. Also try making a utility available across desktops while keeping each story’s data separate. This brief records the earlier Scene experiment. Its implementation instructions below are historical.

Use the existing composer as an independent floating window. Style the taskbar, window chrome and dialogue to match the room. Let the character place several canvases at once, such as a record sleeve and a mixing desk. On mobile a temporary popup returns to the original message on dismissal. Keep the full chat one tap away. The model should also be able to use the same windows for a debugging console and a game.

Bloom starts with auto-colored glass. Rooms inherit Bloom’s defaults and chats inherit the room’s defaults unless overridden. Ask Sakura to choose a palette for the story and use Desktop history to undo it without losing the dialogue. Have the character apply a room-wide change, then choose the story chat alone for the radio booth. Open an ordinary chat in the same room, check that it shows the room default, then reopen the story and verify the booth returns. Try **Reset wallpaper** and **Reset desktop** separately. Verify that the second remains reachable with the taskbar hidden. Neither should erase the story. See `docs/ROADMAP.md` under Named desktop configurations.

## Retired prototype

The owner discarded Neon’s Transcript / Scene switch after the playtest. The dialogue and ordinary chat chrome obscured the subject. Leave the original standalone app and its saves untouched. Use [the current assignment](ROADMAP.md#next-pr) for implementation.

## Later playtest

Ask a local model in Sakura’s room to stage a rainy radio show with another speaker. Keep the subject visible behind dialogue. Let the player inspect a photograph or click a prop without losing the draft. Return to the transcript to verify the true author, selected branch and one copy of each message. Reopen the desktop after restart without repeating the greeting or sending anything. Then try a debugging workspace on the same build. Both should work without adding app-specific code.
