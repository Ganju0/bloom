# Late Night Frequency

Desktop design and test history · 23 December 2026

## Current direction · Named desktops

The owner chose a desktop that people and authorized characters can transform at any time. Save a named configuration, switch to another and restore it. A conversation can use its own environment. The radio show tests whether a local model can compose that desktop. Try saving the entire booth theme as the default, then use it in a different conversation without bringing the booth’s open windows or story progress along. Also try making a utility available across desktops while keeping each story’s data separate. This brief records the earlier Scene experiment. Its implementation instructions below are historical.

Use the existing composer as an independent floating window. Style the taskbar, window chrome and dialogue to match the room. Let the character place several canvases at once, such as a record sleeve and a mixing desk. On mobile a temporary popup returns to the original message on dismissal. Keep the full chat one tap away. The model should also be able to use the same windows for a debugging console and a game.

Bloom starts with auto-colored glass. Rooms inherit Bloom’s defaults and chats inherit the room’s defaults unless overridden. Ask Sakura to choose a palette for the story and use Desktop history to undo it without losing the dialogue. Have the character apply a room-wide change, then choose the story chat alone for the radio booth. Open an ordinary chat in the same room, check that it shows the room default, then reopen the story and verify the booth returns. Try **Reset wallpaper** and **Reset desktop** separately. Verify that the second remains reachable with the taskbar hidden. Neither should erase the story. See `docs/ROADMAP.md` under Named desktop configurations.

## Retired prototype

The owner discarded Neon’s Transcript / Scene switch after the playtest. The dialogue and ordinary chat chrome obscured the subject. Leave the original standalone app and its saves untouched. Use [the current assignment](ROADMAP.md#next-pr) for implementation.

## Later playtest

Ask a local model in Sakura’s room to stage a rainy radio show with another speaker. Keep the subject visible behind dialogue. Let the player inspect a photograph or click a prop without losing the draft. Return to the transcript to verify the true author, selected branch and one copy of each message. Reopen the desktop after restart without repeating the greeting or sending anything. Then try a debugging workspace on the same build. Both should work without adding app-specific code.
