# Viewer interface and camera navigation

The `/aleppo-3d` viewer has a floating search header, a compact tool rail, one drawer at a time, a small model badge
and camera controls. Styling is scoped to the viewer. The same viewer is embedded in the console (the Map page and the
location picker for new records) and in the field app (`/embed/map`). Like every map page and file, it needs a
signed-in session (`src/proxy.ts`).

## Navigation

- Search any source property, name or ID. `/` or Ctrl/Cmd+K focuses the search. Arrow keys choose results, Enter
  opens the selected place, and Escape closes panels and stops camera travel.
- Use the camera controls for zoom, north, overhead view and the whole city.
- Drag to orbit, pinch/two fingers to zoom and pan. Double-click a point in the scene to approach it. Arrow keys pan
  when the canvas has keyboard focus.
- Place navigation, utility previews, citadel views and zoom buttons use an interruptible camera transition. Pointer
  interaction stops the transition.
- Camera headings take the shortest route; target, angle and logarithmic viewing distance interpolate with smooth
  start/end acceleration. Long trips gain some clearance. The reduced-motion preference gives immediate transitions.
- While navigating on high-DPI screens the render pixel ratio temporarily falls to 1, then returns to the 1.5 cap.
  Labels update less frequently during travel; settled views render on demand.

The rail opens scene settings, model layers, utility networks and the legend. A selected feature's metadata replaces
the drawer. Buildings can be coloured by approved damage or by intervention priority, and the network panel shows
the current outage, what-if breaks and critical segments, all from the API. Source search
properties and all 370 labels are preserved. The networks come from the database and are sample data, labelled as
such.

## Source files

`src/components/VoxelCity.tsx` and its CSS module, `src/lib/map/reference-tools.ts`,
`src/lib/map/camera-flight.ts`, `src/lib/map/viewer-interface.ts`, `src/lib/map/viewer-icons.ts`,
`src/components/ViewerIcon.tsx`.

## Verification

```powershell
npx tsx scripts/test-camera-flight.ts
npm run typecheck
node scripts/test-viewer-design.mjs
npx next build --webpack
```

Recorded on 27 October 2026: the camera checks, TypeScript, production build and interface browser test passed. The
interface test covers desktop/mobile layouts, exclusive drawers, keyboard search, camera transitions, interruption
and reduced motion. The browser scripts predate sign-in; run them against a signed-in session.

## Fullscreen

The shared interface accepts the fullscreen container separately from the UI wrapper. The viewer passes its complete
main element, which contains the canvas, controls and scoped styling, and redraws on `fullscreenchange`, including
when entry or exit does not otherwise resize the viewport. `node scripts/test-fullscreen-viewer.mjs` checks real
fullscreen entry and exit, canvas sizing, button state, and image samples that reject a black screen.

## Wheel gestures over names

`src/lib/map/label-wheel.ts` forwards wheel events from the map's clickable name labels to the canvas, keeping cursor
position, deltas and modifier keys. It prevents native page zoom for these gestures, including Ctrl+wheel and trackpad
pinch. It does not capture wheel events in search, settings or information panels, and label clicks still work.
`node scripts/test-label-wheel.mjs` checks it.
