/** Download the six selected CC0 source maps; no scraping or image modification. */
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const output=fileURLToPath(new URL('./materials/',import.meta.url));
const sha256=data=>createHash('sha256').update(data).digest('hex');
async function request(url){
  const response=await fetch(url,{headers:{'User-Agent':'AleppoLocalViewer/1.0 (local asset preparation)'},signal:AbortSignal.timeout(90000)});
  if(!response.ok)throw new Error(`${response.status}: ${url}`);
  return response;
}
const manifest={version:1,license:'CC0-1.0',license_url:'https://polyhaven.com/license',
  accuracy:'Generic photographed material samples, not photographs or a survey of Aleppo Citadel.',materials:{}};
await mkdir(output,{recursive:true});
for(const [kind,asset,resolution] of [['stone','sandstone_blocks_05','2k'],['earth','brown_mud_dry','1k']]){
  const files=await(await request(`https://api.polyhaven.com/files/${asset}`)).json();
  const info=await(await request(`https://api.polyhaven.com/info/${asset}`)).json();
  const dimensions=info.dimensions?.map(value=>value/1000);
  if(dimensions?.length!==2||dimensions.some(value=>!(value>0)))throw new Error(`Missing material dimensions: ${asset}`);
  const record={asset,source:`https://polyhaven.com/a/${asset}`,authors:info.authors,resolution,tile_metres:dimensions,files:{}};
  for(const [channel,key] of [['basecolor','Diffuse'],['normal','nor_gl'],['arm','arm']]){
    const remote=files[key]?.[resolution]?.jpg;
    if(!remote?.url?.startsWith('https://dl.polyhaven.org/')||!remote.md5||remote.size>12000000)throw new Error(`Invalid download record: ${asset}/${key}`);
    const filename=`${asset}-${resolution}-${channel}.jpg`,destination=path.join(output,filename);
    let data;
    try{data=await readFile(destination);}catch(error){if(error.code!=='ENOENT')throw error;}
    if(!data){
      data=Buffer.from(await(await request(remote.url)).arrayBuffer());
      if(data.length!==remote.size||createHash('md5').update(data).digest('hex')!==remote.md5)throw new Error(`Download checksum mismatch: ${filename}`);
      await writeFile(destination+'.part',data);await rename(destination+'.part',destination);
    }
    if(data.length!==remote.size||createHash('md5').update(data).digest('hex')!==remote.md5)throw new Error(`Existing map differs from source; preserve and inspect it: ${destination}`);
    record.files[channel]={file:filename,url:remote.url,bytes:data.length,sha256:sha256(data),source_md5:remote.md5};
    console.log(`${filename}: ${data.length} bytes, checksum verified`);
  }
  manifest.materials[kind]=record;
}
const destination=path.join(output,'manifest.json'),serialized=JSON.stringify(manifest,null,2)+'\n';
try{const previous=await readFile(destination,'utf8');if(previous!==serialized)await writeFile(destination+'.backup-'+Date.now(),previous);}catch(error){if(error.code!=='ENOENT')throw error;}
await writeFile(destination+'.part',serialized);await rename(destination+'.part',destination);
console.log('Material source manifest: '+destination);
