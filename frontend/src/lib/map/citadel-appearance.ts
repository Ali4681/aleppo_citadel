import * as THREE from 'three';

type SurfacePalette = {
  shadow: string;
  midtone: string;
  highlight: string;
  source_luminance: [number, number, number];
  saturation: number;
  macro_variation: number;
  macro_metres: number;
  normal_strength: number;
  occlusion_strength: number;
};
export type CitadelAppearance = { version: 1; reference: string; stone: SurfacePalette; earth: SurfacePalette };

/** Grade only the citadel's materials, retaining their photographed surface detail. */
export function applyCitadelAppearance(material: THREE.MeshStandardMaterial, appearance: CitadelAppearance) {
  const palette = material.name === 'earth' ? appearance.earth : appearance.stone;
  if (appearance.version !== 1 || !palette) return;
  material.normalScale.setScalar(palette.normal_strength);
  material.aoMapIntensity = palette.occlusion_strength;
  material.userData.citadelAppearance = appearance.version;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      citadelShadow: { value: new THREE.Color(palette.shadow) },
      citadelMidtone: { value: new THREE.Color(palette.midtone) },
      citadelHighlight: { value: new THREE.Color(palette.highlight) },
      citadelSourceLevels: { value: new THREE.Vector3(...palette.source_luminance) },
      citadelSaturation: { value: palette.saturation },
      citadelMacroVariation: { value: palette.macro_variation },
      citadelMacroMetres: { value: palette.macro_metres },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 citadelSurfacePosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ncitadelSurfacePosition=position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 citadelSurfacePosition;
uniform vec3 citadelShadow, citadelMidtone, citadelHighlight, citadelSourceLevels;
uniform float citadelSaturation, citadelMacroVariation, citadelMacroMetres;
float citadelHash(vec2 p){
  p=fract(p*vec2(123.34,345.45));p+=dot(p,p+34.345);return fract(p.x*p.y);
}
float citadelNoise(vec2 p){
  vec2 cell=floor(p), f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(citadelHash(cell),citadelHash(cell+vec2(1.,0.)),f.x),
             mix(citadelHash(cell+vec2(0.,1.)),citadelHash(cell+vec2(1.,1.)),f.x),f.y);
}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
float citadelLuma=max(dot(diffuseColor.rgb,vec3(.2126,.7152,.0722)),.0001);
float citadelTone=citadelLuma<citadelSourceLevels.y
  ? .5*clamp((citadelLuma-citadelSourceLevels.x)/(citadelSourceLevels.y-citadelSourceLevels.x),0.,1.)
  : .5+.5*clamp((citadelLuma-citadelSourceLevels.y)/(citadelSourceLevels.z-citadelSourceLevels.y),0.,1.);
vec3 citadelColour=citadelTone<.5
  ? mix(citadelShadow,citadelMidtone,citadelTone*2.)
  : mix(citadelMidtone,citadelHighlight,(citadelTone-.5)*2.);
vec2 citadelPatch=citadelSurfacePosition.xz/citadelMacroMetres;
float citadelVariation=.7*citadelNoise(citadelPatch)+.3*citadelNoise(citadelPatch*.43+vec2(7.,19.));
vec3 citadelChroma=clamp(diffuseColor.rgb/citadelLuma,vec3(.6),vec3(1.4));
diffuseColor.rgb=citadelColour*mix(vec3(1.),citadelChroma,citadelSaturation)
  *(1.+(citadelVariation-.5)*citadelMacroVariation);
`,
      );
  };
  material.customProgramCacheKey = () => 'citadel-reference-colours-v1';
  material.needsUpdate = true;
}
