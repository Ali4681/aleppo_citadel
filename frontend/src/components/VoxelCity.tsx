'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './VoxelCity.module.css';
import type { Group } from 'three';
import type { CitadelMetadata,CitadelVariant } from '@/lib/map/citadel';
import type {ReferenceManifest} from '@/lib/map/reference-frame';
import type {MosqueMetadata} from '@/lib/map/grand-mosque';
import ViewerIcon from './ViewerIcon';
import {featureName,localizeError} from '@/lib/map/locale';
import {HISTORIC_DAMAGE_COLOR} from '@/lib/damage';
import {useI18n,useDocumentTitle} from '@/i18n/react';
import {subscribeLanguage} from '@/i18n/state';
import {t as translateNow,type MessageKey,type MessageParams} from '@/i18n/translate';
import {formatNumber,isolate} from '@/i18n/format';
import {SKY,VOXEL,VOXEL_SCENE} from '@/lib/map/scene-palette';
import {getTheme,subscribeTheme} from '@/theme/theme';

/** Status and data errors are kept as message keys, so they re-render when the language changes. */
type Notice={key:MessageKey;params?:MessageParams};

/** Baked overlays paint OSM-tagged ruins pure red; repaint them so they never read as a step of the damage scale. */
const HISTORIC_RGB=[1,3,5].map(i=>parseInt(HISTORIC_DAMAGE_COLOR.slice(i,i+2),16));
function repaintHistoricDamage(colors:Uint8Array){for(let i=0;i<colors.length;i+=3)if(colors[i]===255&&colors[i+1]===0&&colors[i+2]===0){colors[i]=HISTORIC_RGB[0];colors[i+1]=HISTORIC_RGB[1];colors[i+2]=HISTORIC_RGB[2];}return colors;}

type Manifest = {
  voxel_size: number; processed_buildings: number; voxels: number; columns: number;
  origin: [number, number]; bounds: [number, number, number, number];
  geographic_bounds: [number, number, number, number];
  height_counts: Record<string, number>; subvoxel_buildings: string[];
  chunks: {file: string; vertices: number; bytes: number}[];
  roads: number; green_areas: number; duration_seconds: number;
};
type Landmark = {position: [number, number, number]; properties: Record<string, string>};
type Layer = 'buildings' | 'roads' | 'green' | 'landmarks' | 'ground' | 'citadel' | 'mosque';
function utm37ToWgs84(easting:number,northing:number):[number,number] {
  const a=6378137,f=1/298.257223563,e2=f*(2-f),ep2=e2/(1-e2),k0=.9996,x=easting-500000,m=northing/k0;
  const mu=m/(a*(1-e2/4-3*e2*e2/64-5*e2*e2*e2/256)),e1=(1-Math.sqrt(1-e2))/(1+Math.sqrt(1-e2));
  const phi1=mu+(3*e1/2-27*e1**3/32)*Math.sin(2*mu)+(21*e1**2/16-55*e1**4/32)*Math.sin(4*mu)+(151*e1**3/96)*Math.sin(6*mu)+(1097*e1**4/512)*Math.sin(8*mu);
  const sin=Math.sin(phi1),cos=Math.cos(phi1),tan=Math.tan(phi1),n1=a/Math.sqrt(1-e2*sin*sin),t1=tan*tan,c1=ep2*cos*cos,r1=a*(1-e2)/(1-e2*sin*sin)**1.5,d=x/(n1*k0);
  const lat=phi1-(n1*tan/r1)*(d*d/2-(5+3*t1+10*c1-4*c1*c1-9*ep2)*d**4/24+(61+90*t1+298*c1+45*t1*t1-252*ep2-3*c1*c1)*d**6/720);
  const lon=(d-(1+2*t1+c1)*d**3/6+(5-2*c1+28*t1-3*c1*c1+8*ep2+24*t1*t1)*d**5/120)/cos+39*Math.PI/180;
  return [lon*180/Math.PI,lat*180/Math.PI];
}

/** The 3D city with the Graphite & Olive map chrome (DESIGN.md §12). */
export default function VoxelCity({citadelSource}:{citadelSource:'legacy'|'local_scan'}) {
  const localScan=citadelSource==='local_scan';
  const {language,dir,t}=useI18n();
  useDocumentTitle('meta.mapTitle');
  const n=(value:number|string,digits=2)=>formatNumber(value,{maximumFractionDigits:digits},language);
  const host = useRef<HTMLDivElement>(null);
  const locationPickMode = useRef(false);
  useEffect(() => {
    const receiveMode = (event: MessageEvent) => {
      if (event.origin === window.location.origin && event.source === window.parent && event.data?.type === 'ALEPPO_MAP_PICK_MODE') locationPickMode.current = event.data.enabled === true;
    };
    window.addEventListener('message', receiveMode);
    if (window.parent !== window) window.parent.postMessage({ type: 'ALEPPO_MAP_READY' }, window.location.origin);
    return () => window.removeEventListener('message', receiveMode);
  }, []);
  const groups = useRef<Partial<Record<Layer, Group>>>({});
  const focus = useRef<(position?: [number, number, number],distance?:number) => void>(() => {});
  const invalidate=useRef<()=>void>(()=>{});
  const replacementMaterial=useRef<{visible:boolean}|undefined>(undefined);
  const updateCitadelLandmarks=useRef<(enabled:boolean)=>void>(()=>{});
  const [preset, setPreset] = useState('2');
  const [manifest, setManifest] = useState<Manifest>();
  const [landmarks, setLandmarks] = useState<Landmark[]>([]);
  const [status, setStatus] = useState<Notice|null>({key:'scene.status.preparing'});
  const [error, setError] = useState('');
  const [dataError,setDataError]=useState<Notice|null>(null);
  const cutaway=useRef(false),shadowsEnabled=useRef(true);
  const [citadel, setCitadel] = useState<CitadelMetadata>();
  const [citadelError,setCitadelError] = useState('');
  const [citadelSelected,setCitadelSelected] = useState(false);
  const [citadelVariant,setCitadelVariant]=useState<CitadelVariant>(localScan?'scan-full':'enhanced');
  const citadelVariantRef=useRef<CitadelVariant>(localScan?'scan-full':'enhanced');
  const [citadelBusy,setCitadelBusy]=useState(false);
  const switchCitadel=useRef<(variant:CitadelVariant)=>Promise<void>>(async()=>{});
  const [clearance,setClearance]=useState(localScan?0:50);
  const clearanceRef=useRef(localScan?0:50);
  const updateClearance=useRef<()=>void>(()=>{});
  const citadelFocus=useRef<(angle?:number,detail?:boolean)=>void>(()=>{});
  const [mosque,setMosque]=useState<MosqueMetadata>();
  const [mosqueError,setMosqueError]=useState('');
  const mosqueFocus=useRef<()=>void>(()=>{});
  const mosqueOriginal=useRef<{visible:boolean}|undefined>(undefined);
  const [moving,setMoving]=useState(false);
  const navigation=useRef<{zoom:(factor:number)=>void;north:()=>void;top:()=>void}>({zoom:()=>{},north:()=>{},top:()=>{}});
  const compass=useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState<Record<Layer, boolean>>({buildings:true, roads:true, green:true, landmarks:true, ground:true,citadel:true,mosque:true});
  const visibleRef = useRef(visible);

  useEffect(() => {
    visibleRef.current = visible;
    for (const key of Object.keys(visible) as Layer[]) {
      const group = groups.current[key];
      if (group) group.visible = visible[key] && !(cutaway.current && key!=='roads');
    }
    invalidate.current();
    if(replacementMaterial.current) replacementMaterial.current.visible=!visible.citadel;
    if(mosqueOriginal.current)mosqueOriginal.current.visible=!visible.mosque;
    updateCitadelLandmarks.current(visible.citadel);
    updateClearance.current();
  }, [visible]);

  useEffect(()=>{clearanceRef.current=clearance;updateClearance.current();},[clearance]);
  useEffect(()=>{setClearance(localScan?0:50);},[localScan]);

  useEffect(() => {
    const target = host.current;
    if (!target) return;
    const controller = new AbortController();
    const { signal } = controller;
    let cleanup = () => {};
    setError(''); setManifest(undefined); setLandmarks([]); setStatus({key:'scene.status.reading'});
    setCitadel(undefined);setCitadelError('');setCitadelSelected(false);
    setCitadelBusy(false);switchCitadel.current=async()=>{};
    if(localScan&&!citadelVariantRef.current.startsWith('scan-'))citadelVariantRef.current='scan-full';
    if(!localScan&&citadelVariantRef.current.startsWith('scan-'))citadelVariantRef.current='enhanced';
    setMosque(undefined);setMosqueError('');
    setMoving(false);
    setDataError(null);cutaway.current=false;shadowsEnabled.current=true;
    const base = `/aleppo-model-${preset}m`;
    async function fetchFile(file: string) {
      const response = await fetch(`${base}/${file}`, {signal});
      if (!response.ok) throw new Error(`${file}: HTTP ${response.status}. Generate the ${preset} m model using the processing CLI.`);
      return response;
    }
    async function mount() {
      const [THREE, {OrbitControls}, response,{createCameraFlight}] = await Promise.all([
        import('three'), import('three/examples/jsm/controls/OrbitControls.js'), fetchFile('manifest.json'),import('@/lib/map/camera-flight'),
      ]);
      const model = await response.json() as Manifest;
      if (signal.aborted) return;
      if (model.voxel_size !== Number(preset) || !model.chunks?.length) throw new Error('Invalid or empty model manifest');
      setManifest(model);
      let reference:ReferenceManifest|undefined;
      try{const r=await fetch('/map-overlays/manifest.json',{signal});if(!r.ok)throw new Error(`HTTP ${r.status}`);reference=await r.json() as ReferenceManifest;}
      catch(reason){if(signal.aborted)return;setDataError({key:'scene.error.overlays',params:{detail:String(reason)}});}
      if(signal.aborted)return;
      const renderer = new THREE.WebGLRenderer({antialias:true, powerPreference:'high-performance'});
      renderer.setPixelRatio(localScan?Math.min(Math.max(window.devicePixelRatio,1.5),2):Math.min(window.devicePixelRatio,1.5));
      const sky=SKY;const paintSky=()=>{renderer.setClearColor(sky[getTheme()]);dirty=true;};renderer.setClearColor(sky[getTheme()]);const stopSky=subscribeTheme(paintSky);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.05;
      renderer.shadowMap.enabled=true; renderer.shadowMap.type=THREE.PCFSoftShadowMap;
      target!.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(45, 1, 1, 30000);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true; controls.dampingFactor = .09;
      controls.rotateSpeed=.65;controls.panSpeed=.85;controls.zoomSpeed=.75;controls.zoomToCursor=true;
      controls.screenSpacePanning=false;controls.minPolarAngle=.025;
      controls.minDistance = 8; controls.maxDistance = 14000;
      controls.maxPolarAngle = Math.PI * .49;
      renderer.domElement.tabIndex=0;
      controls.listenToKeyEvents(renderer.domElement);
      const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
      const flight=createCameraFlight(camera,controls,value=>{if(!signal.aborted)setMoving(value);},()=>reducedMotion.matches);
      let initialView=true;
      const span = Math.max(model.bounds[2]-model.bounds[0], model.bounds[3]-model.bounds[1]);
      const reset = (point: [number, number, number] = [0,0,0],distanceOverride?:number) => {
        const distance = (distanceOverride ?? (point.some(n => n !== 0) ? 180 : span * .85)) / Math.max(.1,Math.min(1,camera.aspect));
        const destination=new THREE.Vector3(...point),position=new THREE.Vector3(point[0]+distance*.7,point[1]+distance,point[2]+distance);
        if(initialView){camera.position.copy(position);controls.target.copy(destination);controls.update();initialView=false;}
        else flight.to(position,destination);
      };
      focus.current = reset; reset();
      navigation.current={
        zoom:factor=>{const offset=camera.position.clone().sub(controls.target);offset.setLength(THREE.MathUtils.clamp(offset.length()*factor,controls.minDistance,controls.maxDistance));flight.to(controls.target.clone().add(offset),controls.target,450);},
        north:()=>{const orbit=new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));orbit.theta=0;flight.to(new THREE.Vector3().setFromSpherical(orbit).add(controls.target),controls.target,700);},
        top:()=>{const orbit=new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));orbit.phi=.035;flight.to(new THREE.Vector3().setFromSpherical(orbit).add(controls.target),controls.target,800);},
      };
      scene.add(new THREE.HemisphereLight(VOXEL_SCENE.skyLight,VOXEL_SCENE.groundLight,2));
      const sun = new THREE.DirectionalLight(VOXEL_SCENE.sun,3);
      sun.position.set(-1000,2000,800); scene.add(sun);
      const layerGroups = Object.fromEntries((['buildings','roads','green','landmarks','ground','citadel','mosque'] as Layer[]).map(key => {
        const group = new THREE.Group(); group.name=key; group.visible=visibleRef.current[key]; scene.add(group); return [key,group];
      })) as Record<Layer, Group>;
      groups.current = layerGroups;
      const groundMaterial = new THREE.MeshStandardMaterial({color:VOXEL_SCENE.ground,roughness:1});
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(span*1.35,span*1.35), groundMaterial);
      ground.rotation.x=-Math.PI/2; ground.position.y=-.05; layerGroups.ground.add(ground);
      ground.receiveShadow=true;
      const grid = new THREE.GridHelper(Math.ceil(span/100)*100,Math.ceil(span/100),VOXEL_SCENE.gridMajor,VOXEL_SCENE.ground);
      const gridMats=Array.isArray(grid.material)?grid.material:[grid.material];gridMats.forEach(m=>{m.transparent=true;m.opacity=.2;m.depthWrite=false;});
      grid.position.y=.01; layerGroups.ground.add(grid);
      const buildingMaterial = new THREE.MeshStandardMaterial({color:reference?0xffffff:VOXEL.buildings,vertexColors:!!reference,roughness:.9,side:THREE.DoubleSide});
      const clearanceRegion={value:new THREE.Vector4(0,0,1,1)};
      const clearanceEnabled={value:0};
      const maskClearance=(shader:{uniforms:Record<string,unknown>;vertexShader:string;fragmentShader:string})=>{
        shader.uniforms.clearanceRegion=clearanceRegion;shader.uniforms.clearanceEnabled=clearanceEnabled;
        shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 clearancePoint;')
          .replace('#include <begin_vertex>','#include <begin_vertex>\nclearancePoint=position.xz;');
        shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 clearancePoint; uniform vec4 clearanceRegion; uniform float clearanceEnabled;')
          .replace('#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\nif(clearanceEnabled>.5 && length((clearancePoint-clearanceRegion.xy)/clearanceRegion.zw)<1.) discard;');
      };
      const clearanceDepth=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking,side:THREE.DoubleSide});
      clearanceDepth.onBeforeCompile=maskClearance;
      buildingMaterial.onBeforeCompile = shader => {
        maskClearance(shader);
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 voxelPoint;');
        shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvoxelPoint=position;');
        shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 voxelPoint;');
        shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
          vec3 c=voxelPoint/${model.voxel_size.toFixed(5)}; vec3 f=abs(fract(c+.5)-.5);
          vec3 n=abs(normalize(cross(dFdx(voxelPoint),dFdy(voxelPoint))));
          float edge=n.y>.5?min(f.x,f.z):(n.x>.5?min(f.y,f.z):min(f.x,f.y));
          float aa=max(length(fwidth(c)),.002);
          diffuseColor.rgb*=mix(.84,1.,smoothstep(.008,.008+aa,edge));`);
      };
      const roadMaterial = new THREE.LineBasicMaterial({color:VOXEL.roads});
      const duplicateMaterial=buildingMaterial.clone();duplicateMaterial.onBeforeCompile=buildingMaterial.onBeforeCompile;
      const mosqueOriginalMaterial=buildingMaterial.clone();mosqueOriginalMaterial.onBeforeCompile=buildingMaterial.onBeforeCompile;
      mosqueOriginalMaterial.visible=true;mosqueOriginal.current=mosqueOriginalMaterial;
      duplicateMaterial.visible=!visibleRef.current.citadel;replacementMaterial.current=duplicateMaterial;
      const cityMeshes=new Map<string,InstanceType<typeof THREE.Mesh>>();
      const greenMaterial = new THREE.MeshStandardMaterial({color:VOXEL.green,roughness:1,side:THREE.DoubleSide});
      const landmarkMaterial = new THREE.PointsMaterial({color:VOXEL.landmarks,size:9,sizeAttenuation:false});
      let frame = 0;
      let dirty=true;
      const requestDraw=()=>{dirty=true;};
      const updateCanvasLanguage=()=>{renderer.domElement.setAttribute('aria-label',translateNow('map.canvas.label'));requestDraw();};
      const cleanupCanvasLanguage=subscribeLanguage(updateCanvasLanguage);updateCanvasLanguage();
      document.addEventListener('fullscreenchange',requestDraw);
      invalidate.current=requestDraw;controls.addEventListener('change',requestDraw);
      let interactionUntil=0,lastLabelUpdate=0;
      const interrupt=()=>{flight.cancel();interactionUntil=performance.now()+250;};
      const changed=()=>{interactionUntil=performance.now()+180;};
      controls.addEventListener('start',interrupt);controls.addEventListener('change',changed);
      const keyNavigation=(event:KeyboardEvent)=>{if(event.key==='Escape')flight.cancel();if(event.target===renderer.domElement){if(['+','='].includes(event.key)){event.preventDefault();navigation.current.zoom(.72);}if(event.key==='-'){event.preventDefault();navigation.current.zoom(1.38);}}};
      document.addEventListener('keydown',keyNavigation);
      const observer = new ResizeObserver(() => {
        const width=target!.clientWidth, height=target!.clientHeight;
        flight.cancel();
        const aspect=width/Math.max(1,height);
        // Preserve framing when the viewport becomes narrow, including mobile.
        camera.position.sub(controls.target).multiplyScalar(Math.min(1,camera.aspect)/Math.max(.1,Math.min(1,aspect))).add(controls.target);
        renderer.setSize(width,height); camera.aspect=aspect; camera.updateProjectionMatrix();
        requestDraw();
      }); observer.observe(target!);
      const lost = (event: Event) => { event.preventDefault(); setError('Graphics context lost. Reload or select the 5 m model.'); };
      renderer.domElement.addEventListener('webglcontextlost',lost);
      const geometries: InstanceType<typeof THREE.BufferGeometry>[] = [];
      let disposeAsset=()=>{};
      let disposeSurfaceMask=()=>{};
      let disposeMosque=()=>{};
      let referenceTools:Awaited<ReturnType<typeof import('@/lib/map/reference-tools').mountReferenceTools>>|undefined;
      const pointerStart={x:0,y:0};
      const down=(event:PointerEvent)=>{pointerStart.x=event.clientX;pointerStart.y=event.clientY;renderer.domElement.focus({preventScroll:true});};
      const pick=(event:PointerEvent)=>{
        if(Math.hypot(event.clientX-pointerStart.x,event.clientY-pointerStart.y)>5) return;
        const rect=renderer.domElement.getBoundingClientRect();
        const ray=new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1),camera);
        if(window.parent!==window&&locationPickMode.current){
          const point=ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),0),new THREE.Vector3());
          if(point&&Math.abs(point.x)<span*.7&&Math.abs(point.z)<span*.7){const [longitude,latitude]=utm37ToWgs84(model.origin[0]+point.x,model.origin[1]-point.z);window.parent.postMessage({type:'ALEPPO_MAP_LOCATION_PICKED',longitude,latitude},window.location.origin);}
          return;
        }
        setCitadelSelected(layerGroups.citadel.visible && ray.intersectObjects(layerGroups.citadel.children,true).length>0);
        referenceTools?.handlePick(ray);
      };
      renderer.domElement.addEventListener('pointerdown',down);renderer.domElement.addEventListener('pointerup',pick);
      const approach=(event:MouseEvent)=>{
        const rect=renderer.domElement.getBoundingClientRect(),ray=new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1),camera);
        const hit=ray.intersectObjects([layerGroups.buildings,layerGroups.citadel,layerGroups.mosque,layerGroups.ground].filter(g=>g.visible),true)[0];
        if(hit){const offset=camera.position.clone().sub(controls.target);offset.setLength(THREE.MathUtils.clamp(offset.length()*.4,35,180));flight.to(hit.point.clone().add(offset),hit.point,900);}
      };
      renderer.domElement.addEventListener('dblclick',approach);
      cleanup = () => {
        cancelAnimationFrame(frame); observer.disconnect(); controls.dispose();
        document.removeEventListener('fullscreenchange',requestDraw);
        cleanupCanvasLanguage();stopSky();
        flight.cancel();navigation.current={zoom:()=>{},north:()=>{},top:()=>{}};
        document.removeEventListener('keydown',keyNavigation);renderer.domElement.removeEventListener('dblclick',approach);
        controls.removeEventListener('start',interrupt);controls.removeEventListener('change',changed);
        referenceTools?.dispose();
        controls.removeEventListener('change',requestDraw);invalidate.current=()=>{};
        replacementMaterial.current=undefined;sun.shadow.dispose();
        updateCitadelLandmarks.current=()=>{};
        updateClearance.current=()=>{};
        disposeAsset();disposeSurfaceMask();citadelFocus.current=()=>{};
        disposeMosque();mosqueFocus.current=()=>{};mosqueOriginal.current=undefined;
        renderer.domElement.removeEventListener('pointerdown',down);renderer.domElement.removeEventListener('pointerup',pick);
        renderer.domElement.removeEventListener('webglcontextlost',lost);
        scene.traverse(object => { if ('geometry' in object) (object as InstanceType<typeof THREE.Mesh>).geometry.dispose(); });
        // Includes material instances not yet attached when a fetch fails.
        [groundMaterial,buildingMaterial,duplicateMaterial,mosqueOriginalMaterial,clearanceDepth,roadMaterial,greenMaterial,landmarkMaterial].forEach(m=>m.dispose());
        const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material]; gridMaterials.forEach(m=>m.dispose());
        geometries.forEach(g=>g.dispose());
        renderer.dispose(); renderer.domElement.remove(); groups.current={}; focus.current=()=>{};
      };
      const animate = () => {
        frame=requestAnimationFrame(animate);const now=performance.now();flight.update(now);controls.update();
        const interacting=flight.active||now<interactionUntil;
        const pixelRatio=localScan
          ?(interacting?Math.min(window.devicePixelRatio,1.5):Math.min(Math.max(window.devicePixelRatio,1.5),2))
          :Math.min(window.devicePixelRatio,interacting?1:1.5);
        if(renderer.getPixelRatio()!==pixelRatio){renderer.setPixelRatio(pixelRatio);requestDraw();}
        if(compass.current)compass.current.style.transform=`rotate(${-controls.getAzimuthalAngle()*180/Math.PI}deg)`;
        // Static views do not continuously redraw the full city or its shadow map.
        if(dirty){if(!flight.active||now-lastLabelUpdate>65){referenceTools?.update();lastLabelUpdate=now;}renderer.render(scene,camera);dirty=false;}
      }; animate();
      async function geometry(file: string, expectedVertices?: number) {
        const buffer = await (await fetchFile(file)).arrayBuffer();
        if (signal.aborted) throw new DOMException('Aborted','AbortError');
        if (buffer.byteLength%12 || (expectedVertices !== undefined && buffer.byteLength !== expectedVertices*12)) throw new Error(`Corrupt geometry: ${file}`);
        const g = new THREE.BufferGeometry(); geometries.push(g);
        g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(buffer),3)); g.computeBoundingSphere();
        return g;
      }
      // Sequential chunk loading bounds transient memory and updates progress.
      for (let i=0;i<model.chunks.length;i++) {
        const chunk=model.chunks[i]; const g=await geometry(chunk.file,chunk.vertices); g.computeVertexNormals();
        if(reference){
          const record=reference.presets[preset]?.chunks.find(c=>c.geometry===chunk.file);
          if(!record)throw new Error(`Missing building colours: ${chunk.file}`);
          const response=await fetch(`/map-overlays/${record.colors}`,{signal});if(!response.ok)throw new Error(`Building colours: HTTP ${response.status}`);
          const colors=await response.arrayBuffer();if(signal.aborted){g.dispose();return;}
          if(colors.byteLength!==chunk.vertices*3)throw new Error(`Invalid building colour length: ${chunk.file}`);
          g.setAttribute('color',new THREE.BufferAttribute(repaintHistoricDamage(new Uint8Array(colors)),3,true));
        }
        const mesh=new THREE.Mesh(g,buildingMaterial);cityMeshes.set(chunk.file,mesh);layerGroups.buildings.add(mesh);
        mesh.castShadow=mesh.receiveShadow=true;
        requestDraw();
        setStatus({key:'scene.status.chunks',params:{loaded:i+1,total:model.chunks.length}});
        await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
      }
      layerGroups.roads.add(new THREE.LineSegments(await geometry('roads.bin'),roadMaterial));
      const green = await geometry('green.bin'); green.computeVertexNormals(); layerGroups.green.add(new THREE.Mesh(green,greenMaterial));
      const points = await (await fetchFile('landmarks.json')).json() as Landmark[];
      if (signal.aborted) return;
      const markerGeometry = new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(points.flatMap(p=>p.position),3));
      layerGroups.landmarks.add(new THREE.Points(markerGeometry,landmarkMaterial));
      setLandmarks(points); setStatus(null);
      requestDraw();
      if(reference){
        setStatus({key:'scene.status.names'});
        try{
          const {mountReferenceTools}=await import('@/lib/map/reference-tools');
          referenceTools=await mountReferenceTools({root:target!.parentElement!,scene,camera,canvas:renderer.domElement,origin:model.origin,registration:reference,geographicBounds:model.geographic_bounds,signal,buildingCount:model.processed_buildings,requestDraw,
            focus:(position,distance)=>reset(position,distance),
            setCutaway:enabled=>{cutaway.current=enabled;for(const key of Object.keys(layerGroups) as Layer[])layerGroups[key].visible=visibleRef.current[key]&&!(enabled&&key!=='roads');updateClearance.current();requestDraw();},
            setHeight:factor=>{layerGroups.buildings.scale.y=factor;requestDraw();},
            setShadows:enabled=>{shadowsEnabled.current=enabled;renderer.shadowMap.enabled=enabled;sun.castShadow=enabled;renderer.shadowMap.needsUpdate=true;requestDraw();},
            solidObjects:()=>[layerGroups.buildings,layerGroups.ground,layerGroups.citadel,layerGroups.mosque].filter(g=>g.visible),
            buildingsVisible:()=>visibleRef.current.buildings,setBuildingsVisible:value=>setVisible(old=>({...old,buildings:value})),
            roadsVisible:()=>visibleRef.current.roads,groundVisible:()=>visibleRef.current.ground,greenVisible:()=>visibleRef.current.green,
          });
          if(signal.aborted){referenceTools.dispose();return;}
        }catch(reason){if(signal.aborted)return;setDataError({key:'scene.error.names',params:{detail:reason instanceof Error?reason.message:String(reason)}});}
        setStatus(null);requestDraw();
      }
      // Separate architectural asset; city remains usable if this optional load fails.
      try {
        const {loadCitadel,disposeCitadel}=await import('@/lib/map/citadel');
        const asset=await loadCitadel(model.origin,signal,citadelVariantRef.current);
        if(signal.aborted) {disposeCitadel(asset.root);return;}
        layerGroups.citadel.add(asset.root);setCitadel(asset.metadata);
        let displayed=asset,comparing=false;
        setCitadelVariant(asset.variant);citadelVariantRef.current=asset.variant;
        disposeAsset=()=>{disposeCitadel(displayed.root);displayed.root.removeFromParent();};
        switchCitadel.current=async variant=>{
          if(comparing||variant===displayed.variant||signal.aborted)return;
          comparing=true;setCitadelBusy(true);setCitadelError('');
          try{
            const next=await loadCitadel(model.origin,signal,variant);
            if(signal.aborted){disposeCitadel(next.root);return;}
            layerGroups.citadel.add(next.root);
            disposeCitadel(displayed.root);displayed.root.removeFromParent();displayed=next;
            setCitadel(next.metadata);setCitadelVariant(next.variant);citadelVariantRef.current=next.variant;
            requestDraw();
          }catch(reason){if(!signal.aborted)setCitadelError(reason instanceof Error?reason.message:String(reason));}
          finally{comparing=false;if(!signal.aborted)setCitadelBusy(false);}
        };
        const {readCafePlacement}=await import('@/lib/map/cafe-placement');
        const cafePlacement=await readCafePlacement(signal);
        if(signal.aborted)return;
        for(const span of cafePlacement.presets[preset]||[]){
          const mesh=cityMeshes.get(span.file);if(!mesh)throw new Error(`Cafe chunk missing: ${span.file}`);
          const positions=mesh.geometry.getAttribute('position');
          if(span.start<0||span.count<=0||span.start+span.count>positions.count)throw new Error('Cafe geometry span is invalid');
          const bytes=new Uint8Array(positions.array.buffer,positions.array.byteOffset+span.start*12,span.count*12);
          const digest=await crypto.subtle.digest('SHA-256',new Uint8Array(bytes));
          const hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
          if(hash!==span.sha256)throw new Error('Cafe source geometry changed; regenerate its placement');
          if(signal.aborted)return;
          const [dx,dy,dz]=cafePlacement.delta_scene;
          for(let i=span.start;i<span.start+span.count;i++)positions.setXYZ(i,positions.getX(i)+dx,positions.getY(i)+dy,positions.getZ(i)+dz);
          positions.needsUpdate=true;mesh.geometry.computeBoundingBox();mesh.geometry.computeBoundingSphere();
        }
        if(asset.metadata.source_kind==='local_scan'){
          const {createScanSurfaceMask}=await import('@/lib/map/citadel-scan');
          const mask=await createScanSurfaceMask(asset.metadata as import('@/lib/map/citadel-scan').ScanManifest,model.origin,signal);
          if(signal.aborted){mask.dispose();return;}
          disposeSurfaceMask=mask.dispose;
          for(const material of [groundMaterial,...gridMats,buildingMaterial,duplicateMaterial,mosqueOriginalMaterial,clearanceDepth,roadMaterial,greenMaterial,...(referenceTools?.surfaceMaterials()||[])])mask.attach(material);
          updateClearance.current=()=>{clearanceEnabled.value=0;mask.setEnabled(visibleRef.current.citadel&&!cutaway.current);requestDraw();};
        }else updateClearance.current=()=>{
          const [min,max]=asset.metadata.bounds_local;
          clearanceRegion.value.set(asset.root.position.x+(min[0]+max[0])/2,asset.root.position.z+(min[2]+max[2])/2,
            (max[0]-min[0])/2+clearanceRef.current,(max[2]-min[2])/2+clearanceRef.current);
          clearanceEnabled.value=visibleRef.current.citadel && clearanceRef.current>0?1:0;
          requestDraw();
        };
        updateClearance.current();
        for(const mesh of cityMeshes.values())mesh.customDepthMaterial=clearanceDepth;
        const raised=new Map(asset.metadata.landmark_positions.map(p=>[p.source_id,p.position]));
        const originalLabelGround=new Map(referenceTools?.entities.map(entity=>[entity,entity.ground]));
        updateCitadelLandmarks.current=enabled=>{
          if(localScan&&referenceTools){
            for(const entity of referenceTools.entities){
              const p=raised.get(entity.tags.full_id);
              if(p)entity.ground=enabled?p[1]-entity.height-4:originalLabelGround.get(entity)!;
            }
            referenceTools.update();
          }
          const adjusted=points.map(point=>{
            const position=enabled?raised.get(point.properties.full_id):undefined;
            if(!position)return point;
            return {...point,position:[position[0]+asset.root.position.x,position[1],position[2]+asset.root.position.z] as [number,number,number]};
          });
          setLandmarks(adjusted);
          markerGeometry.setAttribute('position',new THREE.Float32BufferAttribute(adjusted.flatMap(p=>p.position),3));markerGeometry.computeBoundingSphere();requestDraw();
        };
        updateCitadelLandmarks.current(visibleRef.current.citadel);
        for(const span of asset.metadata.voxel_replacements?.[preset] || []) {
          const mesh=cityMeshes.get(span.file);if(!mesh) continue;
          const geometry=mesh.geometry;const total=geometry.getAttribute('position').count;
          if(span.start<0 || span.count<0 || span.start+span.count>total) continue;
          geometry.clearGroups();
          if(span.start)geometry.addGroup(0,span.start,0);
          geometry.addGroup(span.start,span.count,1);
          if(span.start+span.count<total)geometry.addGroup(span.start+span.count,total-span.start-span.count,0);
          mesh.material=[buildingMaterial,duplicateMaterial];
        }
        const center=asset.root.position.clone().add(new THREE.Vector3(...(asset.metadata.source_kind==='local_scan'?asset.metadata.focus_local||[0,30,0]:[0,30,0])));
        sun.castShadow=shadowsEnabled.current; sun.shadow.mapSize.set(2048,2048);sun.shadow.camera.left=-310;sun.shadow.camera.right=310;sun.shadow.camera.top=310;sun.shadow.camera.bottom=-310;
        sun.shadow.camera.near=1;sun.shadow.camera.far=1800;sun.shadow.bias=-.00025;sun.shadow.normalBias=.3;
        sun.position.copy(center).add(new THREE.Vector3(-350,600,200));sun.target.position.copy(center);scene.add(sun.target);
        requestDraw();
        citadelFocus.current=(angle=0,detail=false)=>{
          setCitadelSelected(true);setVisible(v=>({...v,citadel:true}));
          const destination=detail?(localScan?asset.root.position.clone().add(new THREE.Vector3(...(asset.metadata.detail_focus_local||[-83,30,95]))):center.clone().add(new THREE.Vector3(-65,5,75))):center;
          if(detail&&localScan&&displayed.variant!=='scan-full')void switchCitadel.current('scan-full');
          const distance=(detail?190:430)/Math.max(.4,Math.min(1,camera.aspect));
          flight.to(new THREE.Vector3(destination.x+Math.sin(angle)*distance,destination.y+distance*.55,destination.z+Math.cos(angle)*distance),destination,1250);
        };
      } catch(reason) {
        if(!signal.aborted) setCitadelError(reason instanceof Error?reason.message:String(reason));
      }
      if(signal.aborted)return;
      try{
        const {loadGrandMosque}=await import('@/lib/map/grand-mosque');
        const asset=await loadGrandMosque(model.origin,signal);
        disposeMosque=()=>{asset.dispose();asset.root.removeFromParent();};
        if(signal.aborted){disposeMosque();return;}
        const spans=asset.metadata.voxel_replacements[preset];
        if(spans?.length!==1)throw new Error('Missing mosque replacement geometry');
        // Validate before changing any visibility, retaining the original city on failure.
        for(const span of spans){
          const mesh=cityMeshes.get(span.file);if(!mesh)throw new Error(`Mosque chunk missing: ${span.file}`);
          const positions=mesh.geometry.getAttribute('position');
          if(span.start<0||span.count<=0||span.start+span.count>positions.count)throw new Error('Invalid mosque geometry span');
          const bytes=new Uint8Array(positions.array.buffer,positions.array.byteOffset+span.start*12,span.count*12);
          const hash=await crypto.subtle.digest('SHA-256',new Uint8Array(bytes));
          if(Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')!==span.sha256)throw new Error('Mosque source geometry changed; regenerate its asset');
        }
        if(signal.aborted){disposeMosque();return;}
        for(const span of spans){
          const mesh=cityMeshes.get(span.file)!;const total=mesh.geometry.getAttribute('position').count;
          mesh.geometry.clearGroups();if(span.start)mesh.geometry.addGroup(0,span.start,0);
          mesh.geometry.addGroup(span.start,span.count,1);
          if(span.start+span.count<total)mesh.geometry.addGroup(span.start+span.count,total-span.start-span.count,0);
          mesh.material=[buildingMaterial,mosqueOriginalMaterial];
        }
        mosqueOriginalMaterial.visible=!visibleRef.current.mosque;
        layerGroups.mosque.add(asset.root);setMosque(asset.metadata);
        mosqueFocus.current=()=>{setVisible(v=>({...v,mosque:true}));reset([asset.root.position.x,8,asset.root.position.z],105);};
        requestDraw();
      }catch(reason){disposeMosque();disposeMosque=()=>{};if(!signal.aborted)setMosqueError(reason instanceof Error?reason.message:String(reason));}
    }
    void mount().catch((reason: unknown) => {
      if (signal.aborted) return;
      cleanup(); setStatus(null); setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { controller.abort(); cleanup(); };
  }, [preset,localScan]);

  const layerLabel:Record<Layer,MessageKey>={buildings:'scene.layer.buildings',roads:'scene.layer.roads',green:'scene.layer.green',landmarks:'scene.layer.landmarks',ground:'scene.layer.ground',citadel:'scene.layer.citadel',mosque:'scene.layer.mosque'};
  const qualityLabel:Record<'overview'|'detail'|'full',MessageKey>={overview:'scene.quality.fast',detail:'scene.quality.detail',full:'scene.quality.full'};
  const citadelSourceLabel:MessageKey=citadel?.source_kind==='local_scan'?'scene.citadel.source.localScan':citadel?.source_kind==='user_import'?'scene.citadel.source.userImport':'scene.citadel.source.reconstruction';
  return <main className={`${styles.root} map-root-shell`} dir={dir} lang={language} data-camera-flight={moving?'moving':'idle'}>
    <h1 className={styles.srOnly}>{t('scene.srTitle')}</h1>
    <div ref={host} className={styles.canvas} aria-label={t('scene.canvasLabel')} />
    <details className={styles.panel} data-voxel-model-panel>
      <summary>{t('scene.panel.summary')}</summary>
      <section>
      
      <h2 className={styles.panelTitle}>{t('scene.panel.title')} <span>{t('scene.panel.titleSub')}</span></h2>
      <p>{t('scene.panel.intro')}</p>
      <label className={styles.select}>{t('scene.resolution.label')} <select data-resolution-select value={preset} onChange={e=>setPreset(e.target.value)}>
        <option value="1">{t('scene.resolution.fine')}</option><option value="2">{t('scene.resolution.standard')}</option><option value="5">{t('scene.resolution.light')}</option>
      </select></label>
      {manifest && <dl className={styles.stats}>
        <div><dt>{t('scene.stats.buildings')}</dt><dd data-stat="buildings" data-value={manifest.processed_buildings}>{n(manifest.processed_buildings)}</dd></div>
        <div><dt>{t('scene.stats.voxels')}</dt><dd data-stat="voxels" data-value={manifest.voxels}>{n(manifest.voxels)}</dd></div>
        <div><dt>{t('scene.stats.voxelEdge')}</dt><dd>{t('common.unit.metres',{value:manifest.voxel_size})}</dd></div>
      </dl>}
      <fieldset><legend>{t('scene.layers')}</legend>
        {(Object.keys(visible) as Layer[]).map(key=><label key={key} className={styles.layer}>
          <input type="checkbox" data-layer={key} checked={visible[key]} onChange={e=>setVisible({...visible,[key]:e.target.checked})}/>
          <i style={{background:`var(--voxel-${key})`}}/>
          {t(layerLabel[key])}
        </label>)}
      </fieldset>
      {landmarks.length>0 && <label className={styles.select}>{t('scene.landmark.find')}<select data-landmark-select defaultValue="" onChange={e=>{if(e.target.value) focus.current(landmarks[Number(e.target.value)].position);}}>
        <option value="">{t('scene.landmark.choose')}</option>{landmarks.map((p,i)=><option key={i} value={i}>{featureName(p.properties,language)}</option>)}
      </select></label>}
      <button data-action="reset" onClick={()=>focus.current()}>{t('scene.resetView')}</button>
      <section className={styles.citadel} data-citadel-model data-source-kind={citadel?.source_kind} data-citadel-variant={citadelVariant} aria-busy={citadelBusy} aria-label={t('scene.citadel.model')}>
        {!localScan&&<><label>{t('scene.citadel.clearance',{value:clearance})}
          <input aria-label={t('scene.citadel.clearanceLabel')} type="range" min="0" max="150" step="10" value={clearance} onChange={event=>setClearance(Number(event.target.value))}/>
        </label>
        <p>{t('scene.citadel.clearanceNote')}</p></>}
        <button data-action="citadel" disabled={!citadel} onClick={()=>citadelFocus.current()}>{t('scene.citadel.focus')}</button>
        {citadel && <button data-action="citadel-east" onClick={()=>citadelFocus.current(Math.PI/2)}>{t('scene.citadel.east')}</button>}
        {citadel && <button data-action="citadel-detail" onClick={()=>citadelFocus.current(0,true)}>{t('scene.citadel.details')}</button>}
        {citadel && localScan&&<div className={styles.citadelVariants} role="group" aria-label={t('scene.citadel.scanDetail')}>
          {(['overview','detail','full'] as const).map(quality=><button key={quality} data-scan-quality={quality} type="button" aria-pressed={citadelVariant==='scan-'+quality} disabled={citadelBusy} onClick={()=>void switchCitadel.current(('scan-'+quality) as CitadelVariant)}>{t(qualityLabel[quality])}</button>)}
        </div>}
        {citadel && localScan&&<p className={styles.note}>{t('scene.citadel.scanNote')}</p>}
        {citadel && !localScan&&<div className={styles.citadelVariants} role="group" aria-label={t('scene.citadel.compare')}>
          <button data-citadel-variant="enhanced" type="button" aria-pressed={citadelVariant==='enhanced'} disabled={citadelBusy} onClick={()=>void switchCitadel.current('enhanced')}>{t('scene.citadel.enhanced')}</button>
          <button data-citadel-variant="original" type="button" aria-pressed={citadelVariant==='original'} disabled={citadelBusy} onClick={()=>void switchCitadel.current('original')}>{t('scene.citadel.original')}</button>
        </div>}
        {citadelBusy&&<p role="status">{t('scene.citadel.switching')}</p>}
        {!citadel && !citadelError && <p aria-live="polite">{t('scene.citadel.loading')}</p>}
        {citadelError && <p role="alert" data-error-detail={citadelError}>{localizeError(citadelError,language)}</p>}
        {citadel && <p>{t('scene.citadel.summary',{source:t(citadelSourceLabel),size:Number((citadel.glb_bytes/1e6).toFixed(2)),triangles:citadel.triangles})} {citadel.source_kind!=='local_scan'&&t(citadel.source_kind==='user_import'?'scene.citadel.note.userImport':'scene.citadel.note.reconstruction')} <a href={citadel.source_kind==='local_scan'?'/citadel-scan/SOURCES.md':citadel.presentation?'/citadel/ENHANCEMENT.md':'/citadel/SOURCES.md'}>{t('scene.citadel.sources')}</a></p>}
        {citadel?.source_kind==='local_scan'&&<p className={styles.note}>{t('scene.citadel.captureNote',{rms:Number((citadel.registration?.boundary_rms_metres||0).toFixed(2))})}</p>}
        {citadel?.presentation&&<p className={styles.note}>{t('scene.citadel.presentationNote')}</p>}
        {citadelSelected && citadel && <p data-testid="citadel-selection">{t('scene.citadel.selection',{lat:isolate(n(citadel.anchor_lonlat[1],6)),lon:isolate(n(citadel.anchor_lonlat[0],6))})}</p>}
      </section>
      <section className={styles.citadel} data-mosque-model aria-label={t('scene.mosque.model')}>
        <button data-action="mosque" disabled={!mosque} onClick={()=>mosqueFocus.current()}>{t('scene.mosque.go')}</button>
        {mosque&&<p>{t('scene.mosque.note',{triangles:mosque.triangles})}</p>}
        {mosqueError&&<p role="alert" data-error-detail={mosqueError}>{t('scene.mosque.error',{detail:localizeError(mosqueError,language)})}</p>}
      </section>
      <p className={styles.note}>{t('scene.orbitNote')}</p>
      {manifest && <p className={styles.note}>{t(localScan?'scene.heights.localScan':'scene.heights.estimated',{measured:manifest.height_counts.measured||0,levels:manifest.height_counts.levels||0,fallback:manifest.height_counts.fallback||0,subvoxel:manifest.subvoxel_buildings.length})}</p>}
      </section>
    </details>
    <div className={styles.sceneMeta}><strong>{t('scene.meta.place')}</strong><span>{manifest?t('scene.meta.buildings',{count:manifest.processed_buildings}):'…'}</span><b>{t('common.unit.metres',{value:Number(preset)})}</b></div>
    <nav className={styles.cameraTools} aria-label={t('map.camera.group')}>
      <button aria-label={t('map.camera.zoomIn')} data-tooltip={t('map.camera.zoomInShortcut')} aria-keyshortcuts="+" onClick={()=>navigation.current.zoom(.72)}><ViewerIcon name="plus"/></button>
      <button aria-label={t('map.camera.zoomOut')} data-tooltip={t('map.camera.zoomOutShortcut')} aria-keyshortcuts="-" onClick={()=>navigation.current.zoom(1.38)}><ViewerIcon name="minus"/></button>
      <span className={styles.toolDivider}/>
      <button aria-label={t('map.camera.north')} data-tooltip={t('map.camera.north')} onClick={()=>navigation.current.north()}><span ref={compass}><ViewerIcon name="compass"/></span><small aria-hidden="true">{t('map.camera.northShort')}</small></button>
      <button aria-label={t('map.camera.top')} data-tooltip={t('map.camera.top')} onClick={()=>navigation.current.top()}><ViewerIcon name="top"/></button>
      <button aria-label={t('map.camera.city')} data-tooltip={t('map.camera.city')} onClick={()=>focus.current()}><ViewerIcon name="city"/></button>
    </nav>
    {moving&&<div className={styles.travel} role="status"><i/> {t('map.camera.travelling')}</div>}
    {status && !error && <div role="status" className={styles.status}>{t(status.key,status.params)}</div>}
    {error && <div role="alert" data-error-detail={error} className={styles.error}>{localizeError(error,language)}</div>}
    {dataError && <div role="alert" data-error-detail={String(dataError.params?.detail??'')} className={styles.error}>{t(dataError.key,dataError.params)}</div>}
    <footer className={styles.credit}>{t('scene.credit')}</footer>
  </main>;
}
