# 09 · Design System Architecture

## Direction

Premium = calm, precise, fast. Neutral surfaces, one confident accent,
generous whitespace, tabular numerals for money, motion that confirms
actions (150–250ms) rather than decorates. Finance-grade legibility beats
decoration; distinctiveness comes from typography and rhythm, not gradients
on every card. (Implementation phase will follow the installed
`frontend-design` / `ui-ux-pro-max` skills for aesthetic direction.)

## Token layer (CSS variables → Tailwind → shadcn)

- `styles/tokens.css` defines semantic CSS vars; shadcn/ui components consume
  them (`--background, --foreground, --card, --primary, --muted, --border,
  --ring, --destructive` + radius scale). Dark mode = `.dark` var swap.
- **Domain-semantic tokens** (the part generic shadcn lacks):
  `--money-in` (green), `--money-out` (red), `--money-transfer` (blue),
  `--budget-ok / --budget-warn / --budget-over`, `--dose-taken / --dose-missed`,
  priority colors P1–P3. Color-blind safety: always pair color with
  icon/sign (`+`/`−`, ▲/▼) — never color alone.
- Spacing/typography scales via Tailwind theme extension; no magic numbers
  in components; density: comfortable (mobile) / compact (desktop tables).

## Typography & numerals

- **en:** Inter (self-hosted, variable). **fa:** Vazirmatn (self-hosted,
  variable) — proper Persian shaping, matching x-height metrics.
- Money/dates always `font-variant-numeric: tabular-nums`.
- Persian digits toggle → `Intl` numbering system (`arabext` vs `latn`),
  applied centrally in `formatMoney`/`formatDate`, never ad-hoc string maps.
- Type scale: 12/14/16/20/24/32; line-height 1.6 for fa (taller script).

## RTL/LTR strategy (bidi without tears)

- `<html dir>` + `lang` switch at runtime from prefs; **logical properties
  everywhere**: Tailwind `ms-/me-/ps-/pe-/start-/end-`, `text-start`.
  Physical `left/right` classes are lint-banned.
- Icons with direction (chevrons, back arrows) flip via `rtl:-scale-x-100`.
- **Numbers and currency stay LTR inside RTL text** (`dir="ltr"` isolate on
  money spans) — `۱۲٬۵۰۰ تومان` must not reorder.
- Charts: Recharts axis orientation flips for fa; tested in both dirs.
- Mirroring exceptions: media playback, phone numbers, code — never mirrored.

## Component inventory

**Primitives (`components/ui/`, shadcn-owned):** button, input, select,
dialog, sheet (mobile drawers), popover, dropdown, tabs, toast, table,
calendar grid, command (palette), skeleton, badge, switch, tooltip.

**Shared domain components (`components/shared/`):**
| Component | Purpose |
|---|---|
| `MoneyText` / `AmountInput` | signed/colored display; keypad-friendly input, Rial/Toman aware, group separators as you type |
| `DateField` / `DateRangePicker` | dual-calendar picker, one API (`calendar` prop) |
| `RecurrenceEditor` | plain-language rule builder ("every month on the 15th") |
| `EntityPicker` | account/category/project/task combobox (search + create) |
| `QuickAdd` | global capture bar → expense/task/note/event intent detection |
| `EmptyState`, `UndoToast`, `SyncDot`, `LockScreen` | cross-cutting UX |

Rule: a component moves to `shared/` only at its second consumer.

## Interaction & accessibility (WCAG 2.2 AA)

- Keyboard-first: `Cmd/Ctrl+K` palette, `N` quick-add, full focus-visible
  rings, dialog focus traps (shadcn/Radix gives this for free).
- Touch targets ≥ 44px; mobile nav = bottom tab bar (5 modules + more),
  desktop = collapsible sidebar. Breakpoints: sm 640 / md 768 / lg 1024.
- `prefers-reduced-motion` respected globally; toasts polite-announced
  (`aria-live`); charts have text summaries for screen readers.
- Skeletons for query load; undo toasts instead of confirm dialogs for
  reversible deletes; confirm only for irreversible (replace-restore).

## Verification

Playwright visual smoke in **four modes**: en-LTR-light, fa-RTL-dark,
mobile viewport, desktop — plus axe-core checks in CI (a11y regressions
fail the build).
