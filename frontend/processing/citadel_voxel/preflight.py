"""Inspect the requested GLB without modifying the city or guessing registration."""
import argparse
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
from pathlib import Path
import struct
import sys
import time

import geopandas as gpd
import numpy as np
import pandas as pd
from pyproj import Transformer
import trimesh


def digest(path):
    result=hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda:stream.read(1024*1024),b''):result.update(block)
    return result.hexdigest()


def read_glb_json(path):
    path=Path(path)
    if not path.is_file() or not path.stat().st_size:
        raise ValueError(f'Missing or empty GLB: {path}')
    with path.open('rb') as stream:
        header=stream.read(12)
        if len(header)!=12:raise ValueError('Truncated GLB header')
        magic,version,total=struct.unpack('<4sII',header)
        if magic!=b'glTF' or version!=2 or total!=path.stat().st_size:
            raise ValueError('Invalid GLB magic, version or declared length')
        chunk=stream.read(8)
        if len(chunk)!=8:raise ValueError('Missing GLB JSON chunk')
        length,kind=struct.unpack('<II',chunk)
        if kind!=0x4E4F534A or length>total-20:raise ValueError('Invalid GLB JSON chunk')
        return json.loads(stream.read(length).decode('utf-8').rstrip('\x00 \r\n\t'))


def topology(mesh):
    if not np.isfinite(mesh.vertices).all():raise ValueError('Mesh has nonfinite vertex coordinates')
    incidence=np.bincount(mesh.edges_unique_inverse)
    return {'vertices':len(mesh.vertices),'triangles':len(mesh.faces),
            'degenerate_triangles':int((~mesh.nondegenerate_faces()).sum()),
            'duplicate_triangles':int(len(mesh.faces)-mesh.unique_faces().sum()),
            'boundary_edges':int((incidence==1).sum()),
            'nonmanifold_edges':int((incidence>2).sum()),
            'watertight':bool(mesh.is_watertight),'winding_consistent':bool(mesh.is_winding_consistent),
            'connected_face_components':len(trimesh.graph.connected_components(mesh.face_adjacency,nodes=np.arange(len(mesh.faces)),engine='scipy'))}


def inspect_model(path):
    raw=read_glb_json(path)
    scene=trimesh.load(path,force='scene',process=False)
    if not scene.geometry:raise ValueError('GLB contains no geometry')
    records=[]
    for name,mesh in scene.geometry.items():
        if not isinstance(mesh,trimesh.Trimesh):raise ValueError(f'Unsupported non-triangle geometry: {name}')
        welded=mesh.copy()
        welded.merge_vertices(merge_tex=True,merge_norm=True)
        # A seam can appear open in a render mesh, so report both versions.
        material=getattr(mesh.visual,'material',None)
        records.append({'name':name,'raw':topology(mesh),'after_position_weld':topology(welded),
                        'local_bounds':mesh.bounds.tolist(),'visual_kind':mesh.visual.kind,
                        'has_vertex_colors':mesh.visual.kind=='vertex',
                        'has_uv':getattr(mesh.visual,'uv',None) is not None,
                        'material_name':getattr(material,'name',None)})
    instances=[]
    for name in scene.graph.nodes_geometry:
        matrix,geometry=scene.graph[name]
        mesh=scene.geometry[geometry].copy().apply_transform(matrix)
        instances.append({'node':name,'geometry':geometry,'matrix':matrix.tolist(),
                          'world_bounds':mesh.bounds.tolist(),'world_extents':mesh.extents.tolist()})
    bounds=scene.bounds
    return {'file':str(path),'sha256':digest(path),'bytes':Path(path).stat().st_size,
            'asset':raw.get('asset',{}),'asset_extras':raw.get('extras'),
            'nodes':raw.get('nodes',[]),'extensions_used':raw.get('extensionsUsed',[]),
            'world_bounds_source_units':bounds.tolist(),'world_extents_source_units':scene.extents.tolist(),
            'bounds_center_source_units':((bounds[0]+bounds[1])/2).tolist(),
            'mesh_count':len(records),'triangle_count':sum(r['raw']['triangles'] for r in records),
            'meshes':records,'instances':instances,'materials':raw.get('materials',[]),
            'image_count':len(raw.get('images',[])),'texture_count':len(raw.get('textures',[])),
            'source_unit_to_metre_verified':False,'geographic_registration_verified':False,
            'note':'Bounds are file-space values, not independently verified metres. Negative coordinates alone do not establish an inverted model.'}


def registration_gate(model, candidates):
    # Prior visually fitted transforms are evidence of uncertainty, not approvals.
    return {'ready_for_final_merge':False,
            'status':'registration_required',
            'reasons':['No verified source-unit to metre calibration is attached to the requested GLB.',
                       'No verified model-to-EPSG:32637 transform or matching control points are attached to this GLB.',
                       'The physical up direction, ground datum and vertical scale have not been validated.',
                       'The source contains background/default geometry; which parts represent the mound requires confirmation.'],
            'known_candidates':candidates,
            'required_evidence':['At least three identifiable model XYZ / mapped XY control-point pairs, with an independent residual check.',
                                 'A known real distance or documented export units to validate horizontal scale.',
                                 'A known ground point plus a reliable height/vertical reference to validate vertical placement.',
                                 'Confirmation of default Cube and oversized background inclusion/exclusion.'],
            'action':'Do not generate labelled 1 m/2 m city voxels or change active city assets until registration is verified.'}


def protected_paths(root):
    files=[]
    for folder in ['qgis','public/models','public/citadel','public/old']:
        directory=root/folder
        if directory.is_dir():files.extend(p for p in directory.rglob('*') if p.is_file())
    for size in [1,2,5]:
        for folder in [f'public/aleppo-model-{size}m',f'processing/output-{size}m']:
            directory=root/folder
            if directory.is_dir():files.extend(p for p in directory.rglob('*') if p.is_file())
    for name in ['package.json','next.config.ts','src/app/page.tsx','src/app/aleppo-3d/page.tsx',
                 'src/components/VoxelCity.tsx','src/components/VoxelCity.module.css','src/lib/map/citadel.ts']:
        path=root/name
        if path.is_file():files.append(path)
    return sorted(set(files))


def snapshot(root):
    return {p.relative_to(root).as_posix():digest(p) for p in protected_paths(root)}


def inspect_gis(root):
    sources={}; controls={}
    transform=Transformer.from_crs(32637,4326,always_xy=True)
    for path in sorted((root/'qgis').glob('*.geojson')):
        frame=gpd.read_file(path)
        sources[path.name]={'features':len(frame),'crs':str(frame.crs),'fields':list(frame.columns),
                            'geometry_types':frame.geom_type.value_counts().to_dict(),
                            'bounds_lonlat':frame.total_bounds.tolist()}
        if frame.crs is None:raise ValueError(f'Missing source CRS: {path}')
        west,south,east,north=frame.to_crs(4326).total_bounds
        if not (36<=west<=east<=42 and 0<south<=north<=84):
            raise ValueError(f'{path}: source extent is outside northern UTM zone 37')
        metric=frame.to_crs(32637)
        if 'full_id' not in metric:continue
        for _,row in metric[metric.full_id.isin(['w311591335','w172282698','w172282701','w219387102','w315851701'])].iterrows():
            geometry=row.geometry
            if geometry is None or geometry.is_empty:continue
            center=geometry.centroid
            controls[str(row.full_id)]={'source_file':path.name,'geometry_type':geometry.geom_type,
                'bounds_projected':list(geometry.bounds),'extent_projected_metres':[geometry.bounds[2]-geometry.bounds[0],geometry.bounds[3]-geometry.bounds[1]],
                'area_square_metres':float(geometry.area) if 'Polygon' in geometry.geom_type else None,
                'length_metres':float(geometry.length),
                'centroid_projected':[center.x,center.y],'centroid_lonlat':list(transform.transform(center.x,center.y)),
                'source_height_tag':None if row.get('height') is None or bool(pd.isna(row.get('height'))) else str(row.get('height'))}
    return sources,controls


def inspect_city(root):
    result={}
    for size in [1,2,5]:
        path=root/f'public/aleppo-model-{size}m/manifest.json'
        if not path.is_file():continue
        data=json.loads(path.read_text(encoding='utf-8'))
        result[str(size)]={key:data.get(key) for key in ['crs','origin','grid_origin','voxel_size','processed_buildings','columns','voxels','ground','raster_policy']}
        result[str(size)]['browser_chunks']=len(data.get('chunks',[]))
        sparse_root=root/f'processing/output-{size}m'
        sparse_files=data.get('sparse_chunks',[])
        total_columns,total_voxels,loaded=0,0,0
        for name in sparse_files:
            sparse_path=(sparse_root/name).resolve()
            if not sparse_path.is_relative_to(sparse_root.resolve()):raise ValueError('Sparse manifest path escapes its output directory')
            if not sparse_path.is_file():continue
            with np.load(sparse_path,allow_pickle=False) as archive:
                columns=archive['columns']
                if columns.ndim!=2 or columns.shape[1]!=4 or columns.dtype.kind!='i' or np.any(columns[:,2]<=0):
                    raise ValueError(f'Invalid sparse columns: {sparse_path}')
                total_columns+=len(columns);total_voxels+=int(columns[:,2].sum());loaded+=1
        result[str(size)]['sparse_validation']={'loaded_chunks':loaded,'declared_chunks':len(sparse_files),
            'columns':total_columns,'voxels':total_voxels,
            'matches_manifest':bool(sparse_files and loaded==len(sparse_files) and total_columns==data['columns'] and total_voxels==data['voxels'])}
    return result


def markdown(report):
    model=report['model'];gate=report['gate'];gis=report['gis_controls'];city=report['city']
    lines=['# تقرير ما قبل دمج Voxels القلعة','',
        '**الحالة: الإسناد المكاني والمقياس غير مثبتين؛ لم يُنفّذ دمج نهائي ولم تتغير المدينة.**','',
        '## الملف المطلوب والفحص الفعلي','',f"- الملف: `{model['file']}`؛ الحجم: {model['bytes']:,} بايت.",
        f"- SHA-256: `{model['sha256']}`.",f"- عدد Meshes: {model['mesh_count']}؛ المثلثات: {model['triangle_count']:,}.",
        f"- الحدود العالمية بعد تطبيق تحولات العقد: `{model['world_bounds_source_units']}`.",
        f"- الأبعاد: `{model['world_extents_source_units']}` **بوحدات الملف، وليست أمتاراً مثبتة**.",
        f"- مركز Bounding Box: `{model['bounds_center_source_units']}`؛ ليس مركزاً جغرافياً معتمداً.",
        f"- المصدّر: `{model['asset'].get('generator','غير محدد')}`.",
        f"- صور الخامات: {model['image_count']}؛ textures: {model['texture_count']}؛ تعريفات المواد: {len(model['materials'])}.",
        '- تحول دوران العقدة مسجل في JSON. لا يكفي لإثبات اتجاه الشمال أو مستوى الأرض أو المقياس الحقيقي.','',
        '| Mesh | الرؤوس | المثلثات | حواف مفتوحة قبل/بعد دمج الرؤوس المتطابقة | حواف غير manifold بعد الدمج | مغلق بعد الدمج | مكونات الوجه بعد الدمج |',
        '|---|---:|---:|---:|---:|---|---:|']
    for mesh in model['meshes']:
        a,b=mesh['raw'],mesh['after_position_weld']
        lines.append(f"| {mesh['name']} | {a['vertices']:,} | {a['triangles']:,} | {a['boundary_edges']:,} / {b['boundary_edges']:,} | {b['nonmanifold_edges']:,} | {b['watertight']} | {b['connected_face_components']:,} |")
    lines+=['','الدمج الموضعي للرؤوس أجري على نسخ في الذاكرة للفحص فقط. فصل رؤوس الخامات قد يعطي انفتاحاً كاذباً؛ لذلك لا نحكم من النسخة الخام وحدها. لا توجد صور فوتوغرافية داخل GLB. المادة الرمادية الثابتة لا تُعد خامة حجرية موثقة. Mesh باسم `Cube` ليس مرجع قياس معروفاً دون توثيق معناه.','',
            '## الملفات التي فُحصت','',
            '- `public/models/aleppo-citadel.glb`: البنية الداخلية، كل Mesh، المواد، الحدود، تحولات العقد والطوبولوجيا.',
            '- ملفات `qgis/01_OsmQuery_Point.geojson` و`02_OsmQuery_LineString.geojson` و`03_OsmQuery_MultiPolygon.geojson` و`04_building_MultiPolygon.geojson`: مخططات الحقول، CRS، الأعداد والبصمات المرتبطة بالقلعة.',
            '- `public/citadel/citadel.json` و`processing/citadel/USER_IMPORT.md` و`processing/citadel/import_user_model.py`: الإسناد السابق ومصدره التقريبي المختلف.',
            '- `processing/README.md` و`processing/aleppo/voxel.py` و`processing/aleppo/export.py`: نظام الإحداثيات وتخزين الأعمدة وتصدير السطوح.',
            '- `package.json` و`src/components/VoxelCity.tsx` و`src/lib/map/citadel.ts`: آلية العرض الحالية وطلب GLB المنفصل.',
            '- ملفات manifest للدقات 1 و2 و5 م، وNPZ النشطة لكل دقة: قراءة `columns` دون pickle والتحقق من مجموع الخلايا والأعمدة مقابل manifest.',
            '- بقية الملفات المدرجة في `preservation.json` فُحصت بايتياً للتأكد من عدم تغييرها؛ لا يُدّعى فحص هندستها كلها.','',
            '## بيانات الخريطة والشبكة الحالية','',
            'الـpipeline الفعلي يستخدم GeoPandas/Shapely/NumPy. لم تُعثر على مكتبة VoxCity مثبّتة أو استدعاء لها في الشيفرة المفحوصة.','',
            '| البصمة | النوع | أبعاد الإطار بالمتر | المركز Longitude, Latitude |','|---|---|---|---|']
    for key,control in gis.items():lines.append(f"| {key} | {control['geometry_type']} | {control['extent_projected_metres']} | {control['centroid_lonlat']} |")
    lines+=['','توجد بصمة أفقية واضحة للتل والسور والجسر في QGIS. لكنها لا تحدد تلقائياً أي رؤوس في GLB تقابل هذه البصمات. لم يُعتمد مركز المشهد أو مركز GLB لتخمين موقع القلعة. إحداثيات المراكز أعلاه مشتقة من المصدر وليست نقطة تثبيت نهائية للمجسم.','',
            '| دقة المدينة | أصل العرض EPSG:32637 | المباني | Voxels المدينة الحالية |','|---|---|---:|---:|']
    for key,value in city.items():lines.append(f"| {key} m | {value['origin']} | {value['processed_buildings']:,} | {value['voxels']:,} |")
    lines+=['','التحقق الفعلي من الأعمدة sparse الموجودة:']
    for key,value in city.items():
        check=value['sparse_validation']
        lines.append(f"- {key} م: {check['loaded_chunks']}/{check['declared_chunks']} ملفات NPZ، {check['columns']:,} عمود، {check['voxels']:,} voxel؛ تطابق manifest: {check['matches_manifest']}.")
    lines+=['','الشبكة العالمية الحالية تبدأ من `[0,0,0]` بالمتر المسقط؛ أصل العرض منفصل لتقليل أخطاء الدقة. إحداثيات العرض: X=E−originE، Y=الارتفاع، Z=−(N−originN). التخزين sparse NPZ يستخدم `[x,y,nz,building_index]` لأعمدة تبدأ عند z=0. هذا التنسيق لا يمثل فجوات رأسية كالمدخل والجسر؛ يلزم امتداد موثق لمقاطع `[x,y,z_start,z_count,source_id]` أو خلايا sparse فعلية عند التنفيذ، مع الحفاظ على الأعمدة القديمة.','',
            'المدينة الحالية تستعمل أرضاً مسطحة موثقة. التل الموجود في GLB المعروض حالياً تقديري، وليس DEM موثوقاً. لا يُستخدم كقياس ارتفاع. العارض الحالي ما يزال يعرض GLB منفصلاً؛ هذا الفحص لا يدّعي تحويله إلى Voxels.','',
            '## سبب عدم اعتماد دمج نهائي','']
    lines += ['- '+reason for reason in gate['reasons']]
    lines+=['','ملف المحاذاة السابق `public/citadel/citadel.json` يخص نموذجاً آخر مصدره GLTF ويصرّح بأن المحاذاة تقديرية. لا يثبت مقياس ملف GLB المطلوب. تشابه الحدود أو أسماء العقد لا يكفي لنقل التحويل على أنه معايرة مؤكدة.','',
            '## المطلوب لإكمال الدمج دون تخمين','',
            '1. ثلاث نقاط واضحة مشتركة، مثلاً مركز المدخل العلوي ومركز برج المدخل السفلي وقاعدة المئذنة: XYZ في **هذا GLB** مقابل إحداثياتها على الخريطة، مع نقطة مستقلة لفحص الخطأ.',
            '2. مسافة حقيقية معروفة أو توثيق وحدات التصدير، لإثبات أن الدقة المختارة 1 م أو 2 م تعني أمتاراً فعلية.',
            '3. نقطة أرض ومرجع ارتفاع موثوق لتثبيت الارتفاع الرأسي واتجاه الأعلى دون إغراق المجسم أو رفعه.',
            '4. تحديد ما إذا كان `Cube` والأرضية الواسعة جزءاً مطلوباً أم عناصر تصدير زائدة.','',
            'لا أرقام Voxels للقلعة عند 1 م/2 م: لم تُحسب لأن المقياس غير مثبت. قبل/بعد الدمج: غير منطبق، لم يحدث دمج. لا أحجام أو مدد معالجة مفترضة.','',
            '## خطة التحويل بعد إثبات التسجيل','',
            '- تطبيق تحويل مسجل ومُختبر على المجسم المطلوب، ثم أخذ عينات أسطح على شبكة المدينة العالمية نفسها باستخدام floor للفهرسة، مع إزالة التكرار.',
            '- عدم استخدام fill أو voxel_columns الحالية لملء GLB المفتوح. اختبار الأسطح الرقيقة والجسر والبوابات على حدة، والتعبئة فقط لأجزاء مغلقة تم إثباتها؛ إبقاء الفجوات الرأسية بمقاطع متعددة.',
            '- مقارنة 1 م و2 م بعد إثبات الأبعاد؛ استخدام شبكة 1 م متداخلة عددياً ضمن خلايا 2 م فقط عند تفعيل التفاصيل المحلية صراحة.',
            '- إنشاء حزمة citadel sparse مستقلة قابلة لإعادة التوليد، ثم manifest نهائي يضم بياناتها وأجزاء المدينة الموجودة دون حذف المباني أو الطرق أو إعادة معالجة كامل المدينة.',
            '- تصدير سطوح اتحاد voxels بتجميع وchunking، مقارنة قبل/بعد بإخفاء مصدر القلعة، وعدم طلب GLB الأصلي في المشهد النهائي.','',
            '## الحماية وإعادة الفحص','',
            f"فُحصت تجزئات {len(report['preservation']['before'])} ملفاً محمياً قبل وبعد الفحص. الملفات المتغيرة: `{report['preservation']['changed']}`؛ الجديدة ضمن المدخلات المحمية: `{report['preservation']['added']}`؛ المفقودة: `{report['preservation']['missing']}`.",
            'لا حاجة إلى نسخ احتياطية للملفات النهائية لأن أياً منها لم يعدّل. ناتج الفحص في مجلد جديد يرفض الكتابة فوق تقرير سابق. قائمة SHA-256 كاملة في `preservation.json`؛ معلومات Meshes والمواد والتحويلات ومخططات GeoJSON في `inspection.json`.','',
            'من جذر المشروع:','',
            '```powershell',
            'processing/.venv/Scripts/python -m pip install -r processing/citadel/requirements.txt',
            'processing/.venv/Scripts/python processing/citadel_voxel/preflight.py',
            'processing/.venv/Scripts/python -m pytest -c processing/pytest.ini -q',
            'npm run typecheck','npm run test:simulation','```','',
            'الرابط الحالي: http://127.0.0.1:3000/aleppo-3d — النسخة الحالية، وليست نتيجة دمج Voxels جديد. نتائج الاختبارات الفعلية لهذه الجولة في `validation.md`.']
    return '\n'.join(lines)+'\n'


def run(root,source,output):
    root=Path(root).resolve();source=Path(source).resolve();output=Path(output).resolve()
    if output.exists() and any(output.iterdir()):raise ValueError('Report directory already contains files; choose a new --output')
    if output==root or root in output.parents and any(output==p or output in p.parents for p in protected_paths(root)):
        raise ValueError('Report output would overlap protected inputs')
    before=snapshot(root);start=time.perf_counter()
    model=inspect_model(source);sources,controls=inspect_gis(root)
    candidates=[]
    candidate=root/'public/citadel/citadel.json'
    if candidate.is_file():
        data=json.loads(candidate.read_text(encoding='utf-8'))
        candidates.append({'file':candidate.relative_to(root).as_posix(),'source_model':data.get('source_model'),
                           'accuracy':data.get('accuracy'),'import_registration':data.get('import'),
                           'applies_to_requested_glb_verified':False})
    after=snapshot(root)
    preservation={'before':before,'after':after,
                  'changed':[p for p in before.keys()&after.keys() if before[p]!=after[p]],
                  'missing':sorted(before.keys()-after.keys()),'added':sorted(after.keys()-before.keys())}
    report={'created_utc':datetime.now(timezone.utc).isoformat(),'model':model,
            'gis_sources':sources,'gis_controls':controls,'city':inspect_city(root),
            'voxcity_installed':importlib.util.find_spec('voxcity') is not None,
            'gate':registration_gate(model,candidates),'preservation':preservation,
            'duration_seconds':round(time.perf_counter()-start,3)}
    output.mkdir(parents=True,exist_ok=True)
    serial={k:v for k,v in report.items() if k!='preservation'}
    (output/'inspection.json').write_text(json.dumps(serial,ensure_ascii=False,indent=2,allow_nan=False),encoding='utf-8')
    (output/'preservation.json').write_text(json.dumps(preservation,indent=2),encoding='utf-8')
    (output/'REPORT.md').write_text(markdown(report),encoding='utf-8')
    print(json.dumps({'status':report['gate']['status'],'output':str(output),'source_meshes':model['mesh_count'],
                      'source_triangles':model['triangle_count'],'protected_files':len(before),
                      'changed_files':preservation['changed'],'seconds':report['duration_seconds']},indent=2))
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root',default='.')
    parser.add_argument('--source',default='public/models/aleppo-citadel.glb')
    parser.add_argument('--output',default='processing/citadel_voxel/reports/audit-'+datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ'))
    args=parser.parse_args()
    try:run(args.root,args.source,args.output)
    except (OSError,ValueError,KeyError) as error:parser.exit(1,f'Preflight failed: {error}\n')
