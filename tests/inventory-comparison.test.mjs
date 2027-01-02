import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DOMParser } from '@xmldom/xmldom';
import { build } from 'esbuild';
globalThis.DOMParser = DOMParser;

const {outputFiles} = await build({
  stdin:{contents:[
    'inventoryComparison','finalInventory','readPlanInventory','sweetHome/placement','documents',
  ].map(mod => "export * from './src/lib/" + mod + "';").join('\n'),resolveDir:process.cwd()},
  bundle:true,format:'esm',platform:'node',write:false,external:['pdfjs-dist','pdfjs-dist/*'],
});
const { compareInventory, rowDetails, inchesOf, emptyDocuments, copyInitial, mirrorPlan,
  removeFinalRows, readPlanInventory, roomInspector } = await import('data:text/javascript;base64,' +
  Buffer.from(outputFiles[0].text + '\n//# sourceURL=comparison.mjs').toString('base64'));

const file = { id:'drawing',name:'Unit.sh3d' };
const sofa = {id:'s',item:'Sofa',itemNumber:'5',category:'furniture',width:'84',depth:'36',height:'30',
  destinationLocation:'Living room',originLocation:'Den',disposition:'Moving',trackingStatus:'Packed',
  trackedAt:'2027-01-01T12:30:00Z',comments:'Keep covered',wishlist:false};
const piece = {key:'native1',item:'Sofa',width:'84',depth:'36',height:'30',destination:'Living room'};

test('measurements use inches, feet, fractional or metric units and reject uncertain values',()=>{
  for (const [label,expected] of [['84',84],['12 ft',144],['7′ 1½″',85.5],['6\'-0"',72],
    ['22-3/8 in',22.375],['½',0.5],['25.4cm',10],['1.27 m',50],['254 mm',10]]) {
    assert.ok(Math.abs(inchesOf(label) - expected) < 0.0001, label);
  }
  for (const label of ['', '0', 'R', '1/0', '-5', '9–11', '24 x 48', 'unknown']) assert.equal(inchesOf(label),undefined);
});

test('stable identities show edits across all three versions without changing either inventory',()=>{
  const docs={...emptyDocuments(),furniture:[sofa]};
  const final=mirrorPlan(docs,file,[piece]);
  const revision={...piece,item:'Couch',width:'92',destination:'Studio'};
  const before=structuredClone({docs,final});
  final.items[0].depth='38';
  const [row]=compareInventory(docs.furniture,final,[revision]);
  assert.deepEqual(row.changed,['Name','Width','Depth','Destination']);
  assert.equal(rowDetails(row,'final').measurements,'84 × 38 × 30');
  assert.equal(rowDetails(row,'plan').room,'Studio');
  assert.equal(row.final.initialItemId,sofa.id);
  assert.deepEqual(docs,before.docs);
  const resynced=mirrorPlan({...docs,finalInventory:final},file,[revision]);
  for(const key of ['disposition','trackingStatus','trackedAt','comments','initialItemId','id'])
    assert.equal(resynced.items[0][key],final.items[0][key]);
  assert.equal(resynced.items[0].placement,undefined);
});

test('repeated names, exclusions, donated items and plan-only furniture remain distinct',()=>{
  const donation={...sofa,id:'give',item:'Bench',disposition:'Donating',destinationLocation:''};
  const initial=[sofa,{...sofa,id:'b'},donation];
  const final=copyInitial(initial);
  const result=removeFinalRows(final,new Set([final.items[1].id]));
  const rows=compareInventory(initial,result,[piece,{...piece,item:'Desk',key:'desk'}]);
  assert.equal(rows.length,4);
  assert.equal(rows.filter(r=>r.name==='Sofa' && r.plan).length,1);
  assert.ok(rows.some(r=>r.excluded && !r.unplaced));
  assert.ok(!rows.find(r=>r.name==='Bench').unplaced);
  assert.ok(rows.find(r=>r.name==='Desk').edits.includes('Missing from Final'));
  assert.equal(rows.find(r=>r.name==='Desk').initial,undefined);
});

test('manual dimensions check straight orientations and unknown measurements never imply fit',()=>{
  const size=[{name:' LIVING room ',width:'5 ft',depth:'7 ft'}];
  const check=row=>compareInventory([row],undefined,undefined,size)[0];
  assert.equal(check(sofa).size,'');
  assert.equal(check({...sofa,width:'85'}).size,'Exceeds room dimensions');
  assert.equal(check({...sofa,width:'65',depth:'R'}).size,'Exceeds room dimensions');
  assert.equal(check({...sofa,width:'65',depth:'?'}).unknown,'Missing size');
  assert.equal(check({...sofa,destinationLocation:'Basement'}).unknown,'Room size unknown');
  assert.equal(check({...sofa,destinationLocation:''}).unplaced,'No room assigned');
  assert.equal(compareInventory([sofa],copyInitial([sofa]),[])[0].unplaced,'Unplaced on plan');
});

const room = points => ({kind:'room', name:'Den',points:points.map(([x,y])=>({x,y}))});
const pieceAt=(x,y,w,d,angle=0)=>({x,y,width:w,depth:d,planWidth:w,planDepth:d,angle});
test('native placement honors rotation, wall contact, outside centers and concave cutouts',()=>{
  const inspect=roomInspector({drawings:[room([[0,0],[200,0],[200,100],[0,100]])]});
  assert.equal(inspect(pieceAt(100,50,200,100)).status,'inside');
  assert.equal(inspect(pieceAt(100,50,60,180,Math.PI/2)).status,'inside');
  assert.equal(inspect(pieceAt(100,50,60,180)).status,'crosses');
  assert.equal(inspect(pieceAt(300,50,60,180)).status,'outside');
  assert.equal(inspect(pieceAt(100,50,0,0)).status,'unknown');
  assert.equal(inspect({...pieceAt(0,0,20,20),positionKnown:false}).status,'unknown');
  assert.equal(roomInspector({drawings:[]})(pieceAt(0,0,20,30)).status,'unknown');
  const concave=roomInspector({drawings:[room([[0,0],[200,0],[200,100],[80,100],[80,60],[60,60],[60,100],[0,100]])]});
  assert.equal(concave(pieceAt(100,50,160,80)).status,'crosses');
});

test('both native formats expose room metadata without embedding drawings into saved records',async()=>{
  for(const ext of ['sh3d','sh3x']){
    const plan={...file,name:'Unit.'+ext};
    const entries=await readPlanInventory(plan,new Blob([await readFile(new URL('fixtures/two-floors.'+ext,import.meta.url))]));
    assert.deepEqual(entries.map(e=>e.placement.room),['Living room','Living room','Kitchen','Study']);
    const docs={...emptyDocuments(),furniture:[sofa]};
    const final=mirrorPlan(docs,plan,entries);
    const compared=compareInventory([sofa],final,entries);
    assert.equal(compared.length,4);
    assert.ok(compared.every(row=>row.roomInfo));
    assert.ok(final.items.every(row=>!row.placement));
  }
});

test('Sweet Home unassigned and wall-crossing items are visible even when a manual room exists',async()=>{
  const layout='<home><room name="Bedroom"><point x="0" y="0"/><point x="300" y="0"/><point x="300" y="300"/><point x="0" y="300"/></room>'+
    '<pieceOfFurniture id="sofa" name="Sofa" width="180" depth="120" x="500" y="95"/>'+
    '<pieceOfFurniture id="chair" name="Chair" width="100" depth="80" x="290" y="110"/></home>';
  const plan=await readPlanInventory(file,new Blob([layout]));
  const result=compareInventory([sofa],copyInitial([sofa]),plan);
  assert.equal(result[0].unplaced,'Outside drawn rooms');
  assert.equal(result[1].size,'Crosses room boundary');
});
