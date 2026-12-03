---
name: "Partner Voting Board"
description: "A calm, architectural frosted-glass design system for a luxury furniture wishlist and partner second-opinion web app."
---

## Overview

Partner Voting Board is a collaborative wishlist and second-opinion experience for a premium online furniture store. A shopper curates named wishlists, shares a private link with their partner (no account required), and reviews Love / Maybe / Not For Us votes before adding agreed pieces to the cart in one tap. The store team manages boards, votes, revenue, and customers in a calm admin workspace.

The visual language pairs **frosted translucent glass panels** over **soft, nearly still ambient color fields** with **warm editorial typography**. Furniture photography is always the hero: glass frames the imagery and never blurs or obscures product photos. Generous whitespace, large rounded corners (14–20px), and gentle depth keep the interface unhurried and tactile. No neon, no rainbow gradients, no heavy drop shadows.

## Colors

The palette anchors on a warm **Terracotta Sienna** accent (`#7C341F` light / `#FFB5A0` dark) paired with warm limestone neutrals (`#F8F5F2` light / `#161413` dark) and subtle **Eucalyptus Sage** (`#1F6B4E`) for Love/positive verdicts. Every foreground text role clears WCAG AA (4.5:1+) against both its glass surface and its solid reduced-transparency fallback.

- **Glass Surfaces (Light Mode):**
  - Subtle: `rgba(255, 255, 255, 0.55)` with `blur(16px)` (Fallback: `#F4F0EC`)
  - Regular: `rgba(255, 255, 255, 0.65)` with `blur(20px)` (Fallback: `#F9F6F3`)
  - Strong: `rgba(255, 255, 255, 0.78)` with `blur(24px)` (Fallback: `#FFFFFF`)
  - Glass Border: `1px solid rgba(255, 255, 255, 0.40)` (inner highlight) + `1px solid rgba(34, 26, 24, 0.06)`
- **Glass Surfaces (Dark Mode):**
  - Subtle: `rgba(28, 24, 23, 0.42)` with `blur(16px)` (Fallback: `#201C1B`)
  - Regular: `rgba(32, 27, 26, 0.52)` with `blur(20px)` (Fallback: `#262120`)
  - Strong: `rgba(38, 32, 30, 0.68)` with `blur(24px)` (Fallback: `#2E2826`)
  - Glass Border: `1px solid rgba(255, 255, 255, 0.12)`

```yaml
colors:
  accent: "#7C341F"
  accent-hover: "#662816"
  accent-pressed: "#521E0F"
  love: "#1F6B4E"
  maybe: "#8A611C"
  not-for-us: "#8C4A4A"
  success: "#1F6B4E"
  warning: "#946316"
  error: "#A63333"
  info: "#2B5B7A"
  light:
    primary: "#7C341F"
    on-primary: "#FFFFFF"
    primary-container: "#F5E3DC"
    on-primary-container: "#5A1B08"
    secondary: "#6E5850"
    on-secondary: "#FFFFFF"
    secondary-container: "#EFE5E1"
    on-secondary-container: "#382E2C"
    tertiary: "#005450"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#DFF2EF"
    on-tertiary-container: "#003734"
    background: "#F5F1ED"
    on-background: "#221A18"
    surface: "#F9F6F3"
    on-surface: "#221A18"
    surface-variant: "#EDE6E1"
    on-surface-variant: "#54433E"
    surface-container-low: "#F4F0EC"
    surface-container: "#F9F6F3"
    surface-container-high: "#FFFFFF"
    outline: "#7A6A65"
    outline-variant: "#DED5D0"
    love-tint: "#E3F2EC"
    on-love-tint: "#134733"
    maybe-tint: "#F7EEDB"
    on-maybe-tint: "#5E400E"
    not-for-us-tint: "#F5E4E4"
    on-not-for-us-tint: "#612E2E"
    success-tint: "#E3F2EC"
    warning-tint: "#F7EEDB"
    error-tint: "#F8E1E1"
    info-tint: "#E1EEF5"
    ambient-1: "#EAD9CF"
    ambient-2: "#DCE4DF"
    ambient-3: "#E7DFD3"
    error: "#A63333"
    on-error: "#FFFFFF"
  dark:
    primary: "#FFB5A0"
    on-primary: "#4A1506"
    primary-container: "#5A2414"
    on-primary-container: "#FFDBD1"
    secondary: "#D9C3BB"
    on-secondary: "#382A25"
    secondary-container: "#3A312E"
    on-secondary-container: "#EDE0DB"
    tertiary: "#81D5CE"
    on-tertiary: "#003734"
    tertiary-container: "#183C39"
    on-tertiary-container: "#B2ECE6"
    background: "#161312"
    on-background: "#F2ECE9"
    surface: "#221D1C"
    on-surface: "#F2ECE9"
    surface-variant: "#332B29"
    on-surface-variant: "#CBBFB9"
    surface-container-low: "#1D1918"
    surface-container: "#262120"
    surface-container-high: "#302A28"
    outline: "#9C8E89"
    outline-variant: "#3D3532"
    love-tint: "#19382C"
    on-love-tint: "#9CE0C4"
    maybe-tint: "#3B2E17"
    on-maybe-tint: "#F2CFA0"
    not-for-us-tint: "#3D2424"
    on-not-for-us-tint: "#F0B6B6"
    success-tint: "#19382C"
    warning-tint: "#3B2E17"
    error-tint: "#422020"
    info-tint: "#1B3242"
    ambient-1: "#33211B"
    ambient-2: "#1C2925"
    ambient-3: "#2B251E"
    error: "#F29999"
    on-error: "#4A1212"
```

## Typography

**Gelasio** (editorial serif) brings architectural warmth to Display and H1–H2 headings. **PT Sans** (humanist sans-serif) handles UI controls, body copy, and H3–H4 subheadings with crisp legibility on frosted glass. **Red Hat Mono** supports tabular prices and KPIs alongside `font-variant-numeric: tabular-nums`.

Iconography uses **Material Symbols Outlined** at two weights: `300` (Light) for resting states and navigation, and `500` (Medium) for active states and primary actions.

```yaml
typography:
  display:
    fontFamily: "Gelasio"
    fontSize: 48px
    fontWeight: 600
    lineHeight: 54px
    letterSpacing: -0.5px
  display-mobile:
    fontFamily: "Gelasio"
    fontSize: 32px
    fontWeight: 600
    lineHeight: 38px
    letterSpacing: -0.25px
  h1:
    fontFamily: "Gelasio"
    fontSize: 36px
    fontWeight: 600
    lineHeight: 44px
    letterSpacing: -0.35px
  h1-mobile:
    fontFamily: "Gelasio"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 34px
    letterSpacing: -0.2px
  h2:
    fontFamily: "Gelasio"
    fontSize: 28px
    fontWeight: 500
    lineHeight: 34px
    letterSpacing: -0.2px
  h3:
    fontFamily: "PT Sans"
    fontSize: 22px
    fontWeight: 700
    lineHeight: 28px
    letterSpacing: -0.1px
  h4:
    fontFamily: "PT Sans"
    fontSize: 18px
    fontWeight: 700
    lineHeight: 24px
    letterSpacing: 0px
  body-lg:
    fontFamily: "PT Sans"
    fontSize: 17px
    fontWeight: 400
    lineHeight: 26px
    letterSpacing: 0px
  body-md:
    fontFamily: "PT Sans"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  body-sm:
    fontFamily: "PT Sans"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 19px
    letterSpacing: 0px
  label:
    fontFamily: "PT Sans"
    fontSize: 13px
    fontWeight: 700
    lineHeight: 18px
    letterSpacing: 0.1px
  caption:
    fontFamily: "PT Sans"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0.1px
  eyebrow:
    fontFamily: "PT Sans"
    fontSize: 11px
    fontWeight: 700
    lineHeight: 14px
    letterSpacing: 1.2px
  price:
    fontFamily: "PT Sans"
    fontSize: 16px
    fontWeight: 700
    lineHeight: 20px
    letterSpacing: 0px
    fontFeature: "tnum"
  kpi-numeric:
    fontFamily: "Gelasio"
    fontSize: 32px
    fontWeight: 600
    lineHeight: 36px
    letterSpacing: -0.3px
    fontFeature: "tnum"
```

## Layout & Spacing

A strict **4px base unit** governs all internal component padding and page-level rhythm.
- **Desktop (>= 1024px):** 12-column fluid grid inside a 1280px max-width container, 24px gutters, 32px page margins.
- **Tablet (640px – 1023px):** 8-column grid, 20px gutters, 24px page margins.
- **Mobile (< 640px):** 4-column grid, 16px gutters, 16px page margins.

```yaml
spacing:
  space-1: 4px
  space-2: 8px
  space-3: 12px
  space-4: 16px
  space-5: 20px
  space-6: 24px
  space-8: 32px
  space-10: 40px
  space-12: 48px
  space-16: 64px
```

## Elevation & Depth

Depth is created through **translucency, hairline inner borders, and soft ambient shadows** rather than heavy dark drop shadows.
- **Blur Levels:** `blur(16px)` (subtle chips/bars), `blur(20px)` (regular cards/inputs), `blur(24px)` (strong overlays/modals/drawers).
- **Shadows (Light Mode):** Soft ambient `0 12px 36px -8px rgba(34, 26, 24, 0.08)` for cards; `0 24px 56px -12px rgba(34, 26, 24, 0.14)` for modals and floating action pills.
- **Shadows (Dark Mode):** `0 16px 40px -8px rgba(0, 0, 0, 0.45)` paired with crisp `rgba(255, 255, 255, 0.12)` top-edge highlights.
- **Image Rule:** Product photography is never covered by blur; glass controls sit cleanly in corners or below the image frame.

## Shapes

Generous, architectural corners soften the grid and echo upholstered furniture silhouettes.

```yaml
rounded:
  sm: 8px
  DEFAULT: 14px
  md: 14px
  lg: 20px
  pill: 9999px
```

## Motion & Micro-interaction

Motion is calm, physical, and unhurried. Interactive state changes land in 140ms; overlays decelerate smoothly into place; vote cards respond to drag and flip with a gentle spring curve.

```yaml
motion:
  state-change:
    duration: 140ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-enter:
    duration: 280ms
    delay: 0ms
    timingFunction: cubic-bezier(0.16, 1, 0.3, 1)
  surface-exit:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.4, 0, 1, 1)
  card-swipe:
    duration: 360ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  card-flip:
    duration: 420ms
    delay: 0ms
    timingFunction: cubic-bezier(0.34, 1.25, 0.64, 1)
  heart-pop:
    duration: 260ms
    delay: 0ms
    timingFunction: cubic-bezier(0.34, 1.56, 0.64, 1)
```

## Voice & Content Strategy

Copy is **warm, plain, and confident**, written in the second person ("you").
- **Buttons:** Title Case verb + noun (*Get a Second Opinion*, *Add to Cart*, *Add Loved to Cart*, *Save to Board*).
- **Punctuation:** No emoji, no exclamation marks.
- **Formatting:** Prices use comma thousands without trailing `.00` for whole dollars (`$1,299`).
- **States:** Empty states explain what goes here and offer one clear next step; errors state what happened and how to fix it.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Chip** → `@components/chip.html` — `chip-action`, `chip-input`, `chip-with-icon`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
