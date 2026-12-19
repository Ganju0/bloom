# Bloom Independent UI/UX & Design Systems Audit

**Audit Date:** 2026-12-19  
**Repository Audited:** `https://github.com/Ganju0/bloom` (read-only audit; zero production source modifications)  
**Methodology:** Live Chromium browser simulation via Playwright in-process bridge (`node:sqlite` on Node v22.16.0) + DOM/CSS telemetry extraction + static analysis across all 13 stylesheets (6,783 lines) and 34 TSX/TS modules + 3 independent design critiques (Mobile Ergonomics & Chat Immersion; Visual Systems, Theme & Desktop Shell; Information Architecture & Power-User Workflows).

---

## 1. Executive Summary & Overall Assessment

Bloom has an unusually strong architectural core for an agent-built browser operating system: real SQLite persistence, safe non-HTML prose rendering, branch-aware prompt inspection, sandboxed HTML Canvas isolation, deterministic hue-harmonized glass tinting, and zero horizontal document overflow across all 49 tested captures (`320×568` to `1920×1080`).

However, independent multi-agent feature additions have created **severe visual, ergonomic, and information-architecture fragmentation**. On mobile—Bloom's primary target—the experience currently suffers from **ship-blocking P0 collisions and touch-target failures**, while the underlying CSS and settings architecture have drifted into 13 competing dialects.

### Headline Verdict

| Dimension | Current Grade | Core Diagnosis |
| --- | --- | --- |
| **Mobile Ergonomics (5× Priority)** | **C-** | Fixed `Ask` pill physically covers `Hard Stop` & clips `Send`; bottom nav buttons are `28px` tall with zero top/bottom safe-area insets; `844×390` landscape drops into tiny desktop mode; `Switch model` packs 63 `<32px` targets. |
| **Visual System & Glass Engine** | **C** | 130 unique hardcoded hex colors, 19 border radii, 12 blur rules, 39 font sizes (4 CSS files ignore `--ui`); desktop `panel ** 3` cubic opacity attenuation collapses legibility on bright/busy wallpapers. |
| **Information Architecture & Scope** | **C+** | Per-character permissions, global diagnostics, and OS-wide installed tools are tangled inside `Settings → Apps`; `ComfyUI tools` is buried in `Characters → Edit → Memory` and defaults `enabled: true, confirm: false`; device-local vs SQLite-synced presets look identical. |
| **Desktop Shell & Multi-Window** | **B-** | Strong tiling math (`desktop-layout.mjs`) and keyboard focus cycling, undermined by `Ask` covering the taskbar clock, 4 diverging taskbar height constants (`34/40/46/76px`), and tight `24px` multi-window cascade overlap. |
| **Accessibility** | **D+** | Only 5 `:focus-visible` rules across 6,783 lines of CSS; 1 `prefers-reduced-motion` rule (covering only `.atmosphere`); stacked `Pop` dialogs dismiss all layers on one `Escape` press with no `aria-modal` or focus trap; 19+ native `window.confirm()` calls. |

### Test Scope: Browser Simulation vs. Physical-Device Verification

- **Verified live in headless Chromium simulation (49 screenshots + computed-style telemetry):**
  - Viewports: `320×568`, `360×800`, `390×844` (primary mobile), `430×932`, `844×390` (phone landscape), `768×1024` (tablet), `1366×768`, `1920×1080`.
  - Synthetic scale tested: **2 live mock connections** (`Local llama-swap` with 35 models + `OpenRouter Cloud` with 30 models = **65 models**), 100+ synthetic character payloads attempted, 15+ room notes/lorebook fixtures, 80-message conversation fixture, 5 synthetic wallpaper archetypes, and all 20 application surfaces.
- **Cannot be verified in headless browser simulation (Physical-device checks still required):**
  - Real iOS Safari / Android Chrome virtual keyboard open/close animation and scroll-anchor stability mid-generation.
  - Physical hardware notch / Dynamic Island / Android gesture-bar clearance with `viewport-fit=cover`.
  - Physical thumb momentum on `Peek → Half → Full` sheet drag and horizontal `Pages` swipe reversal over sliders.
  - Screen-lock / background-tab SSE reconnection and live GPU cold-swap timings over LAN HTTPS.

---

## 2. The Ten Most Important Improvements

1. **`AUD-01` (P0 · Critical) — Unblock `Hard Stop`, `Send`, and Taskbar Clock by Undocking the Fixed `Ask` Pill:** Remove `position: fixed; right: 12px; bottom: 12px; zIndex: 80` from `src/popup-assistant.tsx`. Dock `Ask` into the desktop taskbar system tray and inside the mobile Chat header / Recents sheet.
2. **`AUD-02` (P0 · Critical) — Raise Mobile Bottom Navigation to `>=44px` Targets + Full `env(safe-area-inset-*)` Support:** Upgrade `nav.mobile` from `34px` (`28px` buttons) to `calc(52px + env(safe-area-inset-bottom))` driven by a single `--nav-h` token, and add top/bottom/horizontal safe-area insets across `.grip`, `.composer`, `.launcher`, and full-screen windows.
3. **`AUD-03` (P0 · Critical) — Relocate `ComfyUI tools` Out of `Memory` and Unify AI Permissions by Scope:** Move `ComfyUI tools` out of `Characters → Edit → Memory`, default `confirm: true` for GPU jobs, keep `Settings → Apps` strictly OS-wide, and make `Chat menu → Activity → Permissions` the single interactive control hub for active room/chat permissions.
4. **`AUD-04` (P0 · Critical) — Replace Raw Unstyled Runtime Errors in Ovis & Empty Dead-Ends:** Wrap `sessionError` (`ovisBridge.handle is not a function`) in a shared `<EmptyState tone="error">` card with human-readable messaging and a `Retry` CTA; add an inline model picker to empty `Samplers`.
5. **`AUD-05` (P1 · High) — Fix Phone Landscape (`844×390`) Falling Into Desktop Mode:** Change the responsive breakpoint predicate from `innerWidth <= 820` to `innerWidth <= 820 || (innerHeight <= 500 && pointer: coarse)` so rotated phones stay in touch-optimized mobile mode instead of spawning `20px` desktop window buttons.
6. **`AUD-06` (P1 · High) — Redesign `Switch model` & `Models` for 60+ Model Scale and Thumb Ergonomics:** Separate `Switch` vs `Compare` modes (hiding checkboxes until Compare is active), adopt a 2-line mobile row (zero dual truncation), add filter chips (`All`, `Loaded`, `Favorites`, `Custom`, server filter), and show explicit session-scope copy.
7. **`AUD-07` (P1 · High) — Fix `glass.ts` Desktop Opacity Cliff (`panel ** 3`) and Bright-Wallpaper Legibility:** Replace `panel ** 3` with a bounded curve (`Math.max(0.45, panel ** 1.35)`), apply luminance-aware dark scrim floors when `light > 0.72` regardless of `spread`, and add a `--bloom-*` CSS token bridge for sandboxed Canvas/Vault iframes.
8. **`AUD-08` (P1 · High) — Standardize Mobile Bottom-Sheet Anchoring & Declutter Chat Hamburger Menu:** Anchor `Appearance`, `Samplers`, `Prompt inspector`, `Activity`, `Live view`, and `Switch model` consistently as bottom sheets (fixing `Appearance` slicing the `Sakura` header at `y=0`), widen mobile Chat menu to full width, and demote `Number of regens` out of slot #2 into Compare/Samplers.
9. **`AUD-09` (P1 · High) — Establish Global Accessibility Baseline (`:focus-visible`, Reduced Motion, Modal Stack):** Add global `:focus-visible` outlines, global `@media (prefers-reduced-motion: reduce)`, top-only `Escape` stack isolation + `aria-modal` + focus trapping in `Pop`, and replace 19+ native `window.confirm()` calls with a themed `<ConfirmSheet />`.
10. **`AUD-10` (P1 · High) — Consolidate 13 CSS Files Into One Tokenized Design System:** Eliminate 130 hardcoded hex colors, collapse 19 border radii to 5 tokens, unify 12 blurs to 3 elevation tiers, route 100% of UI typography through `var(--ui)`, and unify the 4 diverging desktop taskbar height constants (`34/40/46/76px`) into `--taskbar-h`.

---

## 3. Existing Design Strengths Worth Preserving

- **Safe, no-raw-HTML prose engine (`src/prose.tsx`):** Renders Markdown headings, blockquotes, scrollable tables (`.proseTableWrap`), fenced code blocks, and styled `"dialogue"` spans as pure React nodes with strong readability.
- **Hue-harmonized wallpaper sampling (`src/glass.ts:62-135`):** The 24-bin weighted hue histogram (`spatial` + `lumWeight` biasing mid-tones) and `controlColor()` perceived-brightness lift (`>=165`) prevent neon clashing without character-specific overrides.
- **Branch-aware Prompt Inspector & Context Editor (`src/inspector.tsx`, `src/context-editor.tsx`):** Transparent token budget (`Input`, `Reply limit`, `Free`), fallback source badge (`16,384 tokens · fallback`), `"This branch only"` scope cue, and preview-before-save stale-revision guards are best-in-class.
- **Explicit Popup Assistant privacy boundary (`src/popup-assistant.tsx`):** Clearly communicates `Conversation not loaded · No operator privileges` and clean `Alt+K` / `Escape` keyboard toggle.
- **Send-to-Stop morph & quiet Thinking disclosure (`src/chat.tsx`, `src/chat-mobile.css`):** Replacing `Send` with inline `.stopCompose` during streaming and collapsing reasoning inside `<details className="thinkingBlock">` protects reading space.
- **Clean pure desktop tiling & focus cycling (`src/desktop-layout.mjs`):** `gridRects()` (`1|2|3|'grid4'`) and `cycleWindowFocus()` (`Alt+\``) are well-architected foundations.
- **Editorial hierarchy in Project Plan (`src/plan.css`):** Strongest typography, spacing, and reading rhythm in the application (`docs/audit-screenshots/26-mobile-390-app-project-plan.png`).
- **Zero horizontal document overflow:** All 49 screenshots from `320×568` to `1920×1080` passed `docOverflow: false`.

---

## 4. Systemic Design Inconsistencies

Quantitative audit across all **13 CSS files (6,783 lines)** and live Chromium computed styles:

| Dimension | Measured Drift | Concrete Evidence |
| --- | --- | --- |
| **Hardcoded Hex Colors** | **130 unique** (195 occurrences) | `style.css` (96), `menus.css` (33), `chat-mobile.css` (17), `live-view.css` (17), `llamaswap.css` (17). Status greens/reds duplicated raw (`#4ade80` 7×, `#f5b951` 4×, `#f87171` 4×). |
| **Font Sizes & `--ui` Scaling** | **39 unique declarations** | 4 CSS files (`canvas.css`, `live-view.css`, `activity.css`, `character-edit.css`) have **0** `var(--ui)` references. Raw `12px` (31×) and `11px` (24×) bypass the user's UI Scale slider. |
| **Border Radii** | **19 unique values** | `2px`, `4px`, `5px`, `6px`, `7px`, `8px` (34×), `9px` (8×), `10px` (18×), `12px`, `14px`, `16px`, `20px`, `50%`, `99px`, `999px`. Desktop multiwindow renders 8 different radii on one screen. |
| **Backdrop Blurs** | **12 unique rules** | Mixes `--blur`, `--frost`, `--soften` with 7 hardcoded blurs (`8px`, `12px`, `16px`, `18px`, `20px`, `24px`, `26px`). |
| **Button Heights (Live DOM)** | **11–13 distinct per screen** | `33-desktop-1366x768-multiwindow`: `[18, 20, 26, 27, 28, 29, 31, 32, 34, 42, 44, 169]px`. |
| **Z-Index Layers** | **10 CSS + 2 inline values** | Ad-hoc `-2, -1, 1, 2, 3, 4, 5, 10, 20, 99` plus inline `80` and `90` in `src/popup-assistant.tsx`. |
| **Duplicated Controls** | **3 major clusters** | (1) Active pill: outline border in `Appearance` vs solid pink `.primary` in `Settings → Theme`; (2) Slider values: unitless (`0`, `33`) in `Appearance` vs `%`/`px` in `Theme`; (3) Primary CTA contrast: muddy dusty-plum `Save` in `Notes` vs crisp pink `+ New file` in `Files`. |
| **Taskbar Offset Constants** | **4 diverging magic numbers** | `34px` (`ui.tsx:233,268`), `40px` (`desktop.ts:9`), `46px` (`desktop.ts:22`, `ui.tsx:204`), `76px` (`ui.tsx:217`). |

---

## 5. Proposed Shared Design System

### 5.1 Core Token Architecture (`src/tokens.css`)

```css
:root {
  /* Typography — 100% of chrome scales via --ui */
  --font-xs: calc(11px * var(--ui, 1));
  --font-sm: calc(12px * var(--ui, 1));
  --font-md: calc(13px * var(--ui, 1));
  --font-lg: calc(15px * var(--ui, 1));
  --font-xl: calc(19px * var(--ui, 1));
  --font-input-touch: max(16px, var(--font-md)); /* prevents iOS Safari zoom */

  /* Spacing (4px grid) */
  --sp-1: 4px;  --sp-2: 8px;  --sp-3: 12px;
  --sp-4: 16px; --sp-5: 20px; --sp-6: 24px;

  /* Radii (5 tiers, replacing 19 values) */
  --r-xs: 4px;     /* checkboxes, inline badges */
  --r-sm: 8px;     /* buttons, list rows, inputs */
  --r-md: 12px;    /* cards, popovers, panels */
  --r-lg: 16px;    /* windows, bottom sheets */
  --r-pill: 999px; /* switches, chips, avatars */

  /* Elevation & Glass (3 blur tiers) */
  --blur-sm: var(--soften, 12px);
  --blur-md: var(--blur, 20px);
  --blur-lg: var(--frost, 24px);
  --surface-border: color-mix(in srgb, var(--ink-primary) 12%, transparent);
  --surface-border-strong: color-mix(in srgb, var(--ink-primary) 22%, transparent);

  /* Semantic Colors (replacing 130 raw hexes) */
  --ink-primary: #f6f6fa;
  --ink-muted: color-mix(in srgb, var(--ink-primary) 68%, transparent);
  --ink-on-accent: #10131c;
  --ok: #4ade80;
  --warn: #f5b951;
  --err: #f87171;

  /* Z-Index Scale (zero inline z-index) */
  --z-wall: -2;  --z-atmosphere: -1; --z-base: 1;
  --z-chat: 10;  --z-window: 20;     --z-window-focus: 25;
  --z-chrome: 40; --z-pop: 50;       --z-assistant: 60;
  --z-modal: 80; --z-toast: 90;

  /* Control & Shell Geometry */
  --ctrl-h-sm: 28px;
  --ctrl-h-md: 32px;
  --ctrl-h-touch: 44px;
  --taskbar-h: 36px;
  --nav-h: calc(52px + env(safe-area-inset-bottom, 0px));
  --win-gap: 6px;
}
```

### 5.2 Component & Future AI-Surface Contract
- **Buttons:** Primary (`--accent` fill, `--ink-on-accent` text, neutral muted fill when `:disabled` — never half-opacity accent), Secondary (1px `--surface-border-strong`), Ghost (transparent, subtle hover), Destructive (`--err` text/border, in-app `<ConfirmSheet />` — zero `window.confirm()`).
- **Active Selection Pills:** Single pattern across `Appearance`, `Theme`, and filter bars: `border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, transparent); color: var(--ink-primary)`.
- **List Rows (Mobile vs Desktop):** Desktop `min-height: 32px` single-line; Mobile `.phone` `min-height: 48px` two-line where metadata exists, with `>=40×40px` icon hit areas.
- **Sandboxed AI Canvas / Vault Token Bridge:** Inject a read-only CSS token preamble (`--bloom-bg`, `--bloom-surface`, `--bloom-ink`, `--bloom-accent`, `--bloom-line`, `--bloom-radius`) via `srcdoc` / `postMessage({ type: 'bloom-tokens', tokens })` on iframe load and theme changes. Generated RPG maps, dice rollers, and Vault apps automatically inherit Bloom's theme without breaking `sandbox="allow-scripts"`.

---

## 6. Detailed Findings Across All 20 Surfaces

Every finding below reconciles evidence from live screenshots (`docs/audit-screenshots/`), `metrics.json`, and exact source locations.

### Surface #1: Desktop Shell, Taskbar, Launcher & Window Management

#### `AUD-01` — Floating `Ask` Trigger Permanently Occludes Mobile `Hard Stop`/`Send` & Desktop Taskbar Clock
- **Severity:** Critical | **Priority:** P0 | **Viewports:** All (`320×568`–`1920×1080`)
- **Evidence:** `01-mobile-390-home.png`, `04-mobile-390-chat-menu.png`, `21-mobile-390-app-llamaswap.png`, `31-desktop-1366x768-initial.png`, `31-desktop-1920x1080-initial.png`; `src/popup-assistant.tsx:115-120` (`position: 'fixed', right: '12px', bottom: '12px', zIndex: 80`). Measured `44×31px` directly over `nav.mobile` 5th button (`Hard Stop`) and desktop clock.
- **Problem:** Hardcoded fixed bottom-right pill collides with persistent bottom chrome on every viewport.
- **User Impact:** Blocks emergency `Hard Stop` on touch devices, causes accidental launches when tapping `Send`, and hides the desktop clock.
- **Recommendation:** Dock `Ask` inside the desktop taskbar system tray and inside the mobile Chat header or Recents sheet; keep `Alt+K` active globally.
- **Files:** `src/popup-assistant.tsx`, `src/main.tsx`, `src/style.css` | **Effort:** S
- **Tradeoffs:** Moves mobile trigger 1 tap deeper or into header, trading a floating pill for zero occluded primary controls.
- **DoD:** Zero bounding-box overlap between `.popupAssistantTrigger` and `nav.mobile button`, `.composer button`, or desktop `.taskbar time` across all 7 viewports.

#### `AUD-11` — Four Diverging Taskbar Height Constants Across Window Manager
- **Severity:** Medium | **Priority:** P1 | **Viewports:** `1366×768`, `1920×1080`
- **Evidence:** `src/desktop.ts:9,22,47` (`40px`, `46px`), `src/ui.tsx:204,217,233,268` (`46px`, `76px`, `34px`).
- **Problem:** Dragging, resizing, snapping, and chat docking each subtract different hardcoded pixel offsets.
- **User Impact:** Resized windows can tuck under the taskbar edge or leave uneven gaps.
- **Recommendation:** Export `TASKBAR_H` / `WIN_GAP` from `src/desktop-layout.mjs` synced with `--taskbar-h: 36px`.
- **Files:** `src/desktop.ts`, `src/desktop-layout.mjs`, `src/ui.tsx`, `src/style.css` | **Effort:** S
- **Tradeoffs:** None. | **DoD:** Maximize, snap, drag, and resize all stop with identical `6px` clearance above taskbar.

#### `AUD-12` — Tight Desktop Multi-Window Cascade Obscures Open Apps
- **Severity:** Medium | **Priority:** P2 | **Viewports:** `1366×768`, `1920×1080`
- **Evidence:** `33-desktop-1366x768-multiwindow.png`, `33-desktop-1920x1080-multiwindow.png` (`Characters` covers >92% of `Models` despite >1,000px of free wallpaper on `1920×1080`).
- **Problem:** Minimal ~24px cascade offset hides underlying windows on large monitors.
- **User Impact:** Users lose sight of side-by-side workflows (e.g., `Models` + `Characters`).
- **Recommendation:** Increase cascade step to `+36px, +36px` and expose a 1-click `Tile` toggle in the taskbar invoking `gridRects()`.
- **Files:** `src/main.tsx`, `src/desktop-layout.mjs` | **Effort:** S
- **Tradeoffs:** Never override manually dragged window positions. | **DoD:** Opening 2 apps on `1920×1080` leaves the first window's title and toolbar unobstructed; 1-click tile snaps cleanly.

---

### Surface #2: Mobile Home, Recents, Navigation & Draggable Chat

#### `AUD-02` — Mobile Bottom Navigation Buttons Are `28px` Tall With Near-Zero Safe-Area Support
- **Severity:** Critical | **Priority:** P0 | **Viewports:** `320×568`, `360×800`, `390×844`, `430×932`, `768×1024`
- **Evidence:** `src/style.css:1686-1690` (`.mobile button { height: 28px }`, `34px` hardcoded offsets at lines `1696,1708,1711,1764,1800,1902`). `metrics.json`: all 5 nav buttons measure `74×28px` (`390px`) and `60×28px` (`320px`). `grep env(safe-area` returns only 2 lines (`style.css:1763-1764`, left/right on `.homegrid` only — zero top/bottom insets).
- **Problem:** Primary OS navigation violates 44px touch minimums and sits flush at `y=0` / `y=100%` behind notches and gesture bars.
- **User Impact:** High mis-tap rate and direct collision with iOS home indicator / Android gesture bar.
- **Recommendation:** Raise `nav.mobile` to `min-height: calc(52px + env(safe-area-inset-bottom))`, buttons to `min-height: 44px`, add `env(safe-area-inset-top)` on `.chat.full .grip` and full-screen windows, and replace all `34px` offsets with `--nav-h`.
- **Files:** `src/style.css`, `src/main.tsx`, `src/chat.tsx` | **Effort:** M
- **Tradeoffs:** Uses ~18px more vertical space, worth it for reliable one-handed navigation. | **DoD:** All 5 `nav.mobile button` targets measure `>=44px` tall with `env(safe-area-inset-bottom)` applied.

#### `AUD-05` — Phone Landscape (`844×390`) Drops Into Full Desktop OS Mode
- **Severity:** High | **Priority:** P1 | **Viewports:** `844×390` landscape
- **Evidence:** `29-vp-844x390-landscape-home.png`; `src/main.tsx:91,444` (`innerWidth <= 820`); `metrics.json` records `32` small targets and `28` critical `<32px` targets (`21×20px` message actions, `19×18px` new chat).
- **Problem:** Mobile breakpoint checks width only, ignoring short landscape height and coarse touch pointer.
- **User Impact:** Rotating any modern phone sideways makes the UI untappable by thumb.
- **Recommendation:** Update mobile predicate and CSS media queries to `max-width: 820px` OR `(max-height: 500px) and (pointer: coarse)`.
- **Files:** `src/main.tsx`, `src/style.css`, `src/chat-mobile.css`, `src/menus.css` | **Effort:** M
- **Tradeoffs:** Small non-touch netbooks stay desktop via `pointer: coarse` guard. | **DoD:** `844×390` touch viewport renders `main.phone` and cuts `criticalTargetCount` from `28` to `<=6`.

#### `AUD-13` — Draggable Chat Grip Is `24px` Tall With Inconsistent Tap Transitions
- **Severity:** High | **Priority:** P1 | **Viewports:** `320×568`–`768×1024`
- **Evidence:** `02-mobile-390-chat-half.png`, `30-vp-320x568-chat.png`; `src/style.css:1727-1743` (`height: 24px`); `src/chat.tsx:1047-1069` (tap jumps `peek → full` while `nav.mobile` `Chat` button goes `peek → half`).
- **Problem:** Undersized `24px` drag handle clips Home app labels underneath and behaves inconsistently vs the bottom nav button.
- **User Impact:** Hard to grab one-handed; unpredictable sheet snap states.
- **Recommendation:** Raise `.grip` to `36px` (with `44px` hit slop via `::before`), unify `peek → half → full` tap logic, and add `role="button"` + `aria-label="Resize chat sheet"`.
- **Files:** `src/style.css`, `src/chat.tsx`, `src/main.tsx` | **Effort:** S
- **Tradeoffs:** Adds 12px to peek bar; offset `.homegrid` by `--peek-h`. | **DoD:** `.grip` hit height `>=40px` and zero clipped Home app labels.

#### `AUD-14` — Mobile Recents Mixes Utility Actions With Immediate Destructive `×` Quit Buttons
- **Severity:** Medium | **Priority:** P2 | **Viewports:** `390×844`
- **Evidence:** `28-mobile-390-recents.png`; `src/main.tsx:1288-1315`; `src/style.css:1799-1820`. Bottom row (`Characters`) clips behind peek bar; `Wallpaper` looks like an open app; `×` quit icons sit directly in the right-thumb scroll lane.
- **Problem:** Weak visual separation between Recents and underlying app headers, plus accidental close risk while scrolling.
- **User Impact:** Easy to accidentally quit an open app while scrolling Recents.
- **Recommendation:** Move `Wallpaper` to a compact header chip, strengthen backdrop scrim, add `16px` bottom scroll padding, and confirm closing dirty apps.
- **Files:** `src/main.tsx`, `src/style.css` | **Effort:** S
- **Tradeoffs:** Slightly dimmer wallpaper while Recents is open. | **DoD:** Last Recents row clears peek bar by `>=12px` with clear backdrop contrast.

---

### Surface #3 & #4: Chat Cards, Bubbles, Composer, Generation & Thinking

#### `AUD-15` — Alternate Switcher (`< 1/1 >`) Targets Are `20×18px` & Shown When Only 1 Reply Exists
- **Severity:** High | **Priority:** P1 | **Viewports:** `320×568`–`768×1024`
- **Evidence:** `01-mobile-390-home.png`; `metrics.json`: `Previous alternative` `20×18px`, `Alternatives` `25×18px`, `Next alternative` `20×18px`; `src/chat-mobile.css:271-273`.
- **Problem:** Core swipe/branch arrows are sub-20px and add visual noise on single-reply greetings.
- **User Impact:** Nearly impossible to tap reliably with a thumb when browsing regenerations.
- **Recommendation:** Hide `< 1/1 >` when `n === 1`; when `n > 1`, enlarge `<` / `>` buttons to `>=34×32px` (with `40×36px` hit padding).
- **Files:** `src/chat-mobile.css`, `src/chat.tsx:408-426` | **Effort:** S
- **Tradeoffs:** Slightly wider pill only when multiple alternatives exist. | **DoD:** Zero alternate controls `<32px` when `n > 1`; hidden when `n === 1`.

#### `AUD-16` — Default Mobile Bubble Layout Reserves a ~50px Left Avatar Gutter on Narrow Screens
- **Severity:** Medium | **Priority:** P2 | **Viewports:** `320×568`, `360×800`, `390×844`
- **Evidence:** `01-mobile-390-home.png`, `29-vp-320x568-home.png`: avatar sits outside the bubble on the left, narrowing prose measure by ~15% on `320px` screens.
- **Problem:** While Cards mode moves the avatar inline on `<=820px`, default Bubble mode keeps a permanent left column.
- **User Impact:** Cramped line lengths and shorter visible prose per screen on phones.
- **Recommendation:** Move the avatar into the bubble's inline top header on `<=820px` (matching Cards mode) so prose spans full width.
- **Files:** `src/chat-mobile.css`, `src/chat.tsx` | **Effort:** S
- **Tradeoffs:** Slightly less traditional chat-bubble silhouette, large gain in reading comfort. | **DoD:** Mobile prose width increases by `>=40px` on `320px` and `390px`.

#### `AUD-17` — Up to 5 Uncapped Status/Error Strips Can Stack Above Mobile Composer
- **Severity:** Medium | **Priority:** P2 | **Viewports:** `320×568`–`430×932`
- **Evidence:** `src/chat.tsx:1293-1377` (`swapError`/`job.error`, `draftWarning`, `imageError`, `imageURL`, `preview`, `budget.warning`); `job.error` (lines `1304-1318`) lacks a dismiss `×` button.
- **Problem:** Multiple simultaneous strips starve the message stream when the soft keyboard is open, and `job.error` cannot be dismissed.
- **User Impact:** Zero readable chat lines above the keyboard during errors or context warnings.
- **Recommendation:** Cap visible strips to 1 primary banner + compact badge for secondary notices, add dismiss `×` to `job.error`, and set `.recovery button { min-height: 36px }`.
- **Files:** `src/chat.tsx`, `src/chat-mobile.css` | **Effort:** S
- **Tradeoffs:** Secondary notices require 1 tap to expand. | **DoD:** Max 2 strips above composer; all error strips dismissible.

---

### Surface #5: Chat Hamburger Menu & Submenus

#### `AUD-08` — `Appearance` Slices Chat Header at `y=0`, Submenus Float Mid-Screen, & Chat Menu Over-Promotes `Number of regens`
- **Severity:** High | **Priority:** P1 | **Viewports:** `320×568`–`430×932`
- **Evidence:** `04-mobile-390-chat-menu.png` (`290px` narrow left popover; `Number of regens` `- 1 +` occupies slot #2 above `Samplers`; `29×24px` input); `06-mobile-390-samplers-sheet.png` (floats mid-screen with `344×29px` CTA); `07-mobile-390-appearance.png` (flush at `y=0`, slicing `• Sakura ~25 tok` in half). `src/style.css:1515-1531`, `src/chat.tsx:1497-1529`.
- **Problem:** Inconsistent sheet anchoring (`top`, `center`, narrow `bottom-left`), 2-column split rows with no dividers, and a niche batch-testing counter (`Number of regens`, 1–100) placed above `Samplers`.
- **User Impact:** Broken visual overlap at top edge, thumb gymnastics jumping between bottom and middle of screen, and cluttered daily chat menu.
- **Recommendation:** Anchor ALL mobile chat submenus consistently as full-width bottom sheets (`width: calc(100% - 16px)`), keep `Appearance` compact at the bottom so the upper 55% wallpaper/chat preview stays unobstructed, and move `Number of regens` into `Switch model → Compare` and `Samplers`.
- **Files:** `src/style.css`, `src/menus.css`, `src/chat.tsx` | **Effort:** M
- **Tradeoffs:** Bottom-anchored `Appearance` covers composer while open, which is idle during theme tuning anyway. | **DoD:** Zero header clipping in `Appearance`; all mobile chat submenus open from the bottom edge with `>=40px` row heights.

---

### Surface #6, #7, #8: Characters, Chats/Branches, Personas, Lorebooks & Memory

#### `AUD-18` — `Lorebooks` vs Embedded `Character book` Divergence & `<select>` Bottleneck at Scale
- **Severity:** Medium | **Priority:** P2 | **Viewports:** All
- **Evidence:** `src/editor.tsx:46-81,122-146,217-241` (`<select aria-label="Lore entries">`, search capped at `"First 12 of X matches"`, `standalone &&` gates hide author's note/depth/pattern controls); `src/books.tsx:190`.
- **Problem:** Two competing lorebook editing models; navigating 100+ entries through a native `<select>` without enabled/constant filters is painful.
- **User Impact:** Slow auditing of large SillyTavern World Info imports.
- **Recommendation:** Replace `<select>` with a searchable, filterable list (`All`, `Enabled`, `Constant`, `Disabled`) and add a `"Promote to Lorebooks library"` button in `CardEditor`.
- **Files:** `src/editor.tsx`, `src/books.tsx` | **Effort:** M
- **Tradeoffs:** Collapsible list on `390px` keeps mobile compact. | **DoD:** Browse >12 search matches and filter 100-entry books in 1 tap.

#### `AUD-19` — `Personas` Hidden Inside `Characters` & `Chats` Pluralization/Header Order
- **Severity:** Low | **Priority:** P3 | **Viewports:** `390×844`, `1366×768`
- **Evidence:** `11-mobile-390-app-characters.png` (Trash icon omits visual count badge; `src/apps.tsx:176,223`); `13-mobile-390-app-chats.png` (`"1 conversations"`, full-width `Import chat` pushed above `Search chats`; `src/apps.tsx:1217`); `04-mobile-390-chat-menu.png` (no Persona entry).
- **Problem:** Users cannot see who they are chatting as from Chat menu, and infrequent `Import chat` pushes search down.
- **User Impact:** Discoverability friction for Personas and cluttered `Chats` top fold.
- **Recommendation:** Add a compact `Persona: You ›` shortcut in Chat menu (or `System prompt & author's note`), fix `1 conversation` singularization, move `Import` next to `+ New chat`, and show numeric badge on Trash when `>0`.
- **Files:** `src/apps.tsx`, `src/main.tsx` | **Effort:** S
- **Tradeoffs:** None. | **DoD:** Persona reachable in ≤2 taps from Chat; `Search chats` sits immediately under header.

---

### Surface #9: Prompt Inspector, Context Editing & Summarization

#### `AUD-20` — Prompt Inspector & Summary Are Strong, But Sub-Sheet Sizing & Context-Edit Entry Need Polish
- **Severity:** Low | **Priority:** P3 | **Viewports:** `390×844`
- **Evidence:** `08-mobile-390-prompt-inspector.png`; `src/inspector.tsx:242-304`; `src/summary.tsx:106,134`.
- **Problem:** Inspector floats mid-screen on mobile (per `AUD-08`), and `Summarize first half` is discoverable only after hitting the 85% warning or opening Prompt Inspector.
- **User Impact:** Minor reachability friction on phones; otherwise one of Bloom's strongest surfaces.
- **Recommendation:** Dock Prompt Inspector as a tall bottom sheet on mobile (`max-height: 82dvh`) and add a quiet `Summarize` shortcut inside `Chats → Stats` alongside exports.
- **Files:** `src/inspector.tsx`, `src/menus.css` | **Effort:** S
- **Tradeoffs:** None. | **DoD:** Full-height bottom sheet on mobile with `>=44px` close/tab targets.

---

### Surface #10, #11, #12: Model Switcher, Models, Samplers, Custom Models & Comparisons

#### `AUD-06` — `Switch model` Overloads 3 Intents (63 `<32px` Targets) & `Models` Lacks Facet Filters at 60+ Scale
- **Severity:** High | **Priority:** P1 | **Viewports:** `390×844`, `1366×768`, `1920×1080`
- **Evidence:** `05-mobile-390-switch-model.png` (`91` interactive elements, `74` `<44px`, `63` `<32px`; `qwen3-32b-instruct-... Local llama-...` dual truncation; `Select all` `69×29px`); `14-mobile-390-app-models.png` (`66` `<44px`); `34-desktop-1366x768-attached-model-switcher.png` (`237` interactive elements); `src/apps.tsx:633-731`.
- **Problem:** Single-model switching, multi-model comparison checkboxes, favorites, and VRAM load/unload collide on one cramped line with zero filter chips or session-scope label.
- **User Impact:** Accidental comparison queues or VRAM unloads, unreadable quantized model names, and slow scanning across 60+ models.
- **Recommendation:** Add a `Switch` | `Compare` segmented toggle (showing checkboxes + `Select all` only in `Compare` mode), add 2-line mobile rows (`min-height: 48px`), add filter chips (`All`, `Loaded`, `Favorites`, `Custom`, server filter), and show `Active model · this session` in header.
- **Files:** `src/apps.tsx`, `src/main.tsx`, `src/menus.css` | **Effort:** M
- **Tradeoffs:** Starting a comparison takes 1 extra tap, making 95% of everyday switches dramatically faster and safer. | **DoD:** `criticalTargetCount` in `Switch model` drops from `63` to `<=8`; names ≤40 chars display without truncating server name.

#### `AUD-21` — Dead-End `Samplers` Empty State & Ambiguous Device-Local vs SQLite-Synced Presets
- **Severity:** Medium | **Priority:** P2 | **Viewports:** All
- **Evidence:** `06-mobile-390-samplers-sheet.png`, `16-mobile-390-app-samplers.png` (empty screen with single `344×29px` redirect button); `src/samplers.tsx:77-78,342,383` (device-local `usePref`) vs `src/model-detail.tsx:99,230` (SQLite-synced `Custom models`).
- **Problem:** Opening `Samplers` without an active model bounces the user out to `Models`, and users cannot tell why `Presets` don't sync across devices while `Custom models` do.
- **User Impact:** Lost tuning presets between phone and laptop; dead-end onboarding.
- **Recommendation:** Render a compact inline model picker (Warm/Favorite/Recent) inside empty `Samplers`, add explicit `This device only` vs `Synced across devices` badges, and add a `"Save as synced custom model"` shortcut in `Samplers`.
- **Files:** `src/samplers.tsx`, `src/model-detail.tsx`, `src/main.tsx` | **Effort:** S
- **Tradeoffs:** None. | **DoD:** Model selectable in ≤1 tap from empty `Samplers`; persistence scope explicitly labeled on both surfaces.

---

### Surface #13 & #14: llama-swap Runtime & Media Studio

#### `AUD-22` — `llama-swap` Shows Contradictory Red `Offline` Alongside Green `1 READY` / `Warm` Cards
- **Severity:** High | **Priority:** P1 | **Viewports:** `390×844`, desktop
- **Evidence:** `21-mobile-390-app-llamaswap.png` (`• Local llama-swap Offline` directly above `1 READY` and green dot `Warm · llama.cpp · TTL 300s`); `src/llamaswap.tsx:279`.
- **Problem:** Cached/previous model states stay styled as live green `Warm` even when the SSE/runtime connection reports `Offline`.
- **User Impact:** Operators cannot trust whether 32B/70B models are actually occupying GPU VRAM.
- **Recommendation:** When `!connected`, relabel header to `Last known · 1 ready (disconnected)`, dim green dots to amber/gray, and show a relative `"Last updated"` timestamp.
- **Files:** `src/llamaswap.tsx`, `src/llamaswap.css` | **Effort:** S
- **Tradeoffs:** None. | **DoD:** Offline state never renders unqualified green `READY`/`Warm` indicators.

#### `AUD-03` — `ComfyUI tools` Permission Buried in `Character → Memory` & Defaults `enabled: true, confirm: false`
- **Severity:** Critical | **Priority:** P0 | **Viewports:** All
- **Evidence:** `src/memory.tsx:23,188-201` (`const comfy = room?.comfy || { enabled: true, confirm: false }`); `src/activity.tsx:50-53` (`Characters → Edit → Memory → ComfyUI tools`, plus hidden rule where `Character editing` silently blocks Studio wallpaper changes).
- **Problem:** GPU workflow execution permission is hidden inside an unrelated `Memory` tab and defaults to auto-execute without approval.
- **User Impact:** Users cannot find where to stop a character from queuing GPU jobs, and surprise cross-permission overrides break expectations.
- **Recommendation:** Move `ComfyUI tools` & `Ask before running` into the unified `Permissions` panel, default `confirm: true` on new characters, add an `AI access` badge/link in `Media Studio` header, and show the wallpaper-override precedence inline.
- **Files:** `src/memory.tsx`, `src/activity.tsx`, `src/media.tsx` | **Effort:** S
- **Tradeoffs:** Adds 1-tap approval on first GPU generation (mitigated by `"Don't ask again for this character"`). | **DoD:** Zero ComfyUI controls inside `MemoryPanel`; toggleable in ≤2 taps from both `Media Studio` and `Chat menu → Permissions`.

---

### Surface #15, #16, #17: Canvas/Vault/Live Views, Permissions/Activity, Notes/Files/Plan/Ovis

#### `AUD-23` — Sandboxed Canvas & HTML Vault Iframes Ignore Bloom Theme Tokens
- **Severity:** Medium | **Priority:** P2 | **Viewports:** All
- **Evidence:** `src/canvas.tsx:173-179,250-252,937-939`; `src/canvas.css` and `src/live-view.css` contain `0` `var(--ui)` references.
- **Problem:** AI-generated HTML widgets and Vault apps have no access to the active theme's accent, background, ink, or UI scale.
- **User Impact:** Generated games/tools clash harshly with the active character's glass palette.
- **Recommendation:** Inject `--bloom-*` CSS variables via read-only `postMessage` / `srcdoc` preamble without relaxing `sandbox="allow-scripts"`.
- **Files:** `src/canvas.tsx`, `src/canvas.css`, `src/live-view.css` | **Effort:** M
- **Tradeoffs:** None; security boundary unchanged. | **DoD:** Changing theme preset updates `--bloom-accent`/`--bloom-bg` inside a live Canvas iframe without reload.

#### `AUD-24` — Global `Settings → Apps` Tangles OS Tools, Global Diagnostics & Per-Character AI Permissions
- **Severity:** High | **Priority:** P1 | **Viewports:** `390×844`, desktop
- **Evidence:** `18-mobile-390-app-settings.png`, `20-mobile-390-settings-apps.png`; `src/notes-access.tsx:42-65` (global `diagnosticSettings` placed under `AI access · Sakura`; `AI character editing` appears both as a disclosure triangle and again inside `Installed tools`).
- **Problem:** Three distinct scopes share one screen with duplicated labels (`AI character editing` listed twice).
- **User Impact:** Users cannot tell whether toggling a control affects only Sakura or the entire OS.
- **Recommendation:** Keep `Settings → Apps` strictly OS-wide (`Installed tools`, global `Job diagnostics`, global defaults), and make `Chat menu → Activity → Permissions` the canonical interactive editor for the active character/chat.
- **Files:** `src/notes-access.tsx`, `src/apps-manager.tsx`, `src/activity.tsx` | **Effort:** M
- **Tradeoffs:** Add 1-line deep link from `Settings → Apps` to active chat permissions for muscle memory. | **DoD:** Zero per-character headers in OS `Settings → Apps`; 100% of room/chat permissions editable inline in `Chat menu → Permissions`.

#### `AUD-04` — Raw Unstyled JS Runtime Error in Ovis (`ovisBridge.handle is not a function`) & Notes `Save` Contrast
- **Severity:** Critical | **Priority:** P0 | **Viewports:** `390×844`, desktop
- **Evidence:** `27-mobile-390-app-ovis.png` (`src/ovis.tsx:1180` renders raw `sessionError` unstyled, plus reddish close `X`); `24-mobile-390-app-notes.png` vs `25-mobile-390-app-files.png` (muddy dusty-plum disabled `.primary` `Save` button vs bright `+ New file`).
- **Problem:** Bridge errors surface raw JS method exceptions with zero recovery UI; disabled `.primary` buttons use `opacity: 0.45` on accent fill causing muddy contrast.
- **User Impact:** Alarming broken-app impression in Ovis; ambiguous clickable vs disabled state in Notes.
- **Recommendation:** Add a shared `<EmptyState tone="error">` card with friendly copy + collapsible technical details + `Retry` button; style disabled `.primary` with neutral elevated surface (`opacity: 1`).
- **Files:** `src/ovis.tsx`, `src/ui.tsx`, `src/style.css`, `src/files.tsx` | **Effort:** S
- **Tradeoffs:** None. | **DoD:** Bridge failure renders framed error card with `Retry`; disabled `.primary` clearly distinct from enabled `>=4.5:1` CTA.

---

### Surface #18, #19, #20: Appearance/Themes/Glass, Dialogs/Confirmations & Accessibility

#### `AUD-07` — `glass.ts` Cubic Desktop Attenuation (`panel ** 3`) & Missing Bright-Wallpaper Scrim Floor
- **Severity:** High | **Priority:** P1 | **Viewports:** All (especially desktop)
- **Evidence:** `src/glass.ts:184` (`panel ** (mobile ? 1.45 : 3)` turns 50% slider into 12.5% opacity on desktop vs 36.6% on mobile); `src/glass.ts:171-175` (neutralization only activates when `spread > 42`, so pure white/bright pastel wallpapers with `spread ≈ 0` get `balance = 0`). `07-mobile-390-appearance.png` vs `19-mobile-390-settings-theme.png` (diverging active pills, unitless vs `%`/`px` readouts, 7-item orphan `Solarized` preset tile, raw native `<input type="color">`).
- **Problem:** Desktop glass collapses to near-invisible ink-on-wallpaper at mid slider values, and bright low-saturation wallpapers wash out white text.
- **User Impact:** Unreadable chat text over bright/pastel character art without manual slider rescue.
- **Recommendation:** Replace `panel ** 3` with `Math.max(0.45, panel ** 1.35)` when Adaptive is on; trigger neutral dark scrim mixing (`#161620`) whenever `light > 0.72` regardless of `spread`; unify `Appearance` and `Theme` controls, add an 8th preset (eliminating orphan tile), and style custom color swatches.
- **Files:** `src/glass.ts`, `src/theme.tsx`, `src/style.css` | **Effort:** M
- **Tradeoffs:** Adaptive mode prioritizes readability over ultra-sheer glass; disabling Adaptive preserves raw 0–100% control. | **DoD:** Body text passes `>=4.5:1` WCAG AA across bright, dark, saturated, neutral, and busy wallpapers at default settings.

#### `AUD-09` — Accessibility & Dialog Gaps: 5 `:focus-visible` Rules, 1 Reduced-Motion Block, Stacked `Escape` & 19 `window.confirm()` Calls
- **Severity:** High | **Priority:** P1 | **Viewports:** All
- **Evidence:** Static scan: 5 `:focus-visible` rules across 6,783 lines; 1 `prefers-reduced-motion` block (`src/style.css:2269-2274`, `.atmosphere` only); `src/ui.tsx:154-179` (`Pop` lacks `aria-modal`, focus trap, and top-only `Escape` guard); 19+ native `confirm()` calls (`src/chat.tsx:362`, `src/apps.tsx:578`, `src/editor.tsx:573`, etc.).
- **Problem:** Keyboard users lose focus, nested popups collapse all at once on `Escape`, motion-sensitive users get unguarded transitions, and native `confirm()` breaks glass immersion and blocks SSE event loops.
- **User Impact:** Broken keyboard/screen-reader usability and jarring native browser popups.
- **Recommendation:** Add global `:focus-visible` and global `prefers-reduced-motion` in `src/style.css`, add a modal stack ref + focus trap + `aria-modal` to `Pop`, and replace `confirm()` with a themed `<ConfirmSheet />`.
- **Files:** `src/style.css`, `src/ui.tsx`, `src/chat.tsx`, `src/apps.tsx` | **Effort:** M
- **Tradeoffs:** Async confirm requires lightweight hook. | **DoD:** Zero `window.confirm()` in `chat.tsx`; nested `Escape` closes only topmost `Pop`; every interactive element displays `>=3:1` focus ring.

---

## 7. Separate Mobile vs. Desktop Recommendations

### Mobile-First Recommendations (5× Priority)
1. **Bottom-edge ergonomic zone:** Raise `nav.mobile` to `52px + safe-area-bottom` (`>=44px` buttons), dock `Ask` out of the bottom-right corner, and anchor ALL chat submenus (`Switch model`, `Samplers`, `Appearance`, `Prompt inspector`, `Activity`, `Live view`) as bottom sheets with a drag-to-dismiss handle.
2. **True touch-aware landscape:** Keep `844×390` touch devices in mobile layout (`max-height: 500px and pointer: coarse`) with a compact side-by-side or slim-bar adaptation instead of spawning desktop windows.
3. **Full-width reading measure:** Move the bubble avatar into the inline header on `<=820px`, hide `< 1/1 >` when `n === 1`, and enlarge active alternate arrows to `>=34×32px`.
4. **Two-line scalable lists:** Switch `Models`, `Switch model`, and `Characters` rows to 2-line layouts (`min-height: 48px`) on mobile so quantized model names and provider tags never dual-truncate.
5. **Status-strip budget:** Cap composer banners to 1 active alert + secondary pill so soft-keyboard sessions never lose the visible stream.

### Desktop-Specific Recommendations
1. **Unified taskbar & tray:** Consolidate taskbar height to `--taskbar-h: 36px` across CSS and JS (`desktop.ts`, `ui.tsx`), dock `Ask` into the system tray next to `llama-swap`/Settings (freeing the clock), and add a 1-click `Tile` (`2-col` / `2×2`) button.
2. **Attached menus & left-edge fallback:** Keep desktop chat popovers non-modal (`aria-modal="false"`) and left-attached to the owning chat window; enforce `min-width: 340px` on `Switch model` so model + provider columns don't truncate on `1366×768`.
3. **Smarter multi-window cascade:** Increase cascade step to `+36px` and preserve desktop hover-revealed secondary actions so lists stay compact without sacrificing scanability.
4. **Fix desktop glass curve:** Bring desktop adaptive opacity in line with mobile (`Math.max(0.45, panel ** 1.35)` instead of `panel ** 3`).

---

## 8. Information Architecture Recommendations

### Setting-Scope Matrix (Current vs. Proposed)

| Setting | Actual Scope | Current Location (Confusing) | Proposed Canonical Location & Scope Badge |
| --- | --- | --- | --- |
| **Active model** | Device session | Chat Menu → `Switch model` (no scope label) | `Switch model` with `Active · this session` header badge |
| **Multi-model compare** | Next turn queue | Mixed into `Switch model` checkboxes | `Switch model → Compare` tab (`Tools off · next turn`) |
| **Sampler presets** | Device-local (`usePref`) | `Samplers` (looks identical to Custom models) | `Samplers` with `This device only` badge + `Save as synced custom model` |
| **Custom models** | Server-synced (SQLite) | `Models → Base → Custom` | `Models → Custom` with `Synced across devices` badge |
| **ComfyUI AI tools** | Room (all chats w/ char) | `Characters → Edit → Memory` (buried, ON by default) | `Chat menu → Permissions` + `Media Studio` header badge (`confirm: true` default) |
| **Notes access & Char edit** | Chat / Room | `Settings → Apps` (mixed w/ OS tools) | `Chat menu → Permissions` (inline toggle + scope pill) |
| **Job diagnostics** | Global OS | `Settings → Apps` under `AI access · Sakura` | `Settings → Apps` under `OS & Diagnostics` (global) |
| **Installed tools** | Global OS | `Settings → Apps` (duplicates `AI character editing`) | `Settings → Apps → Installed` (global inventory + pause/uninstall) |
| **Number of regens** | Per-chat device pref | Chat Menu slot #2 (over-promoted) | `Switch model → Compare` & `Samplers → Core` |

### Progressive Disclosure & Contextual AI Assistance
- **Use Popup Assistant (`Ask`) to absorb rare settings discovery:** Instead of adding more top-level chat menu items, let `Ask` answer *"Why did my wallpaper not change?"* or *"How do I summarize this branch?"* with direct 1-click deep-link chips into the relevant panel—while preserving its strict `Conversation not loaded · No operator privileges` boundary.
- **Future AI-Controlled App Actions:** Keep all permission grants visible and revocable in `Chat menu → Permissions`, keep background/installed tools auditable in `Settings → Apps → Installed`, and never allow a character card, Canvas widget, or Vault app to self-grant permissions.

---

## 9. Accessibility & Theme Adaptability Findings

- **Glass across 5 wallpaper archetypes (Bright, Dark, Saturated Neon, Neutral Grey, Visually Busy):**
  - *Dark & Neutral:* Current glass performs well (`~9:1` to `13:1` contrast).
  - *Bright pastel / white:* `glass.ts` skips neutralization because `spread <= 42`, and desktop `panel ** 3` drops surface opacity to `12–34%`, causing white `#f3f3f6` text to fall below `2.5:1` contrast.
  - *Saturated neon & Visually busy checkerboard:* High-frequency patterns bleed through low-opacity desktop panels unless blur is `>=20px` and surface opacity has a `>=55%` dark-scrim floor.
  - **Fix:** Apply a luminance-keyed scrim floor (`light > 0.65` → mix `>=35%` `#141620`, minimum effective opacity `0.58` on bright/busy scenes) and compute `--ink-on-accent` dynamically via relative luminance (`L > 0.42 ? '#10131c' : '#f8fafc'`).
- **Accessibility checklist gaps:** Global `:focus-visible`, global `prefers-reduced-motion`, `Pop` modal stack + focus trap, `>=44px` mobile touch targets, and `100%` `--ui` scaling compliance across all 13 CSS files.

---

## 10. Prioritized Implementation Roadmap

| Phase | Target | Findings Included | Effort | Verification Gate |
| --- | --- | --- | --- | --- |
| **Phase 0: P0 Ship-Blockers** | 1–2 days | `AUD-01` (undock `Ask`), `AUD-03` (relocate `ComfyUI tools` + `confirm: true`), `AUD-04` (Ovis error card + Notes disabled `.primary`) | S | Zero bounding-box overlap at `320–1920px`; zero ComfyUI controls in Memory; styled error card on bridge fault. |
| **Phase 1: Mobile Ergonomics** | 3–5 days | `AUD-02` (`44px` bottom nav + safe areas), `AUD-05` (`844×390` landscape mobile), `AUD-08` (bottom sheets + Chat menu cleanup), `AUD-13` (`36px` grip), `AUD-15` (`34×32px` alternates), `AUD-16` (inline mobile bubble avatar), `AUD-17` (banner cap) | M | `criticalTargetCount <= 6` on mobile Home/Chat/Menu; physical iPhone/Android keyboard & notch check. |
| **Phase 2: Shared Design System & Glass** | 5–7 days | `AUD-07` (`glass.ts` curve + bright scrim floor + Theme/Appearance parity), `AUD-09` (focus ring, reduced motion, modal stack, `<ConfirmSheet />`), `AUD-10` (`tokens.css` migration), `AUD-11` (`--taskbar-h`), `AUD-23` (Canvas `--bloom-*` token bridge) | L | `>=4.5:1` WCAG AA across all 5 wallpaper archetypes; `<10` radii, `<=3` blurs, 100% `--ui` coverage, zero `confirm()` in chat. |
| **Phase 3: IA & Power-User Scale** | 4–6 days | `AUD-06` (`Switch` vs `Compare` + filter chips + 2-line rows), `AUD-24` (scope-split Settings vs Permissions hub), `AUD-21` (empty `Samplers` picker + sync badges), `AUD-22` (`llama-swap` offline stale state), `AUD-18` (Lorebooks filter list), `AUD-12` (desktop cascade + Tile) | M | `Switch model` `<32px` targets reduced by >80%; 100-entry lorebook filterable; offline runtime never shows unqualified green `Warm`. |
| **Phase 4: Polish & Physical Verification** | 2–3 days | `AUD-14` (Recents scrim/padding), `AUD-19` (Personas shortcut + Chats pluralization), `AUD-20` (Inspector bottom sheet) + full physical phone & laptop LAN verification | S | Full physical-device sign-off across iOS Safari, Android Chrome, and laptop desktop. |

---

## Companion Interactive Mockups & Project Plan Summary

- **Interactive HTML/CSS Prototypes (`docs/audit-prototypes/`):**
  1. `mockup-mobile-chat-menus.html` — Side-by-side Existing vs. Proposed Mobile Chat (`390×844`), bottom nav, and unified bottom sheets.
  2. `mockup-model-management.html` — Scalable 60+ Model Switcher & Custom Model editor (`Switch` vs `Compare`, filter chips, sync badges).
  3. `mockup-unified-settings.html` — Scope-separated OS Settings vs. Active Room/Chat Permissions hub.
  4. `mockup-desktop-chat-windows.html` — Desktop shell (`1366×768`) with unified `36px` taskbar, docked `Ask`, 1-click tiling, and left-attached menus.
  5. `mockup-glass-theme-system.html` — Live adaptive glass & contrast simulator across all 5 wallpaper archetypes + Canvas token inheritance.
- **Project Plan Static HTML Summary:** `data/plan-documents/bloom-ui-audit-summary.html` (CSP-compliant, zero scripts, inline CSS).
