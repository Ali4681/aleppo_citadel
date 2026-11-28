import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {featureName,tagKey,tagValue,matchesFeatureQuery} from '../src/lib/map/locale';
import {setLanguage,getLanguage} from '../src/i18n/state';
import {translate} from '../src/i18n/translate';
import {formatNumber,formatPercent,formatCurrency,formatDate,toLatinDigits} from '../src/i18n/format';

const source=JSON.parse(readFileSync('public/old/details.geojson','utf8'));
const arabicIndic=/[\u0660-\u0669\u06F0-\u06F9]/;
// Names come from the record (or the curated gazetteer), never from automatic transliteration.
for(const feature of source.features){const p=feature.properties;if(!p.name&&!p['name:ar']&&!p['name:en'])continue;
  const own=new Set(Object.entries(p).filter(([k])=>k==='name'||k.startsWith('name:')).map(([,v])=>toLatinDigits(String(v).trim())));
  for(const language of ['ar','en'] as const){const name=featureName(p,language);assert.ok(!arabicIndic.test(name),`Western digits in ${name}`);
    if(language==='en'&&p['name:en'])assert.equal(name,toLatinDigits(p['name:en'].trim()),'English shows name:en when it exists');
    if(language==='ar'&&p['name:ar'])assert.equal(name,toLatinDigits(p['name:ar'].trim()),'Arabic shows name:ar when it exists');
    assert.ok(own.has(name)||/[A-Za-z]/.test(name)!==/[ء-ي]/.test(name),`"${name}" is a source or curated spelling`);}
}
// Every real, non-identifier tag key and value in the data has an Arabic label (the osm.* packs cover the data).
const metadataGaps:unknown[]=[];
for(const feature of source.features)for(const [key,value] of Object.entries(feature.properties)){
  if(!value||/id|name|website|url|wiki|phone|email|contact/.test(key)||/^#[\da-f]+$/i.test(String(value)))continue;
  const label=tagKey(key,'ar'),display=tagValue(key,String(value),feature.properties,'ar');
  if(/[A-Za-z]/.test(label)||/[A-Za-z]/.test(display))metadataGaps.push({key,value,label,display});
}
assert.deepEqual(metadataGaps,[],'All non-identifier metadata must have Arabic labels and values');
assert.equal(featureName({name:'Kouwaik River'},'ar'),'نهر قويق');
assert.equal(featureName({name:'اسم أصلي','name:ar':'اسم عربي','name:en':'Source English'},'en'),'Source English');
assert.equal(featureName({name:'اسم غير مترجم'},'en'),'اسم غير مترجم','No English field: fall back to Arabic, untranslated');
assert.equal(tagValue('height_source','fallback',{},'en'),'Fallback estimate');
assert.equal(tagKey('building:levels','ar'),'عدد الطوابق');
assert.equal(translate('ar','scene.layer.roads'),'الطرق والممرات');
assert.equal(translate('en','map.hud.title'),'Scene settings');
assert.ok(matchesFeatureQuery({name:'القلعة كافيه'},'Citadel Cafe'));
// Numbers: Western digits in every language, Arabic included.
for(const language of ['ar','en'] as const){
  for(const text of [formatNumber(1234567.891,{},language),formatPercent(80,language),formatCurrency(1500,'SYP',language),formatDate('2026-05-20T10:00:00Z',language),translate(language,'scene.status.chunks',{loaded:12,total:126})])
    assert.ok(!arabicIndic.test(text)&&/[0-9]/.test(text),`${language}: ${text}`);
}
assert.equal(toLatinDigits('\u0661\u0662\u0663\u066B\u0664'),'123.4');
assert.equal(toLatinDigits('\u06F2\u06F0\u06F2\u06F6'),'2026');
const untouched={name:'نهر قويق',height_source:'levels'},copy=JSON.stringify(untouched);featureName(untouched,'en');assert.equal(JSON.stringify(untouched),copy);
setLanguage('en');assert.equal(getLanguage(),'en');setLanguage('ar');
console.log('Passed: names from source fields only, Arabic metadata coverage, enums, Western digits in both languages, search and unchanged source records.');
