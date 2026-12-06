/**
 * Drawing a line (a road or a network segment) on the 3D map for the console's create form, which frames this map.
 * Everything drawn here is a DOM/SVG layer over the canvas, projected each frame, so buildings never hide it and it
 * takes the console's tokens, language and theme: vertex markers (start, end, numbered bends), a dashed preview from
 * the last point to the cursor with its live length, the placed line (as wide as the planned road when the form has
 * a width), and a ring on the road end or intersection the cursor snaps to.
 * The form owns the coordinates: points placed, dragged or removed here go to it (onPoints), and typed coordinates
 * come back through setPoints without an echo.
 */
import * as THREE from 'three';
import {attr,el,label,localizeTree,text} from '@/i18n/dom';
import {formatNumber,isolate} from '@/i18n/format';
import {t} from '@/i18n/translate';
import {subscribeLanguage} from '@/i18n/state';
import type {Feature} from './types';
import {linesOf} from './types';

export type LonLat=[number,number];
export type DrawState={active:boolean;count:number;finished:boolean;length:number};
type Scene2={x:number;z:number};
type Node={lonLat:LonLat;x:number;z:number;junction:boolean};
type Options={
  root:HTMLElement;canvas:HTMLCanvasElement;camera:THREE.PerspectiveCamera;controls:{enabled:boolean};
  toScene:(point:LonLat)=>Scene2;toLonLat:(point:Scene2)=>LonLat;
  /** The ground point under a screen position, or null outside the model. */
  ground:(clientX:number,clientY:number)=>Scene2|null;
  /** Existing roads for snapping (read when drawing starts and when refreshSnap is called). */
  roads:()=>Feature[];
  onPoints:(points:LonLat[])=>void;onState:(state:DrawState)=>void;requestDraw:()=>void;
};

const SVG='http://www.w3.org/2000/svg',SNAP_PIXELS=14,CELL=25,NUDGE=1;
const lengthOf=(points:Scene2[])=>points.reduce((sum,p,i)=>i?sum+Math.hypot(p.x-points[i-1].x,p.z-points[i-1].z):0,0);
const metres=(value:number)=>isolate(t('common.unit.metres',{value:formatNumber(value,{maximumFractionDigits:value<100?1:0})}));

export function mountRoadDraw(options:Options){
  const {root,canvas,camera,controls}=options;
  const layer=el('div',undefined,undefined,'road-draw');layer.hidden=true;root.append(layer);
  const svg=document.createElementNS(SVG,'svg');svg.setAttribute('class','road-draw-lines');svg.setAttribute('aria-hidden','true');
  const ribbon=document.createElementNS(SVG,'g');ribbon.setAttribute('class','road-draw-ribbon');
  const halo=document.createElementNS(SVG,'polyline');halo.setAttribute('class','road-draw-halo');
  const placed=document.createElementNS(SVG,'polyline');placed.setAttribute('class','road-draw-placed');
  const previewHalo=document.createElementNS(SVG,'line');previewHalo.setAttribute('class','road-draw-halo');
  const preview=document.createElementNS(SVG,'line');preview.setAttribute('class','road-draw-preview');
  svg.append(ribbon,halo,placed,previewHalo,preview);
  const lengthLabel=el('span',undefined,undefined,'road-draw-length');lengthLabel.setAttribute('aria-hidden','true');
  const snapRing=el('span',undefined,undefined,'road-draw-snap');const snapText=el('span');snapRing.append(snapText);
  const markers=el('div',undefined,undefined,'road-draw-markers');
  layer.append(svg,snapRing,lengthLabel,markers);
  // The wheel over a marker still zooms the map.
  const wheel=(event:WheelEvent)=>{
    event.preventDefault();
    canvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,view:window,clientX:event.clientX,clientY:event.clientY,screenX:event.screenX,screenY:event.screenY,
      deltaX:event.deltaX,deltaY:event.deltaY,deltaZ:event.deltaZ,deltaMode:event.deltaMode,ctrlKey:event.ctrlKey,shiftKey:event.shiftKey,altKey:event.altKey,metaKey:event.metaKey}));
  };
  markers.addEventListener('wheel',wheel,{passive:false});

  let active=false,finished=false,width=0;
  let points:Scene2[]=[],lonLats:LonLat[]=[];
  let cursor:Scene2|null=null,snap:Node|null=null,hoverSnap:Node|null=null;
  let nodes=new Map<string,Node[]>(),nodesBuilt=false;
  const markerElements:HTMLButtonElement[]=[];
  const state=()=>({active,count:points.length,finished,length:lengthOf(points)});
  const emitState=()=>options.onState(state());
  let pending=0;
  const emitPoints=(now=false)=>{
    if(now){cancelAnimationFrame(pending);pending=0;options.onPoints(lonLats.map(p=>[...p] as LonLat));return;}
    if(!pending)pending=requestAnimationFrame(()=>{pending=0;options.onPoints(lonLats.map(p=>[...p] as LonLat));});
  };

  // Snap targets: way ends, and vertices two or more ways share (how the source marks intersections), in a metre grid.
  function buildNodes(){
    const seen=new Map<string,{lonLat:LonLat;ways:number;end:boolean}>();
    for(const feature of options.roads())for(const line of linesOf(feature.geometry)){
      const keys=new Set<string>();
      line.forEach((position,index)=>{
        const lonLat:LonLat=[Number(position[0]),Number(position[1])];if(!Number.isFinite(lonLat[0])||!Number.isFinite(lonLat[1]))return;
        const key=lonLat[0].toFixed(7)+','+lonLat[1].toFixed(7);if(keys.has(key))return;keys.add(key);
        const entry=seen.get(key)??{lonLat,ways:0,end:false};entry.ways++;if(index===0||index===line.length-1)entry.end=true;seen.set(key,entry);
      });
    }
    nodes=new Map();
    for(const entry of seen.values()){
      if(!entry.end&&entry.ways<2)continue;
      const p=options.toScene(entry.lonLat),key=`${Math.floor(p.x/CELL)},${Math.floor(p.z/CELL)}`;
      const list=nodes.get(key)??[];list.push({lonLat:entry.lonLat,x:p.x,z:p.z,junction:entry.ways>1});nodes.set(key,list);
    }
    nodesBuilt=true;
  }
  /** Metres one screen pixel covers at a ground point (perspective camera). */
  function metresPerPixel(p:Scene2){
    const distance=camera.position.distanceTo(new THREE.Vector3(p.x,0,p.z));
    return 2*distance*Math.tan(THREE.MathUtils.degToRad(camera.fov)/2)/Math.max(1,canvas.clientHeight);
  }
  function nearest(p:Scene2):Node|null{
    if(!nodesBuilt)buildNodes();
    const radius=SNAP_PIXELS*metresPerPixel(p),reach=Math.ceil(radius/CELL);
    const cx=Math.floor(p.x/CELL),cz=Math.floor(p.z/CELL);let best:Node|null=null,bestDistance=radius;
    for(let dx=-reach;dx<=reach;dx++)for(let dz=-reach;dz<=reach;dz++)for(const node of nodes.get(`${cx+dx},${cz+dz}`)??[]){
      const d=Math.hypot(node.x-p.x,node.z-p.z);if(d<bestDistance){best=node;bestDistance=d;}
    }
    return best;
  }
  /** The ground point under the pointer, moved onto a nearby road end or intersection. */
  function locate(clientX:number,clientY:number):{point:Scene2;lonLat:LonLat;node:Node|null}|null{
    const hit=options.ground(clientX,clientY);if(!hit)return null;
    const node=nearest(hit);
    return node?{point:{x:node.x,z:node.z},lonLat:node.lonLat,node}:{point:hit,lonLat:options.toLonLat(hit),node:null};
  }

  const vector=new THREE.Vector3();
  /** Screen position inside the map, or null behind the camera. */
  function screen(p:Scene2){
    vector.set(p.x,0,p.z).project(camera);if(vector.z>1||vector.z<-1)return null;
    return {x:(vector.x+1)/2*canvas.clientWidth,y:(1-vector.y)/2*canvas.clientHeight};
  }
  const place=(element:HTMLElement,p:{x:number;y:number}|null)=>{element.hidden=!p;if(p)element.style.transform=`translate(${p.x}px,${p.y}px)`;};

  function syncMarkers(){
    while(markerElements.length>points.length)markerElements.pop()!.remove();
    while(markerElements.length<points.length){
      const marker=el('button',undefined,undefined,'road-draw-marker');marker.type='button';
      marker.addEventListener('pointerdown',event=>startDrag(event,markerElements.indexOf(marker)));
      marker.addEventListener('keydown',event=>keyMarker(event,markerElements.indexOf(marker)));
      marker.addEventListener('contextmenu',event=>event.preventDefault());
      markers.append(marker);markerElements.push(marker);
    }
    markerElements.forEach((marker,index)=>{
      const role=index===0?'start':index===points.length-1&&points.length>1?'end':'vertex';
      if(marker.dataset.role===role&&marker.dataset.index===String(index))return;
      marker.dataset.role=role;marker.dataset.index=String(index);marker.replaceChildren();
      if(role==='start'){marker.append(el('span','map.draw.startShort'));label(marker,'map.draw.startLabel');}
      else if(role==='end'){marker.append(el('span','map.draw.endShort'));label(marker,'map.draw.endLabel');}
      else{const number=el('span');number.textContent=formatNumber(index+1);marker.append(number);label(marker,'map.draw.vertexLabel',{number:index+1});}
    });
  }

  function update(){
    if(!active){layer.hidden=true;return;}
    layer.hidden=false;
    const width_=canvas.clientWidth,height=canvas.clientHeight;svg.setAttribute('viewBox',`0 0 ${width_} ${height}`);
    const projected=points.map(screen);
    markerElements.forEach((marker,index)=>place(marker,projected[index]));
    const visible=projected.filter((p):p is {x:number;y:number}=>Boolean(p));
    const line=visible.map(p=>`${p.x},${p.y}`).join(' ');
    placed.setAttribute('points',line);halo.setAttribute('points',line);
    // The planned width: one quad per segment on the ground, projected.
    ribbon.replaceChildren();
    if(width>0)for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i],length=Math.hypot(b.x-a.x,b.z-a.z);if(!length)continue;
      const nx=-(b.z-a.z)/length*width/2,nz=(b.x-a.x)/length*width/2;
      const corners=[{x:a.x+nx,z:a.z+nz},{x:b.x+nx,z:b.z+nz},{x:b.x-nx,z:b.z-nz},{x:a.x-nx,z:a.z-nz}].map(screen);
      if(corners.some(c=>!c))continue;
      const polygon=document.createElementNS(SVG,'polygon');polygon.setAttribute('points',corners.map(c=>`${c!.x},${c!.y}`).join(' '));ribbon.append(polygon);
    }
    if(width>0)placed.dataset.wide='';else delete placed.dataset.wide;
    // Preview from the last point to the cursor while points are still being added.
    const last=points[points.length-1],showPreview=Boolean(last&&cursor&&!finished&&!dragging);
    let labelAt:{x:number;y:number}|null=null,labelValue=0;
    if(showPreview){
      const a=screen(last),b=screen(cursor!);
      if(a&&b){for(const item of [preview,previewHalo]){item.setAttribute('x1',String(a.x));item.setAttribute('y1',String(a.y));item.setAttribute('x2',String(b.x));item.setAttribute('y2',String(b.y));}
        labelAt={x:(a.x+b.x)/2,y:(a.y+b.y)/2};labelValue=Math.hypot(cursor!.x-last.x,cursor!.z-last.z);}
    }
    preview.style.display=previewHalo.style.display=labelAt&&showPreview?'':'none';
    if(!labelAt&&points.length>1){
      // The whole line's length at its middle (by distance along it).
      const total=lengthOf(points);let walked=0;
      for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],step=Math.hypot(b.x-a.x,b.z-a.z);if(walked+step>=total/2&&step){const f=(total/2-walked)/step;labelAt=screen({x:a.x+(b.x-a.x)*f,z:a.z+(b.z-a.z)*f});break;}walked+=step;}
      labelValue=total;
    }
    lengthLabel.textContent=labelAt?metres(labelValue):'';place(lengthLabel,labelAt);
    const ring=dragging?snap:hoverSnap;
    place(snapRing,ring&&(dragging||!finished)?screen(ring):null);
    if(ring){text(snapText,ring.junction?'map.draw.snapJunction':'map.draw.snapEnd');}
  }

  // Placing, moving and removing points.
  function setLonLats(next:LonLat[],emit:boolean){
    lonLats=next;points=next.map(options.toScene);syncMarkers();update();emitState();if(emit)emitPoints(true);
  }
  function click(clientX:number,clientY:number){
    if(!active||finished)return;
    const found=locate(clientX,clientY);if(!found)return;
    // The second click of a double-click lands on the point just placed: keep one.
    const last=points[points.length-1];
    if(last&&Math.hypot(found.point.x-last.x,found.point.z-last.z)<Math.max(.3,4*metresPerPixel(last)))return;
    setLonLats([...lonLats,found.lonLat],true);
  }
  function undo(){if(!active||!points.length)return;finished=false;setLonLats(lonLats.slice(0,-1),true);}
  function finish(){if(!active||points.length<2)return;finished=true;cursor=null;hoverSnap=null;update();emitState();}
  function hover(clientX:number,clientY:number){
    if(!active||dragging)return;
    const found=finished?null:locate(clientX,clientY);
    cursor=found?.point??null;hoverSnap=found?.node??null;
    canvas.style.cursor=active&&!finished?'crosshair':'';
    update();
  }
  function leave(){cursor=null;hoverSnap=null;update();}

  let dragging=false,dragIndex=-1;
  function startDrag(event:PointerEvent,index:number){
    if(event.button!==0)return;
    event.preventDefault();event.stopPropagation();
    const marker=markerElements[index];marker.focus({preventScroll:true});marker.setPointerCapture(event.pointerId);
    dragging=true;dragIndex=index;controls.enabled=false;marker.dataset.dragging='';
    const move=(next:PointerEvent)=>{
      const found=locate(next.clientX,next.clientY);if(!found)return;
      snap=found.node;lonLats[dragIndex]=found.lonLat;points[dragIndex]=found.point;update();emitState();emitPoints();
    };
    const end=()=>{
      marker.removeEventListener('pointermove',move);marker.removeEventListener('pointerup',end);marker.removeEventListener('pointercancel',end);
      dragging=false;snap=null;controls.enabled=true;delete marker.dataset.dragging;update();emitPoints(true);
    };
    marker.addEventListener('pointermove',move);marker.addEventListener('pointerup',end);marker.addEventListener('pointercancel',end);
  }
  // Keyboard: arrows move a point one metre (Shift: five, screen directions), Delete or Backspace removes it.
  function keyMarker(event:KeyboardEvent,index:number){
    const steps:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    if(event.key==='Delete'||event.key==='Backspace'){
      event.preventDefault();event.stopPropagation();
      const next=lonLats.filter((_,i)=>i!==index);if(next.length<2)finished=false;setLonLats(next,true);
      markerElements[Math.min(index,markerElements.length-1)]?.focus();return;
    }
    const step=steps[event.key];if(!step)return;
    event.preventDefault();event.stopPropagation();
    // Screen-relative: right and up follow the camera's heading on the ground.
    const forward=new THREE.Vector3();camera.getWorldDirection(forward);forward.y=0;if(forward.lengthSq()<1e-6)forward.set(0,0,-1);forward.normalize();
    const right=new THREE.Vector3(-forward.z,0,forward.x),amount=NUDGE*(event.shiftKey?5:1);
    const p=points[index],next={x:p.x+(right.x*step[0]-forward.x*step[1])*amount,z:p.z+(right.z*step[0]-forward.z*step[1])*amount};
    lonLats[index]=options.toLonLat(next);points[index]=next;update();emitState();emitPoints();
  }

  const stopTranslations=localizeTree(layer),stopLanguage=subscribeLanguage(update);
  attr(layer,'aria-label','map.draw.layer');layer.setAttribute('role','group');

  return {
    update,click,hover,leave,undo,finish,
    get active(){return active;},
    get finished(){return finished;},
    get dragging(){return dragging;},
    /** Start or stop drawing; the points the form already holds come along. */
    setActive(enabled:boolean,next:LonLat[]=[]){
      active=enabled;finished=enabled&&next.length>1;cursor=null;hoverSnap=null;
      if(!enabled){canvas.style.cursor='';controls.enabled=true;}
      setLonLats(enabled?next:[],false);options.requestDraw();
    },
    /** Coordinates typed in the form: move the markers, no echo. */
    setPoints(next:LonLat[]){if(!active||dragging)return;if(next.length<2)finished=false;else if(next.length>lonLats.length)finished=true;setLonLats(next,false);},
    setWidth(metres:number){width=Number.isFinite(metres)&&metres>0?Math.min(metres,80):0;update();},
    /** Roads changed (the overlays finished loading, or a road was saved): rebuild the snap targets. */
    refreshSnap(){nodesBuilt=false;},
    dispose(){cancelAnimationFrame(pending);stopLanguage();stopTranslations();layer.remove();canvas.style.cursor='';controls.enabled=true;},
  };
}
export type RoadDraw=ReturnType<typeof mountRoadDraw>;
