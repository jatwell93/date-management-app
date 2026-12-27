---
name: PharmIQ
description: "Infrastructure for Choice. Clarity for Growth."
colors:
  teal: "#0F766E"
  teal-hover: "#115E59"
  teal-active: "#134E4A"
  teal-wash: "#F0FDFA"
  teal-muted: "#CCFBF1"
  amber: "#D97706"
  warning-text: "#92400E"
  success: "#10B981"
  success-text: "#047857"
  critical: "#DC2626"
  critical-text: "#B91C1C"
  info: "#0EA5E9"
  info-text: "#0369A1"
  dead-stock: "#8B5CF6"
  dead-stock-text: "#6D28D9"
  border-control: "#8A837E"
  ink: "#0F172A"
  ink-muted: "#57534E"
  ink-meta: "#716B66"
  ink-subtle: "#A8A29E"
  surface-1: "#FFFFFF"
  surface-2: "#FAFAF9"
  surface-3: "#F5F5F4"
  surface-4: "#E7E5E4"
  canvas-dark: "#070E1A"
  dark-surface-1: "#0F172A"
  dark-surface-2: "#1E293B"
  ink-on-dark: "#F1F5F9"
typography:
  display:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: "clamp(36px, 5vw, 64px)"
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: "-0.015em"
  headline:
    fontFamily: "'Atkinson Hyperlegible Next', sans-serif"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "0"
  title:
    fontFamily: "'Atkinson Hyperlegible Next', sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: 1.35
  body:
    fontFamily: "'Atkinson Hyperlegible Next', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "'Atkinson Hyperlegible Next', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.3
  mono:
    fontFamily: "'Source Code Pro', Menlo, Monaco, Consolas, monospace"
    fontSize: "13px"
    fontWeight: 400
rounded:
  sm: "4px"
  md: "6px"
  lg: "12px"
  xl: "16px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  section: "96px"
components:
  button-primary:
    backgroundColor: "{colors.teal}"
    textColor: "{colors.surface-1}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 16px"
  button-primary-hover:
    backgroundColor: "{colors.teal-hover}"
  input:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 12px"
  card:
    backgroundColor: "{colors.surface-1}"
    rounded: "{rounded.lg}"
    padding: "24px"
  badge:
    rounded: "{rounded.full}"
    padding: "2px 10px"
---

<!-- pharmiq-kit:generated
Written by brand-identity/setup.mjs. Re-running setup replaces everything except
the block between app:start and app:end. Change shared brand rules in the kit.
-->

# Design System: PharmIQ

## Overview

PharmIQ builds free and paid tools for Australian community pharmacy. They should feel like one family of expert pharmacy infrastructure: calm, authoritative, precise, reliable and commercially aware. Never playful, sterile, over-decorated, or an undifferentiated blue healthcare dashboard.

Sources, in order of authority:

1. `brand-identity/brand-guidelines.md`: voice, logo, imagery, full rationale.
2. `brand-identity/design-tokens.css` and `design-tokens.json`: exact values.
3. This file: the summary design tools load.

Pick the register for the surface being designed:

| Register | For | Character |
|---|---|---|
| Owner product UI | Dashboards, stock and reporting tools used by owners, pharmacists and dispensary staff | Light first, dense enough for repeated work, familiar patterns |
| Worker tools | Mobile-first tools for staff, such as Pay Checker | Light, single column, warm plain language, on the worker's side |
| Marketing | Website, landing pages, launch and social material | Mint and white bands, Fraunces headlines; dark canvas only for launches |

All three share one palette and one type stack.

### This app

<!-- app:start -->
**Expiry Mate by PharmIQ**: expiry date management and markdowns for Australian community pharmacy (`expirymate.com.au`). Register: **owner product UI**, light mode only (no theme toggle). Product context is in `PRODUCT.md`.

**Users and devices.** Independent pharmacists, owners, store managers and assistants, including multi-site networks, working a shift and often interrupted. Desktop and tablet in the dispensary; phones and rugged handheld PDTs on the shop floor, on small screens, used one-handed and sometimes with gloves. Roles: Admin, Manager, Team Member.

**Core jobs**

- Scan stock for expiry dates during store walks, by camera or PDT scanner, including offline.
- Review expiring and expired stock, run the markdown worklist and calculator, write off expired items.
- Claim supplier credits and read overview and usage reports, including printed ones.
- Import products and expiry dates by CSV.
- Manage users, store areas, settings and the subscription.

**Voice.** Precise, short and direct. Say "pharmacy operations" and "your dispensary", not "healthcare journey".

**App-specific components** (in `frontend/src/`)

- Shared primitives in `components/ui/`: extend these; do not build parallel ones.
- Shell: `components/AppNav.tsx` (top navigation with Reports, Manage and account menus; a drawer below `lg`).
- Handheld mode: `layouts/HandheldLayout.tsx` and `components/HandheldScanToolbar.tsx` (sync status, queue length, sync mode). Styles are in `styles/handheld.css` and `theme/scanner-adaptation.css`. `?forceHandheld=true` turns it on for testing.
- Scan flow: `pages/ScanPage.tsx` and `pages/scan/`.
- Print layout: `theme/print-reports.css`.
- Sign-in and account screens are Clerk components, styled by `components/ClerkAuthPage.tsx` and `globals.css`.

**Token sources in code:** `theme/design-tokens.css`, `theme/design-tokens.json` (read by `frontend/tailwind.config.js`), `theme/semantic-tokens.ts` and the variables in `globals.css`. These still hold the pre-kit brand (Outfit, Inter, cool greys). Where they differ from this file, this file wins.

**Approved deviations:** none.
<!-- app:end -->

## Colors

Use semantic tokens in code, not raw hex.

### Primary

Teal `#0F766E` carries primary actions, links, focus, active navigation, selection and the first chart series. Hover `#115E59`, pressed `#134E4A`, selected fills `#F0FDFA` or `#CCFBF1`.

### Secondary

Amber `#D97706` means real urgency only: expiry warnings, dead-stock flags, discrepancies, pending states.

### State colours

Success `#10B981`, critical `#DC2626`, info `#0EA5E9`, dead stock `#8B5CF6`. As text on a tint use success `#047857`, warning `#92400E`, critical `#B91C1C`, info `#0369A1`, dead stock `#6D28D9`. For a warning fill behind white text use `#B45309`. In dark mode, teal fills stay as they are and text lightens (see the tokens).

### Neutral

Navy ink `#0F172A`; warm greys: secondary `#57534E`; readable meta `#716B66`; `#A8A29E` is decorative only. Light surfaces run `#FFFFFF`, `#FAFAF9`, `#F5F5F4`, `#E7E5E4`. Marketing alternates white with mint `#F0FDFA` and closes on `#CCFBF1`; launch moments may use canvas `#070E1A` with surfaces `#0F172A` and `#1E293B`. Product dark mode, where an app offers it, uses `#0F172A` as the base.

### Named Rules

- **Scarce amber.** More than one amber element at rest in a viewport means the hierarchy is wrong.
- **Teal is an action.** Do not use it for section backgrounds or decoration.
- **Never colour alone.** Pair every state colour with a label, icon or structure.

## Typography

Atkinson Hyperlegible Next for headings, body, data and forms; it keeps look-alike characters apart. Fraunces for marketing headlines and worker-tool titles only. Source Code Pro for codes and batch numbers. Load them with `brand-identity/fonts.css` or self-host.

### Hierarchy

- **Display** (Fraunces 600, 28 to 64px): marketing headlines and worker-tool titles. Not for controls or dense product screens.
- **Headline** (Atkinson 700, 28px): page and section headings.
- **Title** (Atkinson 600, 18px): card and panel headings.
- **Body** (Atkinson 400, 16px): never below 16px on mobile. Tables may use 14 to 15px on desktop.
- **Label** (Atkinson 500, 14px): buttons, form labels, navigation.
- **Eyebrow** (Atkinson 600, 12px, uppercase, +0.1em): the only positive tracking.

Use `font-variant-numeric: tabular-nums` on every data value.

## Layout

4px spacing grid. Product UI: sidebar (240px, collapsed 60px) and top bar (60px) on desktop, compact navigation on tablet, single column with drawer or bottom bar on phones and handhelds; content max width 1280px. Cards pad 20 to 24px. Marketing sections pad 96px vertically (64px on mobile).

Touch targets are at least 44px, and 48px on barcode scanner flows, including small pharmacy PDT screens.

Motion communicates state: 150 to 250ms, no choreographed page loads, respect reduced motion.

## Elevation & Depth

Depth comes from adjacent surfaces and 1px hairlines (`rgba(28,25,23,0.09)` rows, `rgba(28,25,23,0.15)` cards). Shadows are a last resort, for dropdowns, dialogs and hover lift. Marketing sections are separated by full-width mint and white bands, not cards or shadows. On the dark canvas use surface lift and at most one teal or amber radial glow per section.

## Shapes

4px tags, 6px buttons and inputs, 12px cards, panels and dialogs, 16px large screenshot frames, full for badges and avatars. Never pill-round a primary button.

## Components

- **Buttons:** 36px high, 44px on touch. Primary is teal with white Atkinson 600. One primary action per view. Disabled is grey, never a faded or unchanged teal.
- **Inputs:** 36px high, 44px on touch, 16px text, `#8A837E` outline, teal focus ring.
- **Cards:** white on a hairline. Do not nest cards.
- **Tables on handhelds:** stack each row as a labelled block.
- **Badges:** pill with a text label.
- **Navigation:** active item is a teal wash with teal text and icon.
- **States:** every interactive element has default, hover, focus, active, disabled, loading and error states. Prefer skeletons to spinners inside content. Empty states say what to do next.
- **Icons:** Lucide, 1.5px stroke.
- **Logo:** files in `brand-identity/logo/`. Do not redraw or retype it.

## Do's and Don'ts

Do:

- Lead with the next action and the business outcome.
- Use familiar tables, forms, tabs and filters before inventing controls.
- Show sync, scan and error states clearly.
- Meet WCAG AA, with visible focus and keyboard access.

Don't:

- Use gradient text, decorative glassmorphism, side-stripe accent borders, nested cards or rows of identical cards.
- Put marketing hero patterns or vanity metrics inside authenticated workflows.
- Use true black, white text on `#D97706`, or muted grey for information.
- Add typefaces or accent colours for a single app.
