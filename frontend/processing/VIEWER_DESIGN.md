# Viewer interface and camera navigation

The `/aleppo-3d` interface now has a floating search header, a compact tool rail,
one drawer at a time, a small model badge and camera controls. Styling is scoped
to the voxel viewer; the original homepage retains its interface.

The bottom landmark dock was removed at the user's request. No replacement
control occupies that location. Photo/document controls remain removed.

## Navigation

- Search any source property, name or ID. `/` or Ctrl/Cmd+K focuses the search.
  Arrow keys choose results, Enter opens the selected place, and Escape closes
  panels and stops camera travel.
- Use the left camera controls for zoom, north, overhead view and the whole city.
- Drag to orbit, pinch/two fingers to zoom and pan. Double-click a point in the
  scene to approach it. Arrow keys pan when the canvas has keyboard focus.
- Place navigation, utility previews, citadel views and zoom buttons use an
  interruptible camera transition. Pointer interaction stops the transition.
- Camera headings take the shortest route; target, angle and logarithmic viewing
  distance interpolate with smooth start/end acceleration. Long trips gain some
  clearance. The user's reduced-motion preference gives immediate transitions.
- While navigating on high-DPI screens the render pixel ratio temporarily falls
  to 1, then returns to the existing 1.5 cap. Geometry and geographic data are
  unchanged. Labels update less frequently during travel; settled views still
  render on demand.

The right rail opens scene settings, model layers, simulated utility networks
and the legend. A selected feature's metadata replaces the drawer. Source search
properties, all 370 labels and complete simulated network exports are preserved.
Network warnings remain visible; these are fictional infrastructure data.

## Source files

Updated `src/components/VoxelCity.tsx`, its CSS module and
`src/lib/map/reference-tools.ts`. New reusable files:

- `src/lib/map/camera-flight.ts`
- `src/lib/map/viewer-interface.ts`
- `src/lib/map/viewer-icons.ts`
- `src/components/ViewerIcon.tsx`

Pre-change files are backed up under
`processing/output-professional-viewer-backup-20261027-013737/`.
No model generation, city binary replacement, GeoJSON changes or new dependency
installation were required.

## Verification

```powershell
npx tsx scripts/test-camera-flight.ts
npm run typecheck
node scripts/test-viewer-design.mjs
node scripts/test-reference-viewer.mjs
node scripts/test-grand-mosque.mjs
npx next build --webpack
```

The camera checks, TypeScript, production build and interface browser test
passed. The interface test covers desktop/mobile layouts, exclusive drawers,
keyboard search, camera transitions, interruption and reduced motion, and the
absence of the bottom dock and document controls.

The source-page parity browser test passed: all **370 labels** and the complete
**34,097-feature** network export still match the homepage. Utility picking,
four network layers, cutaway, xray, search metadata and mobile controls passed.

Logs are `processing/professional-*.log`. Screenshots include
`.browser-test/professional-{city,citadel,mobile}.png`.

## Fullscreen correction

The shared interface accepts the fullscreen container separately from the UI
wrapper. The voxel viewer passes its complete main element, which contains the
canvas, controls and scoped styling; the homepage retains its existing main
container. The voxel renderer redraws on `fullscreenchange`, including when
entry or exit does not otherwise resize the viewport.

`node scripts/test-fullscreen-viewer.mjs` checks actual browser fullscreen entry
and exit, canvas containment/sizing, preserved styling, button state, and image
samples that reject the former black screen. Screenshots are saved under
`.browser-test/fullscreen-*.png`; the run log is
`processing/fullscreen-browser.log`.

## Wheel gestures over names

`src/lib/map/label-wheel.ts` forwards wheel events from the map's clickable name
labels to the canvas, retaining cursor position, deltas and modifier keys. It
prevents native page zoom for these gestures, including Ctrl+wheel/trackpad
pinch represented as wheel input. It does not capture wheel events in search,
settings or feature-information panels, and label clicks remain available.
Both the homepage and voxel viewer use the same helper with lifecycle cleanup.

`node scripts/test-label-wheel.mjs` verifies actual mouse/Ctrl+wheel over visible
labels, camera movement, unchanged page scale, clickable names and independent
panel scrolling. Its run log is `processing/label-wheel-browser.log`.
