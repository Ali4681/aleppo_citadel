'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import styles from './VoxelCity.module.css';
import type { Group } from 'three';
import type { CitadelMetadata, CitadelVariant } from '@/lib/map/citadel';
import { sha256Hex } from '@/lib/map/sha256';
import type { ReferenceManifest } from '@/lib/map/reference-frame';
import type { MosqueMetadata } from '@/lib/map/grand-mosque';
import ViewerIcon from './ViewerIcon';
import { featureName, localizeError } from '@/lib/map/locale';
import { HISTORIC_DAMAGE_COLOR } from '@/lib/damage';
import { useI18n, useDocumentTitle } from '@/i18n/react';
import { subscribeLanguage } from '@/i18n/state';
import { t as translateNow, type MessageKey, type MessageParams } from '@/i18n/translate';
import { formatNumber, isolate } from '@/i18n/format';
import { SKY, VOXEL, VOXEL_SCENE } from '@/lib/map/scene-palette';
import { getTheme, subscribeTheme } from '@/theme/theme';
import { utm37ToWgs84, wgs84ToUtm37 } from '@/lib/map/utm37';
import type { DrawState, LonLat, RoadDraw } from '@/lib/map/road-draw';
import { Select } from './console/Select';
import ExportDialog from './console/reports/ExportDialog';
import { mapSession } from '@/lib/map/map-session';
import { accessOf } from '@/lib/access';
import type { EditNotice, EditSession, MapEditor } from '@/lib/map/map-edit';

/** Status and data errors are kept as message keys, so they re-render when the language changes. */
type Notice = { key: MessageKey; params?: MessageParams };

/** Baked overlays paint OSM-tagged ruins pure red; repaint them so they never read as a step of the damage scale. */
const HISTORIC_RGB = [1, 3, 5].map((i) => parseInt(HISTORIC_DAMAGE_COLOR.slice(i, i + 2), 16));
function repaintHistoricDamage(colors: Uint8Array) {
  for (let i = 0; i < colors.length; i += 3)
    if (colors[i] === 255 && colors[i + 1] === 0 && colors[i + 2] === 0) {
      colors[i] = HISTORIC_RGB[0];
      colors[i + 1] = HISTORIC_RGB[1];
      colors[i + 2] = HISTORIC_RGB[2];
    }
  return colors;
}

type Manifest = {
  voxel_size: number;
  processed_buildings: number;
  voxels: number;
  columns: number;
  origin: [number, number];
  bounds: [number, number, number, number];
  geographic_bounds: [number, number, number, number];
  height_counts: Record<string, number>;
  subvoxel_buildings: string[];
  chunks: { file: string; vertices: number; bytes: number }[];
  roads: number;
  green_areas: number;
  duration_seconds: number;
};
type Landmark = { position: [number, number, number]; properties: Record<string, string> };
type Layer = 'buildings' | 'roads' | 'green' | 'landmarks' | 'ground' | 'citadel' | 'mosque';

/**
 * Set only by the field app's embedded map (/embed/map): phone-sized defaults (5 m model, light citadel scan, no
 * shadows, pixel ratio at most 1.5, paused while hidden), tap-to-select handed to the app, and focus by building ID.
 * Without it the component behaves exactly as on the dashboard.
 */
export type EmbedHooks = {
  /** A building was tapped (city asset ID when the API sent its record, and its external ID); true when the app handles it. */
  onSelect: (building: { id: string | null; externalId: string | null }) => boolean;
  onError: (message: string) => void;
  onLoaded: () => void;
  /** Receives the focus function once the map is mounted (null on unmount). */
  register: (api: { focusBuilding: (ids: { id: string; externalId?: string | null }) => void } | null) => void;
  /** The engineer's area as a longitude/latitude box [west, south, east, north], to open the map on it. */
  area?: [number, number, number, number] | null;
};

/** The 3D city with the Graphite & Olive map chrome (DESIGN.md §12). */
/** The export sheet's API on the map's session (the console's request/download shape; errors carry the API message). */
function exportApi() {
  const session = mapSession();
  const request = async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const response = await session.fetch(
      path,
      undefined,
      init.method ? { method: init.method, body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined } : undefined,
    );
    const body = (await response.json().catch(() => ({}))) as { message?: unknown };
    if (!response.ok) throw new Error(Array.isArray(body.message) ? body.message.join(' ') : String(body.message ?? translateNow('exports.error')));
    return body as T;
  };
  return { request, download: session.download, can: session.can };
}

export default function VoxelCity({ citadelSource, embed }: { citadelSource: 'legacy' | 'local_scan'; embed?: EmbedHooks }) {
  const localScan = citadelSource === 'local_scan';
  const embedded = Boolean(embed);
  const embedRef = useRef(embed);
  useEffect(() => {
    embedRef.current = embed;
  }, [embed]);
  const { language, dir, t } = useI18n();
  useDocumentTitle('meta.mapTitle');
  // Data editors see the buildings and roads layers only (read after mount: the session lives in sessionStorage).
  const [dataEditor, setDataEditor] = useState(false);
  useEffect(() => {
    try {
      const user = JSON.parse(sessionStorage.getItem('aleppo-assets-user') ?? '{}') as { permissions?: string[] };
      setDataEditor(accessOf(user.permissions).proposesEdits);
    } catch {
      setDataEditor(false);
    }
  }, []);
  const n = (value: number | string, digits = 2) => formatNumber(value, { maximumFractionDigits: digits }, language);
  const host = useRef<HTMLDivElement>(null);
  const locationPickMode = useRef(false);
  // Line drawing for the console's create form (road-draw.ts). The form may ask before the scene exists, so its latest
  // request waits here and is applied when the drawing layer mounts.
  const drawRequest = useRef<{ enabled: boolean; points: LonLat[]; width: number }>({ enabled: false, points: [], width: 0 });
  const drawApi = useRef<RoadDraw | null>(null);
  const [drawState, setDrawState] = useState<DrawState | null>(null);
  // Data editors: editing a footprint or a line on the map (map-edit.ts). A request from the console that arrives
  // before the map has loaded waits here.
  const editor = useRef<MapEditor | null>(null);
  // Road markings on the map (dead ends): the toggles under the roads layer, once the reference tools are mounted.
  const referenceRef = useRef<{ setDeadEndsVisible: (value: boolean) => void; setClosuresVisible: (value: boolean) => void } | null>(null);
  const [roadMarks, setRoadMarks] = useState<{ deadEnds: boolean; closures: boolean } | null>(null);
  const editRequest = useRef<{ entity: 'building' | 'road'; assetId: string | null; externalId: string | null } | null>(null);
  const [editSession, setEditSession] = useState<EditSession | null>(null);
  const [editNotice, setEditNotice] = useState<EditNotice | null>(null);
  useEffect(() => {
    if (!editNotice) return;
    const timer = window.setTimeout(() => setEditNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [editNotice]);
  useEffect(() => {
    const points = (value: unknown): LonLat[] =>
      Array.isArray(value)
        ? value
            .filter((p): p is LonLat => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n)))
            .map((p) => [p[0], p[1]])
        : [];
    const receiveMode = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent) return;
      const data = event.data;
      if (data?.type === 'ALEPPO_MAP_PICK_MODE') locationPickMode.current = data.enabled === true;
      else if (data?.type === 'ALEPPO_MAP_DRAW') {
        drawRequest.current = { enabled: data.enabled === true, points: points(data.points), width: Number(data.width) || 0 };
        drawApi.current?.setActive(drawRequest.current.enabled, drawRequest.current.points);
        drawApi.current?.setWidth(drawRequest.current.width);
      } else if (data?.type === 'ALEPPO_MAP_DRAW_SET') {
        drawRequest.current.points = points(data.points);
        drawApi.current?.setPoints(drawRequest.current.points);
      } else if (data?.type === 'ALEPPO_MAP_DRAW_WIDTH') {
        drawRequest.current.width = Number(data.width) || 0;
        drawApi.current?.setWidth(drawRequest.current.width);
      } else if (data?.type === 'ALEPPO_MAP_EDIT_SHAPE' && (data.entity === 'building' || data.entity === 'road')) {
        const request = {
          entity: data.entity as 'building' | 'road',
          assetId: typeof data.id === 'string' ? data.id : null,
          externalId: typeof data.externalId === 'string' ? data.externalId : null,
        };
        if (editor.current) void editor.current.start(request);
        else editRequest.current = request;
      }
    };
    window.addEventListener('message', receiveMode);
    if (window.parent !== window) window.parent.postMessage({ type: 'ALEPPO_MAP_READY' }, window.location.origin);
    return () => window.removeEventListener('message', receiveMode);
  }, []);
  const groups = useRef<Partial<Record<Layer, Group>>>({});
  const focus = useRef<(position?: [number, number, number], distance?: number) => void>(() => {});
  const invalidate = useRef<() => void>(() => {});
  const replacementMaterial = useRef<{ visible: boolean } | undefined>(undefined);
  const updateCitadelLandmarks = useRef<(enabled: boolean) => void>(() => {});
  const [preset, setPreset] = useState(embedded ? '5' : '2');
  const [manifest, setManifest] = useState<Manifest>();
  const [landmarks, setLandmarks] = useState<Landmark[]>([]);
  const [landmark, setLandmark] = useState('');
  const [status, setStatus] = useState<Notice | null>({ key: 'scene.status.preparing' });
  const [error, setError] = useState('');
  const [dataError, setDataError] = useState<Notice | null>(null);
  const cutaway = useRef(false),
    shadowsEnabled = useRef(true);
  const [citadel, setCitadel] = useState<CitadelMetadata>();
  const [citadelError, setCitadelError] = useState('');
  const [citadelSelected, setCitadelSelected] = useState(false);
  const initialCitadel: CitadelVariant = localScan ? (embedded ? 'scan-overview' : 'scan-full') : 'enhanced';
  const [citadelVariant, setCitadelVariant] = useState<CitadelVariant>(initialCitadel);
  const citadelVariantRef = useRef<CitadelVariant>(initialCitadel);
  const [citadelBusy, setCitadelBusy] = useState(false);
  const switchCitadel = useRef<(variant: CitadelVariant) => Promise<void>>(async () => {});
  const [clearance, setClearance] = useState(localScan ? 0 : 50);
  const clearanceRef = useRef(localScan ? 0 : 50);
  const updateClearance = useRef<() => void>(() => {});
  const citadelFocus = useRef<(angle?: number, detail?: boolean) => void>(() => {});
  const [mosque, setMosque] = useState<MosqueMetadata>();
  const [mosqueError, setMosqueError] = useState('');
  const mosqueFocus = useRef<() => void>(() => {});
  const mosqueOriginal = useRef<{ visible: boolean } | undefined>(undefined);
  const [moving, setMoving] = useState(false);
  const navigation = useRef<{ zoom: (factor: number) => void; north: () => void; top: () => void }>({ zoom: () => {}, north: () => {}, top: () => {} });
  /** The ground the camera sees, as a WGS84 bbox (minLon, minLat, maxLon, maxLat), for "Export the current view". */
  const viewBounds = useRef<() => [number, number, number, number] | null>(() => null);
  const [canExport, setCanExport] = useState(false);
  const [exportSheet, setExportSheet] = useState<{ view: [number, number, number, number] | null; api: ReturnType<typeof exportApi> } | null>(null);
  useEffect(() => {
    // The field app's embedded map never offers exports; elsewhere only people with the export permission see it.
    if (!embedded) setCanExport(mapSession().can('export'));
  }, [embedded]);
  const compass = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState<Record<Layer, boolean>>({
    buildings: true,
    roads: true,
    green: true,
    landmarks: true,
    ground: true,
    citadel: true,
    mosque: true,
  });
  const visibleRef = useRef(visible);

  useEffect(() => {
    visibleRef.current = visible;
    for (const key of Object.keys(visible) as Layer[]) {
      const group = groups.current[key];
      if (group) group.visible = visible[key] && !(cutaway.current && key !== 'roads');
    }
    invalidate.current();
    if (replacementMaterial.current) replacementMaterial.current.visible = !visible.citadel;
    if (mosqueOriginal.current) mosqueOriginal.current.visible = !visible.mosque;
    updateCitadelLandmarks.current(visible.citadel);
    updateClearance.current();
  }, [visible]);

  useEffect(() => {
    clearanceRef.current = clearance;
    updateClearance.current();
  }, [clearance]);
  useEffect(() => {
    setClearance(localScan ? 0 : 50);
  }, [localScan]);

  useEffect(() => {
    const target = host.current;
    if (!target) return;
    const controller = new AbortController();
    const { signal } = controller;
    let cleanup = () => {};
    setError('');
    setManifest(undefined);
    setLandmarks([]);
    setStatus({ key: 'scene.status.reading' });
    setCitadel(undefined);
    setCitadelError('');
    setCitadelSelected(false);
    setCitadelBusy(false);
    switchCitadel.current = async () => {};
    if (localScan && !citadelVariantRef.current.startsWith('scan-')) citadelVariantRef.current = embedded ? 'scan-overview' : 'scan-full';
    if (!localScan && citadelVariantRef.current.startsWith('scan-')) citadelVariantRef.current = 'enhanced';
    setMosque(undefined);
    setMosqueError('');
    setMoving(false);
    setDataError(null);
    cutaway.current = false;
    shadowsEnabled.current = !embedded;
    // Embedded: a building to focus that arrives before the names and footprints are mounted waits here.
    type FocusTarget = { id: string; externalId?: string | null };
    let pendingFocus: FocusTarget | undefined;
    let focusBuilding = (target: FocusTarget) => {
      pendingFocus = target;
    };
    embedRef.current?.register({ focusBuilding: (target) => focusBuilding(target) });
    const base = `/aleppo-model-${preset}m`;
    async function fetchFile(file: string) {
      const response = await fetch(`${base}/${file}`, { signal });
      if (!response.ok) throw new Error(`${file}: HTTP ${response.status}. Generate the ${preset} m model using the processing CLI.`);
      return response;
    }
    async function mount() {
      const [THREE, { OrbitControls }, response, { createCameraFlight }] = await Promise.all([
        import('three'),
        import('three/examples/jsm/controls/OrbitControls.js'),
        fetchFile('manifest.json'),
        import('@/lib/map/camera-flight'),
      ]);
      const model = (await response.json()) as Manifest;
      if (signal.aborted) return;
      if (model.voxel_size !== Number(preset) || !model.chunks?.length) throw new Error('Invalid or empty model manifest');
      setManifest(model);
      let reference: ReferenceManifest | undefined;
      try {
        const r = await fetch('/map-overlays/manifest.json', { signal });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        reference = (await r.json()) as ReferenceManifest;
      } catch (reason) {
        if (signal.aborted) return;
        setDataError({ key: 'scene.error.overlays', params: { detail: String(reason) } });
      }
      if (signal.aborted) return;
      const renderer = new THREE.WebGLRenderer({ antialias: !embedded, powerPreference: 'high-performance' });
      renderer.setPixelRatio(
        embedded
          ? Math.min(window.devicePixelRatio, 1.5)
          : localScan
            ? Math.min(Math.max(window.devicePixelRatio, 1.5), 2)
            : Math.min(window.devicePixelRatio, 1.5),
      );
      const sky = SKY;
      const paintSky = () => {
        renderer.setClearColor(sky[getTheme()]);
        dirty = true;
      };
      renderer.setClearColor(sky[getTheme()]);
      const stopSky = subscribeTheme(paintSky);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.shadowMap.enabled = !embedded;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      target!.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(45, 1, 1, 30000);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.09;
      controls.rotateSpeed = 0.65;
      controls.panSpeed = 0.85;
      controls.zoomSpeed = 0.75;
      controls.zoomToCursor = true;
      controls.screenSpacePanning = false;
      controls.minPolarAngle = 0.025;
      controls.minDistance = 8;
      controls.maxDistance = 14000;
      controls.maxPolarAngle = Math.PI * 0.49;
      renderer.domElement.tabIndex = 0;
      controls.listenToKeyEvents(renderer.domElement);
      const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
      const flight = createCameraFlight(
        camera,
        controls,
        (value) => {
          if (!signal.aborted) setMoving(value);
        },
        () => reducedMotion.matches,
      );
      let initialView = true;
      const span = Math.max(model.bounds[2] - model.bounds[0], model.bounds[3] - model.bounds[1]);
      const reset = (point: [number, number, number] = [0, 0, 0], distanceOverride?: number) => {
        const distance = (distanceOverride ?? (point.some((n) => n !== 0) ? 180 : span * 0.85)) / Math.max(0.1, Math.min(1, camera.aspect));
        const destination = new THREE.Vector3(...point),
          position = new THREE.Vector3(point[0] + distance * 0.7, point[1] + distance, point[2] + distance);
        if (initialView) {
          camera.position.copy(position);
          controls.target.copy(destination);
          controls.update();
          initialView = false;
        } else flight.to(position, destination);
      };
      focus.current = reset;
      viewBounds.current = () => {
        // The four screen corners on the ground (y = 0); a corner above the horizon stops at a few orbit distances.
        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
          ray = new THREE.Raycaster(),
          limit = camera.position.distanceTo(controls.target) * 4;
        const points = [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([x, y]) => {
          ray.setFromCamera(new THREE.Vector2(x, y), camera);
          const hit = new THREE.Vector3();
          return ray.ray.intersectPlane(plane, hit) && hit.distanceTo(camera.position) <= limit ? hit : ray.ray.at(limit, new THREE.Vector3());
        });
        const lonLat = points.map((p) => utm37ToWgs84(p.x + model.origin[0], -p.z + model.origin[1]));
        const [w, s, e, n] = model.geographic_bounds;
        const box: [number, number, number, number] = [
          Math.max(w, Math.min(...lonLat.map((p) => p[0]))),
          Math.max(s, Math.min(...lonLat.map((p) => p[1]))),
          Math.min(e, Math.max(...lonLat.map((p) => p[0]))),
          Math.min(n, Math.max(...lonLat.map((p) => p[1]))),
        ];
        return box[0] < box[2] && box[1] < box[3] ? box : null;
      };
      reset();
      navigation.current = {
        zoom: (factor) => {
          const offset = camera.position.clone().sub(controls.target);
          offset.setLength(THREE.MathUtils.clamp(offset.length() * factor, controls.minDistance, controls.maxDistance));
          flight.to(controls.target.clone().add(offset), controls.target, 450);
        },
        north: () => {
          const orbit = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
          orbit.theta = 0;
          flight.to(new THREE.Vector3().setFromSpherical(orbit).add(controls.target), controls.target, 700);
        },
        top: () => {
          const orbit = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
          orbit.phi = 0.035;
          flight.to(new THREE.Vector3().setFromSpherical(orbit).add(controls.target), controls.target, 800);
        },
      };
      scene.add(new THREE.HemisphereLight(VOXEL_SCENE.skyLight, VOXEL_SCENE.groundLight, 2));
      const sun = new THREE.DirectionalLight(VOXEL_SCENE.sun, 3);
      sun.position.set(-1000, 2000, 800);
      scene.add(sun);
      const layerGroups = Object.fromEntries(
        (['buildings', 'roads', 'green', 'landmarks', 'ground', 'citadel', 'mosque'] as Layer[]).map((key) => {
          const group = new THREE.Group();
          group.name = key;
          group.visible = visibleRef.current[key];
          scene.add(group);
          return [key, group];
        }),
      ) as Record<Layer, Group>;
      groups.current = layerGroups;
      const groundMaterial = new THREE.MeshStandardMaterial({ color: VOXEL_SCENE.ground, roughness: 1 });
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(span * 1.35, span * 1.35), groundMaterial);
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -0.05;
      layerGroups.ground.add(ground);
      ground.receiveShadow = true;
      const grid = new THREE.GridHelper(Math.ceil(span / 100) * 100, Math.ceil(span / 100), VOXEL_SCENE.gridMajor, VOXEL_SCENE.ground);
      const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
      gridMats.forEach((m) => {
        m.transparent = true;
        m.opacity = 0.2;
        m.depthWrite = false;
      });
      grid.position.y = 0.01;
      layerGroups.ground.add(grid);
      const buildingMaterial = new THREE.MeshStandardMaterial({
        color: reference ? 0xffffff : VOXEL.buildings,
        vertexColors: !!reference,
        roughness: 0.9,
        side: THREE.DoubleSide,
      });
      const clearanceRegion = { value: new THREE.Vector4(0, 0, 1, 1) };
      const clearanceEnabled = { value: 0 };
      const maskClearance = (shader: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }) => {
        shader.uniforms.clearanceRegion = clearanceRegion;
        shader.uniforms.clearanceEnabled = clearanceEnabled;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec2 clearancePoint;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nclearancePoint=position.xz;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec2 clearancePoint; uniform vec4 clearanceRegion; uniform float clearanceEnabled;')
          .replace(
            '#include <clipping_planes_fragment>',
            '#include <clipping_planes_fragment>\nif(clearanceEnabled>.5 && length((clearancePoint-clearanceRegion.xy)/clearanceRegion.zw)<1.) discard;',
          );
      };
      const clearanceDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
      clearanceDepth.onBeforeCompile = maskClearance;
      buildingMaterial.onBeforeCompile = (shader) => {
        maskClearance(shader);
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 voxelPoint;');
        shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvoxelPoint=position;');
        shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 voxelPoint;');
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec3 c=voxelPoint/${model.voxel_size.toFixed(5)}; vec3 f=abs(fract(c+.5)-.5);
          vec3 n=abs(normalize(cross(dFdx(voxelPoint),dFdy(voxelPoint))));
          float edge=n.y>.5?min(f.x,f.z):(n.x>.5?min(f.y,f.z):min(f.x,f.y));
          float aa=max(length(fwidth(c)),.002);
          diffuseColor.rgb*=mix(.84,1.,smoothstep(.008,.008+aa,edge));`,
        );
      };
      const roadMaterial = new THREE.LineBasicMaterial({ color: VOXEL.roads });
      const duplicateMaterial = buildingMaterial.clone();
      duplicateMaterial.onBeforeCompile = buildingMaterial.onBeforeCompile;
      const mosqueOriginalMaterial = buildingMaterial.clone();
      mosqueOriginalMaterial.onBeforeCompile = buildingMaterial.onBeforeCompile;
      mosqueOriginalMaterial.visible = true;
      mosqueOriginal.current = mosqueOriginalMaterial;
      duplicateMaterial.visible = !visibleRef.current.citadel;
      replacementMaterial.current = duplicateMaterial;
      const cityMeshes = new Map<string, InstanceType<typeof THREE.Mesh>>();
      const greenMaterial = new THREE.MeshStandardMaterial({ color: VOXEL.green, roughness: 1, side: THREE.DoubleSide });
      const landmarkMaterial = new THREE.PointsMaterial({ color: VOXEL.landmarks, size: 9, sizeAttenuation: false });
      let frame = 0;
      let dirty = true;
      const requestDraw = () => {
        dirty = true;
      };
      const updateCanvasLanguage = () => {
        renderer.domElement.setAttribute('aria-label', translateNow('map.canvas.label'));
        requestDraw();
      };
      const cleanupCanvasLanguage = subscribeLanguage(updateCanvasLanguage);
      updateCanvasLanguage();
      document.addEventListener('fullscreenchange', requestDraw);
      invalidate.current = requestDraw;
      controls.addEventListener('change', requestDraw);
      let interactionUntil = 0,
        lastLabelUpdate = 0;
      const interrupt = () => {
        flight.cancel();
        interactionUntil = performance.now() + 250;
      };
      const changed = () => {
        interactionUntil = performance.now() + 180;
      };
      controls.addEventListener('start', interrupt);
      controls.addEventListener('change', changed);
      const keyNavigation = (event: KeyboardEvent) => {
        if (draw?.active && !(event.target instanceof HTMLElement && event.target.closest('input,textarea,select,[contenteditable]'))) {
          if (event.key === 'Escape') {
            event.preventDefault();
            if (editor.current?.active) editor.current.cancel();
            else window.parent.postMessage({ type: 'ALEPPO_MAP_DRAW_COMMAND', command: 'cancel' }, window.location.origin);
            return;
          }
          if (event.key === 'Backspace') {
            event.preventDefault();
            draw.undo();
            return;
          }
          if (event.key === 'Enter' && !(event.target instanceof HTMLElement && event.target.closest('button,a'))) {
            event.preventDefault();
            draw.finish();
            return;
          }
        }
        if (event.key === 'Escape') flight.cancel();
        if (event.target === renderer.domElement) {
          if (['+', '='].includes(event.key)) {
            event.preventDefault();
            navigation.current.zoom(0.72);
          }
          if (event.key === '-') {
            event.preventDefault();
            navigation.current.zoom(1.38);
          }
        }
      };
      document.addEventListener('keydown', keyNavigation);
      const observer = new ResizeObserver(() => {
        const width = target!.clientWidth,
          height = target!.clientHeight;
        flight.cancel();
        const aspect = width / Math.max(1, height);
        // Preserve framing when the viewport becomes narrow, including mobile.
        camera.position
          .sub(controls.target)
          .multiplyScalar(Math.min(1, camera.aspect) / Math.max(0.1, Math.min(1, aspect)))
          .add(controls.target);
        renderer.setSize(width, height);
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
        requestDraw();
      });
      observer.observe(target!);
      const lost = (event: Event) => {
        event.preventDefault();
        setError('Graphics context lost. Reload or select the 5 m model.');
        embedRef.current?.onError('webgl-context-lost');
      };
      renderer.domElement.addEventListener('webglcontextlost', lost);
      const geometries: InstanceType<typeof THREE.BufferGeometry>[] = [];
      let disposeAsset = () => {};
      let disposeSurfaceMask = () => {};
      let disposeMosque = () => {};
      let referenceTools: Awaited<ReturnType<typeof import('@/lib/map/reference-tools').mountReferenceTools>> | undefined;
      let draw: RoadDraw | undefined;
      // A road saved in the console (any tab) appears on this map at once (CreateRecordSheet posts it).
      const roadChannel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('aleppo-map');
      if (roadChannel)
        roadChannel.onmessage = (event: MessageEvent) => {
          if (event.data?.type === 'road-created' && event.data.feature?.geometry) {
            referenceTools?.addRoad(event.data.feature);
            draw?.refreshSnap();
          }
          // A data edit was approved in the review queue: redraw that building (re-voxelized) or road now.
          if (event.data?.type === 'data-edit-approved' && event.data.record && typeof event.data.entityType === 'string') {
            editor.current?.approved(event.data.entityType, event.data.record as Record<string, unknown>);
            draw?.refreshSnap();
          }
        };
      const pointerStart = { x: 0, y: 0 };
      const down = (event: PointerEvent) => {
        pointerStart.x = event.clientX;
        pointerStart.y = event.clientY;
        renderer.domElement.focus({ preventScroll: true });
      };
      // Embedded (touch): a finger moves more than a mouse, and a double tap must not first fire the single tap, so
      // a tap waits briefly for a second one before it selects.
      let tapTimer = 0,
        lastTap = { at: 0, x: 0, y: 0 };
      const pick = (event: PointerEvent) => {
        if (Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > (embedded ? 10 : 5)) return;
        // Drawing a line: a click places a point, a short right-click takes the last one back.
        if (draw?.active) {
          if (event.button === 2) draw.undo();
          else if (event.button === 0) draw.click(event.clientX, event.clientY, event.shiftKey);
          return;
        }
        // The closure form is open: a click moves A or B (or does nothing) and never selects something else.
        if (event.button === 0 && referenceTools?.closureClick(event.clientX, event.clientY)) return;
        if (embedded) {
          if (!event.isPrimary) return;
          const now = performance.now();
          if (now - lastTap.at < 300 && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 30) {
            window.clearTimeout(tapTimer);
            lastTap = { at: 0, x: 0, y: 0 };
            approach(event);
            return;
          }
          lastTap = { at: now, x: event.clientX, y: event.clientY };
          const { clientX, clientY } = event;
          window.clearTimeout(tapTimer);
          tapTimer = window.setTimeout(() => selectAt(clientX, clientY), 300);
          return;
        }
        selectAt(event.clientX, event.clientY);
      };
      const selectAt = (clientX: number, clientY: number) => {
        const rect = renderer.domElement.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, (-(clientY - rect.top) / rect.height) * 2 + 1), camera);
        if (window.parent !== window && locationPickMode.current) {
          const point = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
          if (point && Math.abs(point.x) < span * 0.7 && Math.abs(point.z) < span * 0.7) {
            const [longitude, latitude] = utm37ToWgs84(model.origin[0] + point.x, model.origin[1] - point.z);
            window.parent.postMessage({ type: 'ALEPPO_MAP_LOCATION_PICKED', longitude, latitude }, window.location.origin);
          }
          return;
        }
        setCitadelSelected(layerGroups.citadel.visible && ray.intersectObjects(layerGroups.citadel.children, true).length > 0);
        referenceTools?.handlePick(ray);
      };
      renderer.domElement.addEventListener('pointerdown', down);
      renderer.domElement.addEventListener('pointerup', pick);
      const hover = (event: PointerEvent) => {
        if (draw?.active && event.pointerType !== 'touch') draw.hover(event.clientX, event.clientY);
      };
      const leave = () => draw?.leave();
      const menu = (event: MouseEvent) => {
        if (draw?.active) event.preventDefault();
      };
      renderer.domElement.addEventListener('pointermove', hover);
      renderer.domElement.addEventListener('pointerleave', leave);
      renderer.domElement.addEventListener('contextmenu', menu);
      const approach = (event: MouseEvent) => {
        if (draw?.active) {
          draw.finish();
          return;
        }
        const rect = renderer.domElement.getBoundingClientRect(),
          ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, (-(event.clientY - rect.top) / rect.height) * 2 + 1), camera);
        const hit = ray.intersectObjects(
          [layerGroups.buildings, layerGroups.citadel, layerGroups.mosque, layerGroups.ground].filter((g) => g.visible),
          true,
        )[0];
        if (hit) {
          const offset = camera.position.clone().sub(controls.target);
          offset.setLength(THREE.MathUtils.clamp(offset.length() * 0.4, 35, 180));
          flight.to(hit.point.clone().add(offset), hit.point, 900);
        }
      };
      if (!embedded) renderer.domElement.addEventListener('dblclick', approach);
      // Embedded: stop drawing while the app is in the background or the page is hidden.
      const visibility = () => {
        cancelAnimationFrame(frame);
        if (document.visibilityState === 'visible') {
          requestDraw();
          animate();
        }
      };
      cleanup = () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
        controls.dispose();
        document.removeEventListener('fullscreenchange', requestDraw);
        cleanupCanvasLanguage();
        stopSky();
        flight.cancel();
        navigation.current = { zoom: () => {}, north: () => {}, top: () => {} };
        document.removeEventListener('keydown', keyNavigation);
        renderer.domElement.removeEventListener('dblclick', approach);
        window.clearTimeout(tapTimer);
        document.removeEventListener('visibilitychange', visibility);
        focusBuilding = () => {};
        controls.removeEventListener('start', interrupt);
        controls.removeEventListener('change', changed);
        editor.current?.dispose();
        editor.current = null;
        referenceRef.current = null;
        setRoadMarks(null);
        setEditSession(null);
        referenceTools?.dispose();
        draw?.dispose();
        drawApi.current = null;
        roadChannel?.close();
        setDrawState(null);
        controls.removeEventListener('change', requestDraw);
        invalidate.current = () => {};
        replacementMaterial.current = undefined;
        sun.shadow.dispose();
        updateCitadelLandmarks.current = () => {};
        updateClearance.current = () => {};
        disposeAsset();
        disposeSurfaceMask();
        citadelFocus.current = () => {};
        disposeMosque();
        mosqueFocus.current = () => {};
        mosqueOriginal.current = undefined;
        renderer.domElement.removeEventListener('pointerdown', down);
        renderer.domElement.removeEventListener('pointerup', pick);
        renderer.domElement.removeEventListener('pointermove', hover);
        renderer.domElement.removeEventListener('pointerleave', leave);
        renderer.domElement.removeEventListener('contextmenu', menu);
        renderer.domElement.removeEventListener('webglcontextlost', lost);
        scene.traverse((object) => {
          if ('geometry' in object) (object as InstanceType<typeof THREE.Mesh>).geometry.dispose();
        });
        // Includes material instances not yet attached when a fetch fails.
        [groundMaterial, buildingMaterial, duplicateMaterial, mosqueOriginalMaterial, clearanceDepth, roadMaterial, greenMaterial, landmarkMaterial].forEach(
          (m) => m.dispose(),
        );
        const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material];
        gridMaterials.forEach((m) => m.dispose());
        geometries.forEach((g) => g.dispose());
        renderer.dispose();
        renderer.domElement.remove();
        groups.current = {};
        focus.current = () => {};
      };
      const animate = () => {
        frame = requestAnimationFrame(animate);
        const now = performance.now();
        flight.update(now);
        controls.update();
        const interacting = flight.active || now < interactionUntil;
        const pixelRatio = embedded
          ? Math.min(window.devicePixelRatio, interacting ? 1 : 1.5)
          : localScan
            ? interacting
              ? Math.min(window.devicePixelRatio, 1.5)
              : Math.min(Math.max(window.devicePixelRatio, 1.5), 2)
            : Math.min(window.devicePixelRatio, interacting ? 1 : 1.5);
        if (renderer.getPixelRatio() !== pixelRatio) {
          renderer.setPixelRatio(pixelRatio);
          requestDraw();
        }
        if (compass.current) compass.current.style.transform = `rotate(${(-controls.getAzimuthalAngle() * 180) / Math.PI}deg)`;
        // Static views do not continuously redraw the full city or its shadow map.
        if (dirty) {
          if (!flight.active || now - lastLabelUpdate > 65) {
            referenceTools?.update();
            lastLabelUpdate = now;
          }
          renderer.render(scene, camera);
          draw?.update();
          editor.current?.update();
          dirty = false;
        }
      };
      animate();
      if (embedded) document.addEventListener('visibilitychange', visibility);
      // Framed by the console: the line drawing layer, idle until the create form turns it on.
      if (!embedded && window.parent !== window) {
        const { mountRoadDraw } = await import('@/lib/map/road-draw');
        if (signal.aborted) return;
        const toScene = ([longitude, latitude]: LonLat) => {
          const [easting, northing] = wgs84ToUtm37(longitude, latitude);
          return { x: easting - model.origin[0], z: model.origin[1] - northing };
        };
        draw = mountRoadDraw({
          root: target!,
          canvas: renderer.domElement,
          camera,
          controls,
          toScene,
          toLonLat: ({ x, z }) => utm37ToWgs84(model.origin[0] + x, model.origin[1] - z),
          ground: (clientX, clientY) => {
            const rect = renderer.domElement.getBoundingClientRect(),
              ray = new THREE.Raycaster();
            ray.setFromCamera(new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, (-(clientY - rect.top) / rect.height) * 2 + 1), camera);
            const point = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
            return point && Math.abs(point.x) < span * 0.7 && Math.abs(point.z) < span * 0.7 ? { x: point.x, z: point.z } : null;
          },
          roads: () => referenceTools?.roadFeatures() ?? [],
          buildings: () => referenceTools?.buildingFeatures() ?? [],
          requestDraw,
          // Kept here too, so a remount (another resolution) redraws the same line.
          onPoints: (points) => {
            drawRequest.current.points = points;
            window.parent.postMessage({ type: 'ALEPPO_MAP_DRAW_POINTS', points }, window.location.origin);
          },
          onState: (next) =>
            setDrawState((old) =>
              old &&
              old.active === next.active &&
              old.count === next.count &&
              old.finished === next.finished &&
              Math.round(old.length * 10) === Math.round(next.length * 10)
                ? old
                : next,
            ),
        });
        drawApi.current = draw;
        draw.setWidth(drawRequest.current.width);
        if (drawRequest.current.enabled) draw.setActive(true, drawRequest.current.points);
        const session = mapSession();
        if (session.access.proposesEdits || session.access.savesRoadLines) {
          const { mountMapEditor } = await import('@/lib/map/map-edit');
          if (signal.aborted) return;
          editor.current = mountMapEditor({
            root: target!,
            canvas: renderer.domElement,
            camera,
            draw,
            session,
            tools: () => referenceTools,
            toScene,
            voxels: { meshes: () => [...cityMeshes.values()], size: model.voxel_size },
            requestDraw,
            fly: (point, distance) => reset([point.x, 0, point.z], distance),
            onSession: setEditSession,
            onNotice: setEditNotice,
          });
        }
      }
      async function geometry(file: string, expectedVertices?: number) {
        const buffer = await (await fetchFile(file)).arrayBuffer();
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        if (buffer.byteLength % 12 || (expectedVertices !== undefined && buffer.byteLength !== expectedVertices * 12))
          throw new Error(`Corrupt geometry: ${file}`);
        const g = new THREE.BufferGeometry();
        geometries.push(g);
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buffer), 3));
        g.computeBoundingSphere();
        return g;
      }
      // Sequential chunk loading bounds transient memory and updates progress.
      for (let i = 0; i < model.chunks.length; i++) {
        const chunk = model.chunks[i];
        const g = await geometry(chunk.file, chunk.vertices);
        g.computeVertexNormals();
        if (reference) {
          const record = reference.presets[preset]?.chunks.find((c) => c.geometry === chunk.file);
          if (!record) throw new Error(`Missing building colours: ${chunk.file}`);
          const response = await fetch(`/map-overlays/${record.colors}`, { signal });
          if (!response.ok) throw new Error(`Building colours: HTTP ${response.status}`);
          const colors = await response.arrayBuffer();
          if (signal.aborted) {
            g.dispose();
            return;
          }
          if (colors.byteLength !== chunk.vertices * 3) throw new Error(`Invalid building colour length: ${chunk.file}`);
          g.setAttribute('color', new THREE.BufferAttribute(repaintHistoricDamage(new Uint8Array(colors)), 3, true));
        }
        const mesh = new THREE.Mesh(g, buildingMaterial);
        cityMeshes.set(chunk.file, mesh);
        layerGroups.buildings.add(mesh);
        mesh.castShadow = mesh.receiveShadow = true;
        requestDraw();
        setStatus({ key: 'scene.status.chunks', params: { loaded: i + 1, total: model.chunks.length } });
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      layerGroups.roads.add(new THREE.LineSegments(await geometry('roads.bin'), roadMaterial));
      const green = await geometry('green.bin');
      green.computeVertexNormals();
      layerGroups.green.add(new THREE.Mesh(green, greenMaterial));
      const points = (await (await fetchFile('landmarks.json')).json()) as Landmark[];
      if (signal.aborted) return;
      const markerGeometry = new THREE.BufferGeometry().setAttribute(
        'position',
        new THREE.Float32BufferAttribute(
          points.flatMap((p) => p.position),
          3,
        ),
      );
      layerGroups.landmarks.add(new THREE.Points(markerGeometry, landmarkMaterial));
      setLandmarks(points);
      setStatus(null);
      requestDraw();
      if (reference) {
        setStatus({ key: 'scene.status.names' });
        try {
          const { mountReferenceTools } = await import('@/lib/map/reference-tools');
          referenceTools = await mountReferenceTools({
            root: target!.parentElement!,
            scene,
            camera,
            canvas: renderer.domElement,
            origin: model.origin,
            registration: reference,
            geographicBounds: model.geographic_bounds,
            signal,
            buildingCount: model.processed_buildings,
            requestDraw,
            focus: (position, distance) => reset(position, distance),
            setCutaway: (enabled) => {
              cutaway.current = enabled;
              for (const key of Object.keys(layerGroups) as Layer[]) layerGroups[key].visible = visibleRef.current[key] && !(enabled && key !== 'roads');
              updateClearance.current();
              requestDraw();
            },
            setHeight: (factor) => {
              layerGroups.buildings.scale.y = factor;
              requestDraw();
            },
            setShadows: (enabled) => {
              shadowsEnabled.current = enabled;
              renderer.shadowMap.enabled = enabled;
              sun.castShadow = enabled;
              renderer.shadowMap.needsUpdate = true;
              requestDraw();
            },
            solidObjects: () => [layerGroups.buildings, layerGroups.ground, layerGroups.citadel, layerGroups.mosque].filter((g) => g.visible),
            buildingsVisible: () => visibleRef.current.buildings,
            setBuildingsVisible: (value) => setVisible((old) => ({ ...old, buildings: value })),
            // Network X-ray: the buildings fade so the networks under and among them show.
            setBuildingsFaded: (faded) => {
              buildingMaterial.transparent = faded;
              buildingMaterial.opacity = faded ? 0.18 : 1;
              buildingMaterial.depthWrite = !faded;
              buildingMaterial.needsUpdate = true;
              requestDraw();
            },
            roadsVisible: () => visibleRef.current.roads,
            onEditShape: (shape) => void editor.current?.start(shape),
            groundVisible: () => visibleRef.current.ground,
            greenVisible: () => visibleRef.current.green,
            ...(embedded
              ? { pickTolerance: 8, onSelect: (building: { id: string | null; externalId: string | null }) => embedRef.current?.onSelect(building) ?? false }
              : {}),
          });
          if (signal.aborted) {
            referenceTools.dispose();
            return;
          }
          draw?.refreshSnap();
          referenceRef.current = referenceTools;
          setRoadMarks({ deadEnds: referenceTools.deadEndsVisible(), closures: referenceTools.closuresVisible() });
          if (editor.current) {
            // Buildings changed by approved edits are redrawn from the record, then the editor's pending outlines.
            editor.current.patchEdited();
            void editor.current.loadPending();
            const query = new URLSearchParams(window.location.search);
            const entity = query.get('edit');
            const request =
              editRequest.current ??
              (entity === 'building' || entity === 'road'
                ? { entity: entity as 'building' | 'road', assetId: query.get('id'), externalId: query.get('focus') }
                : null);
            editRequest.current = null;
            if (request) void editor.current.start(request);
          }
          if (embedded) {
            const tools = referenceTools;
            focusBuilding = (target) => {
              if (!tools.focusBuilding(target.id, target.externalId ?? '')) embedRef.current?.onError('building-not-on-map');
            };
            // Open on the engineer's own areas, unless the app asked for one building.
            if (pendingFocus) focusBuilding(pendingFocus);
            else {
              const area = tools.extent(embedRef.current?.area ?? undefined);
              if (area) reset(area.center, Math.max(220, area.span * 1.25));
            }
            pendingFocus = undefined;
          }
        } catch (reason) {
          if (signal.aborted) return;
          setDataError({ key: 'scene.error.names', params: { detail: reason instanceof Error ? reason.message : String(reason) } });
        }
        setStatus(null);
        requestDraw();
      }
      embedRef.current?.onLoaded();
      // Separate architectural asset; city remains usable if this optional load fails.
      try {
        const { loadCitadel, disposeCitadel } = await import('@/lib/map/citadel');
        const asset = await loadCitadel(model.origin, signal, citadelVariantRef.current);
        if (signal.aborted) {
          disposeCitadel(asset.root);
          return;
        }
        layerGroups.citadel.add(asset.root);
        setCitadel(asset.metadata);
        let displayed = asset,
          comparing = false;
        setCitadelVariant(asset.variant);
        citadelVariantRef.current = asset.variant;
        disposeAsset = () => {
          disposeCitadel(displayed.root);
          displayed.root.removeFromParent();
        };
        switchCitadel.current = async (variant) => {
          if (comparing || variant === displayed.variant || signal.aborted) return;
          comparing = true;
          setCitadelBusy(true);
          setCitadelError('');
          try {
            const next = await loadCitadel(model.origin, signal, variant);
            if (signal.aborted) {
              disposeCitadel(next.root);
              return;
            }
            layerGroups.citadel.add(next.root);
            disposeCitadel(displayed.root);
            displayed.root.removeFromParent();
            displayed = next;
            setCitadel(next.metadata);
            setCitadelVariant(next.variant);
            citadelVariantRef.current = next.variant;
            requestDraw();
          } catch (reason) {
            if (!signal.aborted) setCitadelError(reason instanceof Error ? reason.message : String(reason));
          } finally {
            comparing = false;
            if (!signal.aborted) setCitadelBusy(false);
          }
        };
        const { readCafePlacement } = await import('@/lib/map/cafe-placement');
        const cafePlacement = await readCafePlacement(signal);
        if (signal.aborted) return;
        for (const span of cafePlacement.presets[preset] || []) {
          const mesh = cityMeshes.get(span.file);
          if (!mesh) throw new Error(`Cafe chunk missing: ${span.file}`);
          const positions = mesh.geometry.getAttribute('position');
          if (span.start < 0 || span.count <= 0 || span.start + span.count > positions.count) throw new Error('Cafe geometry span is invalid');
          const bytes = new Uint8Array(positions.array.buffer, positions.array.byteOffset + span.start * 12, span.count * 12);
          if ((await sha256Hex(bytes)) !== span.sha256) throw new Error('Cafe source geometry changed; regenerate its placement');
          if (signal.aborted) return;
          const [dx, dy, dz] = cafePlacement.delta_scene;
          for (let i = span.start; i < span.start + span.count; i++)
            positions.setXYZ(i, positions.getX(i) + dx, positions.getY(i) + dy, positions.getZ(i) + dz);
          positions.needsUpdate = true;
          mesh.geometry.computeBoundingBox();
          mesh.geometry.computeBoundingSphere();
        }
        if (asset.metadata.source_kind === 'local_scan') {
          const { createScanSurfaceMask } = await import('@/lib/map/citadel-scan');
          const mask = await createScanSurfaceMask(asset.metadata as import('@/lib/map/citadel-scan').ScanManifest, model.origin, signal);
          if (signal.aborted) {
            mask.dispose();
            return;
          }
          disposeSurfaceMask = mask.dispose;
          for (const material of [
            groundMaterial,
            ...gridMats,
            buildingMaterial,
            duplicateMaterial,
            mosqueOriginalMaterial,
            clearanceDepth,
            roadMaterial,
            greenMaterial,
            ...(referenceTools?.surfaceMaterials() || []),
          ])
            mask.attach(material);
          updateClearance.current = () => {
            clearanceEnabled.value = 0;
            mask.setEnabled(visibleRef.current.citadel && !cutaway.current);
            requestDraw();
          };
        } else
          updateClearance.current = () => {
            const [min, max] = asset.metadata.bounds_local;
            clearanceRegion.value.set(
              asset.root.position.x + (min[0] + max[0]) / 2,
              asset.root.position.z + (min[2] + max[2]) / 2,
              (max[0] - min[0]) / 2 + clearanceRef.current,
              (max[2] - min[2]) / 2 + clearanceRef.current,
            );
            clearanceEnabled.value = visibleRef.current.citadel && clearanceRef.current > 0 ? 1 : 0;
            requestDraw();
          };
        updateClearance.current();
        for (const mesh of cityMeshes.values()) mesh.customDepthMaterial = clearanceDepth;
        const raised = new Map(asset.metadata.landmark_positions.map((p) => [p.source_id, p.position]));
        const originalLabelGround = new Map(referenceTools?.entities.map((entity) => [entity, entity.ground]));
        updateCitadelLandmarks.current = (enabled) => {
          if (localScan && referenceTools) {
            for (const entity of referenceTools.entities) {
              const p = raised.get(entity.tags.full_id);
              if (p) entity.ground = enabled ? p[1] - entity.height - 4 : originalLabelGround.get(entity)!;
            }
            referenceTools.update();
          }
          const adjusted = points.map((point) => {
            const position = enabled ? raised.get(point.properties.full_id) : undefined;
            if (!position) return point;
            return { ...point, position: [position[0] + asset.root.position.x, position[1], position[2] + asset.root.position.z] as [number, number, number] };
          });
          setLandmarks(adjusted);
          markerGeometry.setAttribute(
            'position',
            new THREE.Float32BufferAttribute(
              adjusted.flatMap((p) => p.position),
              3,
            ),
          );
          markerGeometry.computeBoundingSphere();
          requestDraw();
        };
        updateCitadelLandmarks.current(visibleRef.current.citadel);
        for (const span of asset.metadata.voxel_replacements?.[preset] || []) {
          const mesh = cityMeshes.get(span.file);
          if (!mesh) continue;
          const geometry = mesh.geometry;
          const total = geometry.getAttribute('position').count;
          if (span.start < 0 || span.count < 0 || span.start + span.count > total) continue;
          geometry.clearGroups();
          if (span.start) geometry.addGroup(0, span.start, 0);
          geometry.addGroup(span.start, span.count, 1);
          if (span.start + span.count < total) geometry.addGroup(span.start + span.count, total - span.start - span.count, 0);
          mesh.material = [buildingMaterial, duplicateMaterial];
        }
        const center = asset.root.position
          .clone()
          .add(new THREE.Vector3(...(asset.metadata.source_kind === 'local_scan' ? asset.metadata.focus_local || [0, 30, 0] : [0, 30, 0])));
        sun.castShadow = shadowsEnabled.current;
        sun.shadow.mapSize.set(2048, 2048);
        sun.shadow.camera.left = -310;
        sun.shadow.camera.right = 310;
        sun.shadow.camera.top = 310;
        sun.shadow.camera.bottom = -310;
        sun.shadow.camera.near = 1;
        sun.shadow.camera.far = 1800;
        sun.shadow.bias = -0.00025;
        sun.shadow.normalBias = 0.3;
        sun.position.copy(center).add(new THREE.Vector3(-350, 600, 200));
        sun.target.position.copy(center);
        scene.add(sun.target);
        requestDraw();
        citadelFocus.current = (angle = 0, detail = false) => {
          setCitadelSelected(true);
          setVisible((v) => ({ ...v, citadel: true }));
          const destination = detail
            ? localScan
              ? asset.root.position.clone().add(new THREE.Vector3(...(asset.metadata.detail_focus_local || [-83, 30, 95])))
              : center.clone().add(new THREE.Vector3(-65, 5, 75))
            : center;
          if (detail && localScan && displayed.variant !== 'scan-full') void switchCitadel.current('scan-full');
          const distance = (detail ? 190 : 430) / Math.max(0.4, Math.min(1, camera.aspect));
          flight.to(
            new THREE.Vector3(destination.x + Math.sin(angle) * distance, destination.y + distance * 0.55, destination.z + Math.cos(angle) * distance),
            destination,
            1250,
          );
        };
      } catch (reason) {
        if (!signal.aborted) setCitadelError(reason instanceof Error ? reason.message : String(reason));
      }
      if (signal.aborted) return;
      try {
        const { loadGrandMosque } = await import('@/lib/map/grand-mosque');
        const asset = await loadGrandMosque(model.origin, signal);
        disposeMosque = () => {
          asset.dispose();
          asset.root.removeFromParent();
        };
        if (signal.aborted) {
          disposeMosque();
          return;
        }
        const spans = asset.metadata.voxel_replacements[preset];
        if (spans?.length !== 1) throw new Error('Missing mosque replacement geometry');
        // Validate before changing any visibility, retaining the original city on failure.
        for (const span of spans) {
          const mesh = cityMeshes.get(span.file);
          if (!mesh) throw new Error(`Mosque chunk missing: ${span.file}`);
          const positions = mesh.geometry.getAttribute('position');
          if (span.start < 0 || span.count <= 0 || span.start + span.count > positions.count) throw new Error('Invalid mosque geometry span');
          const bytes = new Uint8Array(positions.array.buffer, positions.array.byteOffset + span.start * 12, span.count * 12);
          if ((await sha256Hex(bytes)) !== span.sha256) throw new Error('Mosque source geometry changed; regenerate its asset');
        }
        if (signal.aborted) {
          disposeMosque();
          return;
        }
        for (const span of spans) {
          const mesh = cityMeshes.get(span.file)!;
          const total = mesh.geometry.getAttribute('position').count;
          mesh.geometry.clearGroups();
          if (span.start) mesh.geometry.addGroup(0, span.start, 0);
          mesh.geometry.addGroup(span.start, span.count, 1);
          if (span.start + span.count < total) mesh.geometry.addGroup(span.start + span.count, total - span.start - span.count, 0);
          mesh.material = [buildingMaterial, mosqueOriginalMaterial];
        }
        mosqueOriginalMaterial.visible = !visibleRef.current.mosque;
        layerGroups.mosque.add(asset.root);
        setMosque(asset.metadata);
        mosqueFocus.current = () => {
          setVisible((v) => ({ ...v, mosque: true }));
          reset([asset.root.position.x, 8, asset.root.position.z], 105);
        };
        requestDraw();
      } catch (reason) {
        disposeMosque();
        disposeMosque = () => {};
        if (!signal.aborted) setMosqueError(reason instanceof Error ? reason.message : String(reason));
      }
    }
    void mount().catch((reason: unknown) => {
      if (signal.aborted) return;
      cleanup();
      setStatus(null);
      setError(reason instanceof Error ? reason.message : String(reason));
      embedRef.current?.onError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => {
      controller.abort();
      cleanup();
      embedRef.current?.register(null);
    };
  }, [preset, localScan, embedded]);

  const layerLabel: Record<Layer, MessageKey> = {
    buildings: 'scene.layer.buildings',
    roads: 'scene.layer.roads',
    green: 'scene.layer.green',
    landmarks: 'scene.layer.landmarks',
    ground: 'scene.layer.ground',
    citadel: 'scene.layer.citadel',
    mosque: 'scene.layer.mosque',
  };
  const qualityLabel: Record<'overview' | 'detail' | 'full', MessageKey> = {
    overview: 'scene.quality.fast',
    detail: 'scene.quality.detail',
    full: 'scene.quality.full',
  };
  const citadelSourceLabel: MessageKey =
    citadel?.source_kind === 'local_scan'
      ? 'scene.citadel.source.localScan'
      : citadel?.source_kind === 'user_import'
        ? 'scene.citadel.source.userImport'
        : 'scene.citadel.source.reconstruction';
  return (
    <main
      className={`${styles.root} map-root-shell`}
      dir={dir}
      lang={language}
      data-camera-flight={moving ? 'moving' : 'idle'}
      data-embed={embedded ? '' : undefined}
    >
      <h1 className={styles.srOnly}>{t('scene.srTitle')}</h1>
      <div ref={host} className={styles.canvas} aria-label={t('scene.canvasLabel')} />
      <details className={styles.panel} data-voxel-model-panel>
        <summary>{t('scene.panel.summary')}</summary>
        <section>
          <h2 className={styles.panelTitle}>
            {t('scene.panel.title')} <span>{t('scene.panel.titleSub')}</span>
          </h2>
          <p>{t('scene.panel.intro')}</p>
          <div className={styles.select}>
            <span>{t('scene.resolution.label')}</span>
            <Select
              aria-label={t('scene.resolution.label')}
              value={preset}
              onChange={(event) => setPreset(event.target.value)}
              options={[
                { value: '1', label: t('scene.resolution.fine') },
                { value: '2', label: t('scene.resolution.standard') },
                { value: '5', label: t('scene.resolution.light') },
              ]}
            />
          </div>
          {manifest && (
            <dl className={styles.stats}>
              <div>
                <dt>{t('scene.stats.buildings')}</dt>
                <dd data-stat="buildings" data-value={manifest.processed_buildings}>
                  {n(manifest.processed_buildings)}
                </dd>
              </div>
              <div>
                <dt>{t('scene.stats.voxels')}</dt>
                <dd data-stat="voxels" data-value={manifest.voxels}>
                  {n(manifest.voxels)}
                </dd>
              </div>
              <div>
                <dt>{t('scene.stats.voxelEdge')}</dt>
                <dd>{t('common.unit.metres', { value: manifest.voxel_size })}</dd>
              </div>
            </dl>
          )}
          <fieldset>
            <legend>{t('scene.layers')}</legend>
            {(Object.keys(visible) as Layer[])
              // Data editors work with the buildings and roads only.
              .filter((key) => !dataEditor || key === 'buildings' || key === 'roads')
              .map((key) => (
                <Fragment key={key}>
                  <label className={styles.layer}>
                    <input type="checkbox" data-layer={key} checked={visible[key]} onChange={(e) => setVisible({ ...visible, [key]: e.target.checked })} />
                    <i style={{ background: `var(--voxel-${key})` }} />
                    {t(layerLabel[key])}
                  </label>
                  {/* Road markings, under the roads layer (shown only while it is on). */}
                  {key === 'roads' && roadMarks && (
                    <label className={`${styles.layer} ${styles.subLayer}`}>
                      <input
                        type="checkbox"
                        data-road-mark="deadEnds"
                        checked={roadMarks.deadEnds}
                        disabled={!visible.roads}
                        onChange={(e) => {
                          referenceRef.current?.setDeadEndsVisible(e.target.checked);
                          setRoadMarks((old) => (old ? { ...old, deadEnds: e.target.checked } : old));
                        }}
                      />
                      <i className={styles.deadEndSwatch} aria-hidden="true" />
                      {t('map.deadEnd.toggle')}
                    </label>
                  )}
                  {key === 'roads' && roadMarks && (
                    <label className={`${styles.layer} ${styles.subLayer}`}>
                      <input
                        type="checkbox"
                        data-road-mark="closures"
                        checked={roadMarks.closures}
                        disabled={!visible.roads}
                        onChange={(e) => {
                          referenceRef.current?.setClosuresVisible(e.target.checked);
                          setRoadMarks((old) => (old ? { ...old, closures: e.target.checked } : old));
                        }}
                      />
                      <i className={styles.closureSwatch} aria-hidden="true" />
                      {t('map.closure.toggle')}
                    </label>
                  )}
                </Fragment>
              ))}
          </fieldset>
          {landmarks.length > 0 && (
            <div className={styles.select}>
              <span>{t('scene.landmark.find')}</span>
              <Select
                aria-label={t('scene.landmark.find')}
                value={landmark}
                placeholder={t('scene.landmark.choose')}
                onChange={(event) => {
                  setLandmark(event.target.value);
                  if (event.target.value) focus.current(landmarks[Number(event.target.value)].position);
                }}
                options={landmarks.map((p, i) => ({ value: String(i), label: featureName(p.properties, language) }))}
              />
            </div>
          )}
          <button data-action="reset" onClick={() => focus.current()}>
            {t('scene.resetView')}
          </button>
          {canExport && (
            <button data-action="export" onClick={() => setExportSheet({ view: viewBounds.current(), api: exportApi() })}>
              <ViewerIcon name="download" />
              {t('exports.mapButton')}
            </button>
          )}
          <section
            className={styles.citadel}
            data-citadel-model
            data-source-kind={citadel?.source_kind}
            data-citadel-variant={citadelVariant}
            aria-busy={citadelBusy}
            aria-label={t('scene.citadel.model')}
          >
            {!localScan && (
              <>
                <label>
                  {t('scene.citadel.clearance', { value: clearance })}
                  <input
                    aria-label={t('scene.citadel.clearanceLabel')}
                    type="range"
                    min="0"
                    max="150"
                    step="10"
                    value={clearance}
                    onChange={(event) => setClearance(Number(event.target.value))}
                  />
                </label>
                <p>{t('scene.citadel.clearanceNote')}</p>
              </>
            )}
            <button data-action="citadel" disabled={!citadel} onClick={() => citadelFocus.current()}>
              {t('scene.citadel.focus')}
            </button>
            {citadel && (
              <button data-action="citadel-east" onClick={() => citadelFocus.current(Math.PI / 2)}>
                {t('scene.citadel.east')}
              </button>
            )}
            {citadel && (
              <button data-action="citadel-detail" onClick={() => citadelFocus.current(0, true)}>
                {t('scene.citadel.details')}
              </button>
            )}
            {citadel && localScan && (
              <div className={styles.citadelVariants} role="group" aria-label={t('scene.citadel.scanDetail')}>
                {(['overview', 'detail', 'full'] as const).map((quality) => (
                  <button
                    key={quality}
                    data-scan-quality={quality}
                    type="button"
                    aria-pressed={citadelVariant === 'scan-' + quality}
                    disabled={citadelBusy}
                    onClick={() => void switchCitadel.current(('scan-' + quality) as CitadelVariant)}
                  >
                    {t(qualityLabel[quality])}
                  </button>
                ))}
              </div>
            )}
            {citadel && localScan && <p className={styles.note}>{t('scene.citadel.scanNote')}</p>}
            {citadel && !localScan && (
              <div className={styles.citadelVariants} role="group" aria-label={t('scene.citadel.compare')}>
                <button
                  data-citadel-variant="enhanced"
                  type="button"
                  aria-pressed={citadelVariant === 'enhanced'}
                  disabled={citadelBusy}
                  onClick={() => void switchCitadel.current('enhanced')}
                >
                  {t('scene.citadel.enhanced')}
                </button>
                <button
                  data-citadel-variant="original"
                  type="button"
                  aria-pressed={citadelVariant === 'original'}
                  disabled={citadelBusy}
                  onClick={() => void switchCitadel.current('original')}
                >
                  {t('scene.citadel.original')}
                </button>
              </div>
            )}
            {citadelBusy && <p role="status">{t('scene.citadel.switching')}</p>}
            {!citadel && !citadelError && <p aria-live="polite">{t('scene.citadel.loading')}</p>}
            {citadelError && (
              <p role="alert" data-error-detail={citadelError}>
                {localizeError(citadelError, language)}
              </p>
            )}
            {citadel && (
              <p>
                {t('scene.citadel.summary', {
                  source: t(citadelSourceLabel),
                  size: Number((citadel.glb_bytes / 1e6).toFixed(2)),
                  triangles: citadel.triangles,
                })}{' '}
                {citadel.source_kind !== 'local_scan' &&
                  t(citadel.source_kind === 'user_import' ? 'scene.citadel.note.userImport' : 'scene.citadel.note.reconstruction')}{' '}
                <a
                  href={
                    citadel.source_kind === 'local_scan' ? '/citadel-scan/SOURCES.md' : citadel.presentation ? '/citadel/ENHANCEMENT.md' : '/citadel/SOURCES.md'
                  }
                >
                  {t('scene.citadel.sources')}
                </a>
              </p>
            )}
            {citadel?.source_kind === 'local_scan' && (
              <p className={styles.note}>{t('scene.citadel.captureNote', { rms: Number((citadel.registration?.boundary_rms_metres || 0).toFixed(2)) })}</p>
            )}
            {citadel?.presentation && <p className={styles.note}>{t('scene.citadel.presentationNote')}</p>}
            {citadelSelected && citadel && (
              <p data-testid="citadel-selection">
                {t('scene.citadel.selection', { lat: isolate(n(citadel.anchor_lonlat[1], 6)), lon: isolate(n(citadel.anchor_lonlat[0], 6)) })}
              </p>
            )}
          </section>
          <section className={styles.citadel} data-mosque-model aria-label={t('scene.mosque.model')}>
            <button data-action="mosque" disabled={!mosque} onClick={() => mosqueFocus.current()}>
              {t('scene.mosque.go')}
            </button>
            {mosque && <p>{t('scene.mosque.note', { triangles: mosque.triangles })}</p>}
            {mosqueError && (
              <p role="alert" data-error-detail={mosqueError}>
                {t('scene.mosque.error', { detail: localizeError(mosqueError, language) })}
              </p>
            )}
          </section>
          <p className={styles.note}>{t('scene.orbitNote')}</p>
          {manifest && (
            <p className={styles.note}>
              {t(localScan ? 'scene.heights.localScan' : 'scene.heights.estimated', {
                measured: manifest.height_counts.measured || 0,
                levels: manifest.height_counts.levels || 0,
                fallback: manifest.height_counts.fallback || 0,
                subvoxel: manifest.subvoxel_buildings.length,
              })}
            </p>
          )}
        </section>
      </details>
      <div className={styles.sceneMeta}>
        <strong>{t('scene.meta.place')}</strong>
        <span>{manifest ? t('scene.meta.buildings', { count: manifest.processed_buildings }) : '…'}</span>
        <b>{t('common.unit.metres', { value: Number(preset) })}</b>
      </div>
      <nav className={styles.cameraTools} aria-label={t('map.camera.group')}>
        <button
          aria-label={t('map.camera.zoomIn')}
          data-tooltip={t('map.camera.zoomInShortcut')}
          aria-keyshortcuts="+"
          onClick={() => navigation.current.zoom(0.72)}
        >
          <ViewerIcon name="plus" />
        </button>
        <button
          aria-label={t('map.camera.zoomOut')}
          data-tooltip={t('map.camera.zoomOutShortcut')}
          aria-keyshortcuts="-"
          onClick={() => navigation.current.zoom(1.38)}
        >
          <ViewerIcon name="minus" />
        </button>
        <span className={styles.toolDivider} />
        <button aria-label={t('map.camera.north')} data-tooltip={t('map.camera.north')} onClick={() => navigation.current.north()}>
          <span ref={compass}>
            <ViewerIcon name="compass" />
          </span>
          <small aria-hidden="true">{t('map.camera.northShort')}</small>
        </button>
        <button aria-label={t('map.camera.top')} data-tooltip={t('map.camera.top')} onClick={() => navigation.current.top()}>
          <ViewerIcon name="top" />
        </button>
        <button aria-label={t('map.camera.city')} data-tooltip={t('map.camera.city')} onClick={() => focus.current()}>
          <ViewerIcon name="city" />
        </button>
      </nav>
      {moving && (
        <div className={styles.travel} role="status">
          <i /> {t('map.camera.travelling')}
        </div>
      )}
      {editSession && drawState?.active && (
        <div className={styles.drawBar} role="toolbar" aria-label={t('map.edit.toolbar')} data-edit-bar data-edit>
          <p role="status" aria-live="polite">
            <strong>{t(editSession.entity === 'building' ? 'map.edit.instructionShape' : 'map.edit.instructionLine')}</strong>
            <span>
              {editSession.entity === 'building'
                ? t('map.edit.areaTotal', { area: isolate(t('map.edit.area', { value: n(drawState.area, drawState.area < 100 ? 1 : 0) })) })
                : t('map.draw.total', { length: isolate(t('common.unit.metres', { value: n(drawState.length, drawState.length < 100 ? 1 : 0) })) })}
            </span>
          </p>
          <div className={styles.drawActions}>
            <button type="button" disabled={!drawState.canUndo || editSession.busy} title={t('map.draw.undoHint')} onClick={() => editor.current?.undo()}>
              <ViewerIcon name="restore" />
              {t('map.draw.undo')}
            </button>
            <button
              type="button"
              aria-keyshortcuts="Escape"
              title={t('map.edit.cancelHint')}
              onClick={() => editor.current?.cancel()}
              disabled={editSession.busy}
            >
              {t('common.cancel')}
            </button>
            {!editSession.direct && (
              <button type="button" disabled={editSession.busy || !drawState.valid} onClick={() => void editor.current?.save(false)}>
                {t('map.edit.saveDraft')}
              </button>
            )}
            <button type="button" data-primary disabled={editSession.busy || !drawState.valid} onClick={() => void editor.current?.save(true)}>
              {editSession.busy ? t('common.saving') : t(editSession.direct ? 'map.edit.saveLine' : 'map.edit.submit')}
            </button>
          </div>
          {!drawState.valid ? (
            <small data-error="">{t('map.edit.crosses')}</small>
          ) : editSession.error ? (
            <small data-error="">{editSession.error.startsWith('map.edit.') ? t(editSession.error as MessageKey) : editSession.error}</small>
          ) : (
            <small>{t(editSession.direct ? 'map.edit.directNote' : 'map.edit.reviewNote')}</small>
          )}
        </div>
      )}
      {editNotice && !editSession && (
        <div role="status" className={styles.status} data-edit-notice>
          {t(editNotice)}
        </div>
      )}
      {!editSession && drawState?.active && !(status && !error) && (
        <div className={styles.drawBar} role="toolbar" aria-label={t('map.draw.toolbar')} data-road-draw-bar>
          <p role="status" aria-live="polite">
            <strong>
              {t(
                drawState.count === 0
                  ? 'map.draw.stepStart'
                  : drawState.count === 1
                    ? 'map.draw.stepEnd'
                    : drawState.finished
                      ? 'map.draw.stepAdjust'
                      : 'map.draw.stepMore',
              )}
            </strong>
            {drawState.count > 1 && (
              <span>{t('map.draw.total', { length: isolate(t('common.unit.metres', { value: n(drawState.length, drawState.length < 100 ? 1 : 0) })) })}</span>
            )}
          </p>
          <div className={styles.drawActions}>
            <button
              type="button"
              disabled={!drawState.count}
              aria-keyshortcuts="Backspace"
              title={t('map.draw.undoHint')}
              onClick={() => drawApi.current?.undo()}
            >
              <ViewerIcon name="restore" />
              {t('map.draw.undo')}
            </button>
            <button
              type="button"
              aria-keyshortcuts="Escape"
              title={t('map.draw.cancelHint')}
              onClick={() => window.parent.postMessage({ type: 'ALEPPO_MAP_DRAW_COMMAND', command: 'cancel' }, window.location.origin)}
            >
              {t('common.cancel')}
            </button>
            {drawState.count > 1 && !drawState.finished && (
              <button type="button" aria-keyshortcuts="Enter" title={t('map.draw.finishHint')} onClick={() => drawApi.current?.finish()}>
                {t('map.draw.finish')}
              </button>
            )}
            <button
              type="button"
              data-primary
              disabled={drawState.count < 2}
              onClick={() => {
                drawApi.current?.finish();
                window.parent.postMessage({ type: 'ALEPPO_MAP_DRAW_COMMAND', command: 'save' }, window.location.origin);
              }}
            >
              {t('map.draw.save')}
            </button>
          </div>
        </div>
      )}
      {status && !error && (
        <div role="status" className={styles.status}>
          {t(status.key, status.params)}
        </div>
      )}
      {error && (
        <div role="alert" data-error-detail={error} className={styles.error}>
          {localizeError(error, language)}
        </div>
      )}
      {dataError && (
        <div role="alert" data-error-detail={String(dataError.params?.detail ?? '')} className={styles.error}>
          {t(dataError.key, dataError.params)}
        </div>
      )}
      <footer className={styles.credit}>{t('scene.credit')}</footer>
      {exportSheet && (
        <ExportDialog
          open
          kind="model"
          switchable
          onClose={() => setExportSheet(null)}
          request={exportSheet.api.request}
          download={exportSheet.api.download}
          can={exportSheet.api.can}
          view={exportSheet.view}
          resolution={Number(preset) as 1 | 2 | 5}
        />
      )}
    </main>
  );
}
