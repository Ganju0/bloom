# Themes

**Settings → Theme → UI scale** adjusts menu text and spacing in this browser from 60% to 150% in 5% steps. Reset returns to 100%. Chat text has a separate setting.

Open **Recents → Themes** on a phone or **Apps → Themes** on a laptop. You can pin it, leave it beside Chat or return through Recents. **Settings → Theme** still controls the device font, interface scale, motion and input zoom, and links to Themes.

[Compare all 40 looks](../public/desktop-styles.html) on the same sample desktop. The full installation also lists the gallery in Project Plan under **Desktop styles - Bloom B.html**.

**Chat menu → Appearance → Framing & text → Text size** sets the reading size for all chats in this browser. Set each phone, tablet or computer separately. Tabs at the same Bloom address share the setting. The message box, sent messages and expanded reasoning follow the reply text. When enabled, **Prevent iOS input zoom** keeps phone input text at least 16 px. Reset returns to the theme’s size. Clearing site data removes the local choice.

## Wallpaper and color

Bloom asks Dark Reader to leave the desktop theme alone. Switching materials keeps the wallpaper. **Automatic accent** uses the host’s color and brightness sample for the displayed wallpaper or portrait. Phone and desktop can have different pictures. The same picture has the same sample on both. Live HTML keeps its authored palette when present. If the host cannot decode an image, Bloom tries the browser, then the original accent or the default. Near-gray manual colors keep the glass neutral. If the built-in screenshot reports a blocked capture, use your device’s screenshot shortcut and **Files → Upload**.

## Try a design

1. Check **This chat** or **Room default**. A fresh window selects the chat if its own theme is showing. Returning to an open window keeps your place.
2. **Library** changes the desktop as soon as you choose a design. Search for a name like Spellbook or a family like Paper. Tap one of the four base styles for a simpler starting point. This clears design CSS and keeps individual surface overrides.
3. **Customize** starts with the taskbar. Choose a part to adjust its material and color. Glass adds blur (0–42 px) and opacity (0–100%). At low opacity, bright artwork can reduce contrast. In native Chat, Appearance edits the pane in Cards and individual messages in Bubbles. Try Paper for Notes and Terminal for the taskbar. The design stays active on the rest of the desktop.
4. **Saved** holds named desktops, history and the default for Bloom. A room or chat can override the default.

| Action | Effect |
| --- | --- |
| Reset this style | Remove your override on the selected part and follow its inherited design. |
| Style only | Apply the saved material, colors, CSS and surface choices to the selected chat or room. Keep the wallpaper, layout, reading settings and current app data. |
| Restore | Recall the desktop, including wallpaper and any saved layout. A character's save holds appearance only. App progress stays separate. |
| Desktop history → Undo | Reverse the latest change in that chat or room. Earlier entries offer Restore. |
| Reset desktop or Use room default | Clear the selected room or chat's desktop override, including its wallpaper and decoration. |

A named desktop saved from the app omits the Themes and Settings windows. Changing a design leaves the current app sessions running. An app used as the desktop still draws its own contents. Theme CSS reaches Bloom’s frames, Chat and Dialogue. For a change inside an HTML or Web App, edit the app itself.

## Let a character handle it

With a live model, try these one at a time.

> Open Themes. Apply Spellbook to this chat and keep the wallpaper.

> Read the current theme CSS. Keep the rules, then make the taskbar dark green with ivory labels and icons. Leave the windows as they are.

> Save this as Night Library. Next time I ask for Night Library, bring back the style only.

The existing **Desktop styling** switch in Settings → AI Access controls these tools. The shared demo uses scripted replies. Choose designs manually there.

| Tool | Use |
| --- | --- |
| `desktop_open` | Request the Themes window by name. |
| `desktop_read` | List designs, materials, available parts, overrides and saved desktop names. Pass `css: true` to fetch the current source and guide. Add `scope: "room"` to read the room version. |
| `desktop_update` | Choose a design by `preset`, a base with `style.material`, or one or more overrides with `style.surfaces`. The default target is the chat. |
| `desktop_config` | Use `save` for a new name, `style` for the look alone and `apply` for the saved appearance. Use the revision from desktop_read to check for another edit. |

## Write CSS

Open **Customize → Theme CSS**. A design's CSS is editable. Add the example below to the existing rules, then select **Apply CSS**. The character tool replaces the entire string in `style.css`, so it should read first if preserving the current rules matters.

```css
.taskbar { background: #102d28; color: #f7f4dc; border-top: 2px solid #c29b50 }
.titlebar, .header {
  background: linear-gradient(100deg, #154233, #1e5c53);
  color: white;
}
.phone .taskbar { border-top-width: 1px }
.desktop .title { font-family: Georgia, serif }
```

**If the taskbar doesn't change**, check Customize for an individual override. Explicit choices win on that part, even over a named theme. Reset just that part, or ask the character to clear that surface with `{"style":{"surfaces":{"taskbar":null}}}`. Overrides inherited from the room need to be reset in the room.

**If a style becomes unreadable**, open Bloom with **?plain=1** added to the address. This pauses theme CSS in that tab. Use **Customize → Theme CSS → Clear CSS** or **Saved → Desktop history**. Reopen the normal address to resume styling. A draft in the CSS box is local until applied.

The editor accepts flat rules for named parts. It supports a phone or desktop prefix, comma lists, up to four nested parts and simple interaction states. Use colors, gradients, type, borders up to 4px, shadows and blur. Ordinary page selectors, external resources, scripts, layout changes and imports are outside the format. The limit is 16 KiB and 128 selectors. Browser support for individual CSS values can vary. The app's editor and Stop controls are excluded from direct styling.

| Area | Examples |
| --- | --- |
| Desktop | `.home`, `.shortcut`, `.icon`, `.taskbar`, `.pins`, `.running`, `.tray`, `.clock`, `.launcher` |
| Windows | `.window`, `.titlebar`, `.title`, `.panel`, `.menu`, `.heading` |
| Chat | `.chat`, `.dialogue`, `.header`, `.speaker`, `.tab`, `.user`, `.assistant`, `.prose`, `.composer`, `.send` |
| Controls | `.button`, `.primary`, `.field`, `.label`, `.link`, `.active` |

The shared authoring rules are in [theme-css.mjs](../server/theme-css.mjs). [theme-library.mjs](../server/theme-library.mjs) contains the same source the editor displays. To refresh the gallery use `STYLE_GALLERY=/tmp/bloom-looks node tests/shell-styles-browser.mjs`, then `node scripts/style-gallery.mjs /tmp/bloom-looks`. The screenshot run uses a temporary room with a synthetic conversation.
