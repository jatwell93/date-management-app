# PharmIQ design kit

One folder that gives any PharmIQ tool the same brand, for people and for design tools.

## Install or update

From this repo:

```bash
node brand-identity/setup.mjs --project ../my-app --name "My App"
```

Or copy the `brand-identity/` folder into a project and run `node brand-identity/setup.mjs` there.

| File in the project | What setup does |
|---|---|
| `brand-identity/` | Copies the kit. Extra old files are listed, not deleted. |
| `PRODUCT.md` | Created if missing. Never overwritten. |
| `DESIGN.md` | Generated. A re-run keeps the block between `app:start` and `app:end`. |
| `design-system/pharmiq/MASTER.md` | Same as `DESIGN.md`. |

A `DESIGN.md` or `MASTER.md` that setup did not write is left alone. `--force` replaces it and keeps a `.bak` copy.

## Then design

**impeccable**

1. `/impeccable init` to fill the TODOs in `PRODUCT.md`.
2. Describe the app in the app block of `DESIGN.md`.
3. `/impeccable shape`, `/impeccable critique`, `/impeccable polish` and so on.

Do not run `/impeccable document` over `DESIGN.md` without choosing **merge**: it derives a design system from the current code, which may not match the brand yet.

**ui-ux-pro-max**

Ask it to read `design-system/pharmiq/MASTER.md` first. It supplies UX, accessibility, chart and stack guidance; the brand's colour and type are already decided.

## Using the values in code

- Plain CSS: import `fonts.css`, then `design-tokens.css`.
- Tailwind or JS: read `design-tokens.json`.
- React logo: `logo/Logo.tsx`. Elsewhere: the SVGs in `logo/`.

## Changing the brand

Edit it in the brand repo, not in a project copy. Change `design-tokens.json` and `design-tokens.css` together, then `brand-guidelines.md` and `templates/`. Run `node scripts/check-kit.mjs`, then re-run setup in each app.

## Known gaps in existing apps

The kit has moved ahead of what `date-management-app` shipped: it now uses Atkinson Hyperlegible Next, warm greys and new dark mode and contrast values. Apps need moving across. Also to fix there:

- Its `--space-1` is 8px; the kit uses 4px (Tailwind's numbering). Do not swap its token file for the kit's without checking spacing.
- It declares Source Code Pro but does not load it.
- Its `DESIGN.md` bans true white while its `surface-1` is `#FFFFFF`. The kit allows white.

Pay Checker uses Source Sans 3 and needs moving to Atkinson Hyperlegible Next.
