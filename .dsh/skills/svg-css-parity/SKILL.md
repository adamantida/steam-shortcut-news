---
name: svg-css-parity
description: Use when an SVG mockup is turned into CSS/React and the motion must match the mockup — verify every effect (aura, rays, animated border, shimmer, pulse, progress fill) in the real client, catch effects hidden behind icons or clipped by overflow, one-shot hover animations that vanish, specificity conflicts and reduced-motion gaps, and record a parity matrix before shipping.
version: "1.0.0"
metadata:
---

# SVG → CSS parity and animation verification

An SVG mockup is a contract. If the mockup shows a glow, rays, a moving border,
a shimmer or a pulse, the app must implement it with the same trigger, the same
kind of loop and a visible result — or the difference must be written down and
approved. "The class is in the CSS" is not evidence; a rendered frame is.

This skill is the project-specific companion to `review-animations`
(Emil Kowalski's motion review; see `../review-animations/SKILL.md` and
`../review-animations/STANDARDS.md`). Use that skill for the craft bar; use this
one for SVG → app fidelity and the live check.

## When to use

- You created `build/mockups/*.svg` and implemented the same surface in
  `frontend/core/ui-css.ts` + a component.
- The user says "the animation is wrong", "the rays are missing", "the effect
  disappears", "it is not like the mockup" or "there are no animations".
- Before a release that changes `ui-css.ts`, `achievements-view.tsx`,
  `achievements-side-panel.tsx` or `page.tsx`.
- When an effect depends on data (rare, earned, list-only) and the mockup used a
  different data state.

## The parity matrix (fill it before coding and before the release)

| Effect (SVG) | SVG trigger / duration | App class / element | App trigger | Loop? | Reduced motion | Verified |
| --- | --- | --- | --- | --- | --- | --- |
| aura pulse | continuous, 2.4 s | `.scn-rare-icon::before` | always on a rare icon / featured | infinite | static opacity | frame + live |
| rays | continuous, 14 s | `.scn-rare-icon--rays::after` | rare row / featured | infinite | hidden | frame + live |
| animated border | continuous, 7 s | `.scn-rare-row::before` | rare row | infinite | static gold inset | frame + live |
| shimmer | continuous (mockup) / hover | `.scn-rare-shimmer::after` | hover | infinite while hovered | hidden | live hover |
| badge pulse | continuous, 2.4 s | `.scn-rare-badge::before` | rare badge | infinite | static dot | live |
| progress fill | on mount | `.scn-progress__fill` | mount | once | no animation | live |

If the app intentionally differs (for example the shimmer is hover-only to keep
a long list calm), write the reason in the matrix and in the release notes.

## Protocol

1. **Prove the SVG moves.** Render the SVG at three or more virtual times and
   compare the frames. A single screenshot cannot prove an animation.
   ```powershell
   msedge.exe --headless=new --disable-gpu --no-sandbox --hide-scrollbars `
     --user-data-dir=build/edge-frame-900 --virtual-time-budget=900 `
     --screenshot=build/mockups/frames/rare-900.png --window-size=1000,560 `
     "file:///.../build/mockups/rare-effects.svg"
   ```
   Crop the effect area and stack the frames (PowerShell + `System.Drawing`), then
   inspect the strip with `read_image`. If the frames are identical, the SVG is
   static and the app has nothing to match.

2. **Map each effect to the app.** Read the actual CSS and component. For each
   row in the matrix, check:
   - trigger: mount, always, hover, focus, or data-driven;
   - loop: `infinite` vs one-shot (`animation-fill-mode` does not save a hover
     effect that ends in 900 ms);
   - duration/easing vs the SVG and the `review-animations` standards;
   - the class is actually on the rendered element (not only in the stylesheet).

3. **Check geometry and clipping.** This is where effects silently disappear:
   - **Rays:** the mask ring must start **outside** the icon radius. For a
     48 px icon with `inset: -16px`, the wrapper is 80 px (radius 40); a band of
     64 %–96 % is 25.6–38.4 px, outside the 24 px icon. A band of 54 %–72 %
     (the 0.9.21 bug) sits at 20.5–27.4 px — behind the icon.
   - **Overflow:** `overflow: hidden` on the row clips the aura and rays. Keep
     the row `overflow: visible`; clip only the shimmer in its own child
     (`.scn-rare-shimmer` with `overflow: hidden`).
   - **Stacking:** the shimmer child is `z-index: -1` inside an isolated row;
     the border is `z-index: 1`; the text and icon stay above.
   - **Pseudo-element masks:** `mask-composite: exclude` and `@property`
     custom-property animations need a static fallback.

4. **Check specificity and hover lifetime.** A generic
   `.scn-ach-row:hover` (0,2,0) beats `.scn-rare-row` (0,1,0). Add
   `.scn-rare-row:hover` later in the sheet (same specificity, later wins) or a
   compound selector. A hover shimmer must loop while hovered
   (`animation: ... infinite`), not run once and vanish.

5. **Check the data condition.** The mockup may show a rare featured achievement
   while the live game's newest unlock is common. If the mockup's effect must
   always be visible, make it independent of `isRare` (for example the featured
   icon always gets the aura/rays) and keep the rare badge/rim data-driven.
   Document that decision.

6. **Reduced motion.** `@media (prefers-reduced-motion: reduce)` must keep a
   static gold outline/aura and hide the rays/shimmer, not leave a blank state.
   The `tests/core.test.mjs` guard must assert the fallback.

7. **Live Steam.** Build and install, open the game page and the plugin page:
   - screenshot the compact panel (featured rays, rare icon glow);
   - screenshot the page's rare row (aura + rays + border + badge);
   - move the cursor over a rare row and capture **during** hover at two times;
     the shimmer must still be running and the glow must persist;
   - check 1280×720 and 1920×1080; check `prefers-reduced-motion` with the
     client's DevTools or a CSS override;
   - restore the window size and the game folders afterwards.

8. **Fix both sides.** If the app needed a different treatment, update the SVG
   mockup too, so the next agent does not copy the old effect. Update the matrix
   and the release notes.

## Repo map

- Mockups: `build/mockups/*.svg` (gitignored; PNG previews and motion strips
  next to them).
- Styles: `frontend/core/ui-css.ts` (one `scn-*` sheet), tokens in
  `frontend/core/theme.ts`.
- Rare view: `frontend/components/achievements-view.tsx`
  (`.scn-rare-row`, `.scn-rare-shimmer`, `.scn-rare-icon--rays`,
  `.scn-rare-badge`).
- Compact panel: `frontend/components/achievements-side-panel.tsx`
  (`.scn-rare-icon`, `.scn-rare-icon--rays`, `.scn-rare-featured`).
- Page shell: `frontend/components/page.tsx`
  (`.scn-page-hero`, `.scn-tabs`, `.scn-page-panel`).
- Guards: `tests/core.test.mjs` (stylesheet classes, reduced-motion fallback),
  `pnpm test`, `pnpm run typecheck`, `pnpm run build`.
- Live helpers (local-only): `scripts/capture-steam.ps1`,
  `scripts/ui-click.ps1`, `scripts/capture-burst.ps1`.

## Common traps found in this project

- **Rays behind the icon:** mask band 54 %–72 % of the wrapper is inside the
  icon radius. Use `inset: -16px` and a 63 %–96 % band, or compute the geometry.
- **`overflow: hidden` on the rare row** clipped the aura and rays. Move the
  shimmer into a child with its own clip.
- **One-shot hover shimmer** (`animation: ... 900ms`) disappeared after a
  second; use `infinite` while hovered and a persistent hover glow.
- **Specificity:** `.scn-ach-row:hover` beat `.scn-rare-row`; define the rare
  hover later.
- **Data-gated effects:** `rays={rare}` produced no rays when the featured
  unlock was common. The featured icon now gets the aura/rays regardless; only
  the badge/rim are rare.
- **SVG vs app triggers:** the SVG shimmer/rays run continuously; the app may
  gate them on hover/rare. Decide, document and verify.
- **Steam Dropdown context:** a bare side-panel React root has no CommonUI
  context; the panel uses its own Focusable select. A live check catches this;
  a unit test cannot.

## Done means

- The parity matrix is filled for every effect.
- The SVG frames prove motion; the app has the same or a documented difference.
- The live screenshots show the panel rays and the page rare row; the hover
  capture shows the shimmer still running.
- `prefers-reduced-motion` keeps the static gold treatment.
- `pnpm test`, `typecheck`, `build`, Lua and Rust suites pass; the release notes
  mention the fixes.
