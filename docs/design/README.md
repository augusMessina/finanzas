# Finanzas design system

The look of the desktop app: colours, type, shapes, charts and copy.

The app itself is the reference for how each screen looks.

- **Implementation:** `apps/desktop/src/renderer/src/index.css` holds the tokens (exposed to Tailwind through `@theme inline`) and the component classes. Category colours and icons are in `lib/categories.tsx`; money and date formatting in `lib/format.ts`.

## Where each screen lives

| Screen | Code (`apps/desktop/src/renderer/src/`) |
|---|---|
| App shell, sidebar and sync states | `App.tsx`, `components/Sidebar.tsx` |
| Overview, with its banners and empty/loading states | `pages/Overview.tsx`, `components/StatusBanners.tsx` |
| Transactions and the recategorize popover | `pages/Transactions.tsx`, `components/CategoryPicker.tsx` |
| Categories | `pages/Categories.tsx` |
| Evolution | `pages/Evolution.tsx` |
| Investments and the detail of each one | `pages/Investments.tsx`, `pages/InvestmentDetail.tsx` |
| Accounts and the connect-bank dialog | `pages/Accounts.tsx`, `components/ConnectBank.tsx` |
| Settings (six sections) | `pages/settings/` |
| Onboarding (four steps) | `pages/Onboarding.tsx` |

## Tokens

Dark is the default; light mode overrides the same variables. They are defined in `index.css` on `:root` and `:root.light`, and exposed to Tailwind with `@theme inline`.

| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#0D1220` | `#F2F4F8` | Window background |
| `--panel` | `#151B2B` | `#FFFFFF` | Cards, popovers, selected nav item |
| `--panel2` | `#1E2639` | `#EDF0F5` | Hover rows, default buttons, inputs, skeletons |
| `--line` | `#283149` | `#DFE3EC` | Dividers, switch off-state |
| `--text` | `#EDF0F7` | `#111726` | |
| `--muted` | `#8E98AF` | `#5A647B` | Secondary text, labels |
| `--accent` | `#7B93FF` | `#3D5AFE` | Primary buttons, links, focus ring, active nav icon |
| `--accent-ink` | `#0B1020` | `#FFFFFF` | Text on accent |
| `--in` / `--in-bg` | `#3DD68C` / `rgba(61,214,140,.12)` | `#067A55` / `#E3F6EE` | Money in, success |
| `--warn` / `--warn-bg` | `#F2B84B` / `rgba(242,184,75,.10)` | `#8A5700` / `#FFF2D4` | Consent expiring, stale backup |
| `--danger` / `--danger-bg` | `#FF7A7A` / `rgba(255,122,122,.10)` | `#C62828` / `#FDEBEB` | Real failures only |
| `--track` | `rgba(255,255,255,.06)` | `rgba(17,23,38,.06)` | Bar-chart tracks |
| `--shadow` | none | `0 1px 2px rgba(17,23,38,.05), 0 0 0 1px rgba(17,23,38,.04)` | Cards (light only) |
| `--pop-shadow` | `0 16px 48px rgba(0,0,0,.45), 0 0 0 1px #283149` | `0 16px 48px rgba(17,23,38,.16), 0 0 0 1px #DFE3EC` | Popovers, toasts, dialogs |

**Colour rules**
- Money in is shown in `--in`. Money out uses the normal text colour, not red.
- Red is reserved for real problems: a failed sync, an expired consent, a destructive action.
- Internal transfers and pending movements are shown in muted text. Pending movements are also italic.

**Theme**
- Settings offers System, Light and Dark.
- The setting drives Electron's `nativeTheme`, and System follows the OS.
- The `light` class on the root element follows `prefers-color-scheme` (`main.tsx`).

## Shape and spacing

- **Cards:** radius 20px, padding 20–22px, no border. Light mode uses `--shadow`; dark mode relies on the panel colour alone.
- **Pill radius (999px):**
  - Buttons: heights 32 (sm), 36 (default) and 44 (lg).
  - Chips: 36.
  - The segmented control.
  - Badges: 24.
  - The month picker and the search box.
- **12px radius:** inputs (height 40), table and list rows, nav items.
- **Popovers** use radius 16.
- **Gaps:** 16px between cards. The main area is padded 20px top, 32px sides and 40px bottom.
- **Sidebar:** 232px wide.
- **Settings sub-nav:** 200px wide.
- **Focus:** a 2px `--accent` outline with a 2px offset on `:focus-visible`.
- **Scrollbars:** a rounded thumb in `--muted`, with no track or arrows.
  - The page (`.scroll-page`): 6px, 8px under the pointer, in a 14px lane.
  - Everything else that scrolls: 4px, 6px under the pointer, in a 10px lane. Lists use `.scroll-list`, with a negative right margin so the bar sits in the container's padding and the rows stay aligned.
  - Opacity 50% at rest, 80% on hover, 100% while dragging. Only the colour fades (150ms in, 100ms on grab, 200ms out); `lib/scrollbars.ts` sets the state.
  - Never set `scrollbar-width` or `scrollbar-color`: Chromium then ignores the custom styles.
- **Changing month or period:** graphs move in time (maths in `lib/glide.ts`): another month slides them along, a longer or shorter period zooms them. They don't morph, because a month's value hasn't changed. Axis labels that both periods share stay; the rest fade out before the new ones fade in. Same stiffness as the odometer, with no overshoot, and quick clicks merge into one movement.
- **Reduced motion:** honour `prefers-reduced-motion` by turning off the shimmer, the spinner and transitions.

## Type

Use one family, **Manrope** (weights 400–800). It is bundled with `@fontsource-variable/manrope`, so the app does not depend on Google Fonts.

| Role | Size / line-height | Weight | Tracking |
|---|---|---|---|
| Base | 14 / 1.45 | 400–600 | 0 |
| h1 (page title) | 28 / 1.2 | 800 | −0.025em |
| h2 (card title) | 16 / 1.3 | 700 | −0.01em |
| Label / meta | 13 | 600 | muted colour |
| Small / table head | 12 | 600–700 | muted colour |
| Hero number (net worth) | 52 / 1.05 | 800 | −0.035em; decimals at 0.55em, weight 700, muted |
| KPI number | 28 / 1.15 | 800 | −0.03em; decimals as above |

Every number uses `font-variant-numeric: tabular-nums`. Avoid all-caps labels.

## Money and dates

Always format through `lib/format.ts`. It follows the app language (English, Spanish or French), with the OS region when it matches.

- **Money:** always in euros except for unit prices, with thousands grouped: `1.680,00 €` in Spain, `€1,680.00` in Ireland.
  - Negatives use the true minus sign `−` (U+2212), not a hyphen.
  - On the hero and KPI numbers, the decimals go in a smaller span.
- **Signs:** money in shows `+`; money out shows `−`; transfers show no sign and muted text.
- **Dates:** short, such as "28 oct 2026" in Spanish. Recent times read "Today 09:12" or "Yesterday 21:12", and the month picker "November 2026".

## Categories

The default categories are defined in `packages/core/src/categorize/seed.ts`, named in the language of the first run. Each category has a colour and a lucide icon. The icon sits in a 36px circle (28px when small) whose background is the colour with `2E` alpha appended (about 18%), and whose foreground is the colour itself. In light mode, darken the icon with `filter: brightness(.7) saturate(1.4)`.

| Category | Colour | lucide icon |
|---|---|---|
| Groceries | `#F5A524` | `ShoppingCart` |
| Housing/Rent | `#9B87F5` | `House` |
| Utilities | `#22B8CF` | `Zap` |
| Eating out | `#F472B6` | `Utensils` |
| Transport | `#60A5FA` | `Car` |
| Travel | `#2DD4BF` | `Plane` |
| Subscriptions | `#E879F9` | `Repeat` |
| Health | `#FB7185` | `Heart` |
| Insurance | `#94A3B8` | `Shield` |
| Leisure | `#FACC15` | `Ticket` |
| Shopping | `#FB923C` | `ShoppingBag` |
| Cash | `#A3E635` | `Banknote` |
| Bizum (Spanish only) | `#38BDF8` | `Smartphone` |
| Bank fees | `#A8A29E` | `Receipt` |
| Taxes | `#C084FC` | `Landmark` |
| Salary | `#34D399` | `Briefcase` |
| Interest | `#4ADE80` | `Percent` |
| Other income | `#86EFAC` | `CirclePlus` |
| Other | `#9CA3AF` | `Ellipsis` |
| Uncategorized | `#8E98AF` | `CircleHelp` |

The category editor's icon picker also offers `Coffee`, `Book`, `Gift`, `GraduationCap` and `Music`. Its 16 colours are `SWATCHES` in `lib/categories.tsx`.

Account colours, used in the net-worth split and stacked chart, are assigned in order from an accent-blue ramp (`ACCOUNT_RAMP` in `lib/categories.tsx`).

## Charts (`Plot.tsx`, `MonthCharts.tsx`)

- **Lines:** smooth curves that never overshoot the points, stroke width 2–2.5, no dots except on the hovered point. Area fill is the stroke colour at about 16% opacity, solid or fading down.
- **Axes:** no gridlines, or very faint `--line` ones. Axis text is 12px `--muted` with no axis lines.
- **Bars:** rounded top corners (radius 4–6). Income is drawn in `--in` and spending in `--text` at 55% opacity. In Evolution the savings rate is a line on a second axis.
- **Category bars on Overview:** an 8px `--track` with a fill in the category colour. A negative net value, such as Bizum with more returns than spending, shows the text "Refunds exceed spending" instead of a bar.
- **Categories heatmap:** a CSS grid. Cell background is the category colour, with opacity scaled to the amount.
- **Tooltips:** `--panel` background, `--pop-shadow`, radius 12. Format amounts with the money formatter.

## Components

The design's classes (`.card`, `.btn`, `.seg`, `.badge`, `.cbadge`, `.chip`, `.switch`, `.input`, `.banner`, `.skel`…) are defined once in `index.css`. React wrappers are in `components/ui.tsx`. Popovers, dialogs and menus use Radix primitives (`radix-ui`) styled with these classes; toasts use `sonner`; charts are drawn by hand in `components/Plot.tsx` and `components/MonthCharts.tsx`.

## Copy

The app is in English, Spanish and French, in sentence case. Every text lives in the locale files, never in the components: see [Translations](../development.md#translations). Errors state what happened and what happens next. Empty states end with one clear action. Keep new wording consistent with the existing screens, in all three languages.
