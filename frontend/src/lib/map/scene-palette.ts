/**
 * Colours painted into the 3D scene, which needs hex values (three.js materials). The legend swatches mirror
 * them through the --scene-* tokens in tokens.css; change both together (DESIGN.md → "Scene palette").
 * Like the damage scale, these are identical in light and dark themes: they describe the city, not the chrome.
 */
export const SCENE = {
  residential: '#d9cdb3',
  darkStone: '#a68c73',
  worship: '#ece7d9',
  market: '#c5b28d',
  fortification: '#b9b2a2',
  asphalt: '#39424b',
  alley: '#d7c6a5',
  curb: '#cbbf9f',
  roadMark: '#e6dfc0',
  coveredRoof: '#9c8870',
  water: '#428db8',
  green: '#82a66b',
  cemetery: '#91a18b',
  rock: '#a29b8c',
  pedestrianArea: '#ccb995',
  tree: '#547d3d',
  trunk: '#74634a',
  service: '#edb657',
  selection: '#ffda68',
} as const;

/** Voxel viewer layers; the layer checklist swatches mirror these through --voxel-* tokens. */
export const VOXEL = {
  buildings: '#d6c5a5',
  roads: '#7fc7d3',
  green: '#568a6b',
  landmarks: '#f6ab64',
  ground: '#48626b',
  citadel: '#c8a66e',
  mosque: '#e6d5b2',
} as const;

/** Lights and ground of the voxel viewer. */
export const VOXEL_SCENE = { skyLight: '#e3efff', groundLight: '#81715b', sun: '#fff0d6', ground: '#b4a88c', gridMajor: '#a99a7a' } as const;

/** Default building colour offered by the admin colour picker (the building keeps its own colour otherwise). */
export const DEFAULT_BUILDING_COLOR = '#cbb995';

/** Sky behind the city per theme (the WebGL clear colour and fog). Only the background changes; the city does not. */
export const SKY = { light: '#d5dbe1', dark: '#121417' } as const;
