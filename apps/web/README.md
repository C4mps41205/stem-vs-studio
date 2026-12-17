# Web Design Foundation

The web app uses Tailwind CSS 4 through the Vite plugin. Keep shared visual values in `src/style.css` and reuse them as Tailwind utilities instead of adding one-off colors or duplicate CSS declarations.

## Semantic theme tokens

| Token | Use |
| --- | --- |
| `canvas` | Main page and input background |
| `panel`, `panel-raised` | Layered surfaces and selected navigation |
| `line` | Borders and dividers |
| `primary`, `muted` | Main and supporting text |
| `accent`, `accent-strong` | Restrained teal actions and focus |
| `font-sans` | Shared interface typeface stack |

Use the corresponding utilities such as `bg-canvas`, `bg-panel`, `border-line`, `text-primary`, `text-muted`, and `text-accent`. Use Tailwind's standard spacing scale (`p-*`, `px-*`, `gap-*`, and related utilities) rather than introducing arbitrary spacing values.

## Shared primitives

- `BaseButton.vue` provides primary, secondary, and ghost variants with a consistent focus and disabled treatment.
- `BaseInput.vue` requires a visible label and supports standard input types, descriptions, and `v-model`.
- `BaseCard.vue` supplies the shared bordered surface.
- `StatusBadge.vue` presents the supported processing states with consistent semantic colors.

Keep controls keyboard-operable, retain visible focus indicators, and check layouts at narrow viewport widths when adding screens.

## Build

From this directory, run:

```bash
npm run build
```
