import { loadI18n } from './load-i18n.mjs';
const i18n = loadI18n();
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
const source=await readFile(new URL('../src/components/topology/fluid-engine.ts',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const exports={};
let clockMs=1000;
vm.runInNewContext(code,{exports,Math,performance:{now:()=>clockMs}});
const Engine=exports.TopologyFluidEngine;
const engine=new Engine();
const base={id:'n',name:'worker',status:'UP',reachability:'REACHABLE',coordinationKind:'worker',drainProgress:0,fenceProgress:0};
const cluster={activeFlights:[],packets:[]};
const layout=node=>({nodes:new Map(node?[[node.id,{node,x:100,y:100,radius:20}]]:[]),regions:[]});
const step=(node,frames=1,reduced=false)=>{for(let i=0;i<frames;i++)engine.step(cluster,layout(node),1/60,false,1,reduced)};
step(base);
assert.ok(engine.getNodeOpacity('n')>0&&engine.getNodeOpacity('n')<0.2,'new members fade in');
step(base,120);
assert.ok(engine.getNodeOpacity('n')>0.99);
const failed={...base,reachability:'UNREACHABLE'};
step(failed);
let states=engine.getNodeVisualStates(failed);
assert.equal(states.length,2,'old and new observed states crossfade');
assert.ok(states.find(s=>s.node.reachability==='UNREACHABLE').weight<0.2);
assert.equal(base.reachability,'REACHABLE','animation cannot mutate live node state');
step(failed,10);
const opacity=engine.getNodeOpacity('n');
step(base);
assert.ok(engine.getNodeVisualStates(base).find(s=>s.node.reachability==='UNREACHABLE').weight>0,'interrupted transitions retain continuity');
assert.ok(Math.abs(engine.getNodeOpacity('n')-opacity)<0.001,'recovery does not reset appearance opacity');
step({...base,status:'REMOVED'},120);
assert.ok(Math.abs(engine.getNodeOpacity('n')-0.35)<0.005,'removed node dims smoothly');
step(null);
assert.equal(engine.getSmoothedLayout(layout(null)).nodes.size,0,'departed members cannot be hit-tested');
assert.equal(engine.getSmoothedLayout(layout(null),true).nodes.size,1,'departed visual briefly fades out');
step(null,120);
assert.equal(engine.getSmoothedLayout(layout(null),true).nodes.size,0,'departing visual cache is reclaimed');
step(base,1,true);
assert.equal(engine.getNodeOpacity('n'),1,'reduced motion snaps to real state');
step(failed,1,true);
assert.equal(engine.getNodeVisualStates(failed).length,1);
engine.reset();
engine.ingestLiveFlow('a','b','connection',1,{label:'连接失败',outcome:'failed',oneShot:true});
assert.equal(engine.getRibbons()[0].outcome,'failed');
for(let i=0;i<400;i++)engine.step(cluster,layout(null),1/60,false,1);
assert.equal(engine.getRipples().length,0,'failed requests never animate successful delivery');
assert.equal(engine.getRibbons().length,0,'one-shot failure is never re-emitted from traffic hints');
engine.reset();
assert.equal(engine.getNodeVisualStates(base).length,1);
console.log('Node transitions, interrupted recovery, departure cleanup, reduced motion and failed-delivery checks passed.');


const geometrySource = await readFile(new URL('../src/utils/geometry.ts', import.meta.url), 'utf8');
const geometry = {};
vm.runInNewContext(ts.transpileModule(geometrySource, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText, {exports: geometry, Math});
const members = [
  {...base, id:'east-1', address:'east:9100', dataCenter:'dc-east', coordinationKind:'leader'},
  {...base, id:'east-2', address:'east-2:9100', dataCenter:'dc-east', coordinationKind:'voter'},
  {...base, id:'west-1', address:'west:9100', dataCenter:'dc-west', coordinationKind:'voter'},
  {...base, id:'south-1', address:'south:9100', dataCenter:'dc-south', coordinationKind:'voter'},
];
const original = geometry.computeTopologyLayout(members, 1200, 800);
const transferred = geometry.computeTopologyLayout([...members].reverse().map(n => ({...n, coordinationKind: n.id === 'west-1' ? 'leader' : 'voter'})), 1200, 800);
for (const region of original.regions) {
  const next = transferred.regions.find(r => r.dataCenter === region.dataCenter);
  assert.equal(next.x, region.x, 'Leader transfer must not move a datacenter');
  assert.equal(next.y, region.y, 'Leader transfer must not rotate datacenter slots');
}
for (const [id, node] of original.nodes) {
  const next = transferred.nodes.get(id);
  assert.equal(next.x, node.x, 'role changes must not swap member slots');
  assert.equal(next.y, node.y);
}
const restarted = geometry.computeTopologyLayout(members.map(n => n.id === 'east-1' ? {...n, id:'z-new-instance', coordinationKind:'voter'} : n), 1200, 800);
assert.equal(restarted.nodes.get('z-new-instance').x, original.nodes.get('east-1').x, 'restart at the same address preserves position');
assert.equal(restarted.nodes.get('z-new-instance').y, original.nodes.get('east-1').y);
const changedLayout = {...original, regions: original.regions.map(r => ({...r, x:r.x+100, radius:r.radius+20}))};
engine.reset();
engine.step(cluster, original, 1/60, false, 1);
engine.step(cluster, changedLayout, 1/60, false, 1);
const intermediate = engine.getSmoothedLayout(changedLayout).regions[0];
assert.ok(intermediate.x > original.regions[0].x && intermediate.x < changedLayout.regions[0].x, 'region centers transition with their members');
assert.ok(intermediate.radius > original.regions[0].radius && intermediate.radius < changedLayout.regions[0].radius, 'region bounds transition smoothly');
engine.step(cluster, changedLayout, 1/60, false, 1, true);
assert.equal(engine.getSmoothedLayout(changedLayout).regions[0].x, changedLayout.regions[0].x, 'reduced motion snaps region centers');
console.log('Datacenter placement, role changes, restart identity and region transition regression checks passed.');

engine.reset();
engine.step(cluster, original, 1/60, false, 1);
assert.ok(engine.getSmoothedLayout(original).regions[0].opacity < 1, 'new datacenter fades in');
engine.step(cluster, {nodes:new Map(), regions:[]}, 1/60, false, 1);
assert.equal(engine.getSmoothedLayout({nodes:new Map(),regions:[]},true).regions.length,3,'departed datacenter fades out');
for(let i=0;i<120;i++)engine.step(cluster,{nodes:new Map(),regions:[]},1/60,false,1);
assert.equal(engine.getSmoothedLayout({nodes:new Map(),regions:[]},true).regions.length,0,'departed datacenter cache reclaimed');
engine.reset();
const eventCluster={...cluster,events:[{id:'election',type:'CoordinationRoleChangedEvent',targetNode:'n',timestamp:Date.now(),summary:'协调观测：Leader 1 → 2',severity:'success'}]};
engine.step(eventCluster,layout(base),1/60,false,1);
assert.equal(engine.getNodeNotices().length,1,'real coordination event highlights observed target');

const layers={connection:true,telemetry:false,gossip:true,raft:true,business:true,migration:true,fence:true};
engine.reset();
assert.equal(engine.getObservedPaths(layers).length,0,'membership alone cannot create edges');
engine.ingestLiveFlow('a','b','telemetry',1,{oneShot:true});
assert.equal(engine.getObservedPaths(layers).length,0,'hidden telemetry cannot leave background edges');
engine.ingestLiveFlow('b','c','gossip',1,{oneShot:true,dispatchOnly:true});
assert.equal(engine.getObservedPaths(layers).length,1);
assert.equal(engine.getObservedPaths({...layers,gossip:false}).length,0,'protocol filters also hide paths');
assert.equal(engine.getObservedPaths(layers,11000).length,0,'observed paths expire after ten seconds');
engine.reset();
engine.ingestLiveFlow('a','b','gossip',1,{oneShot:true,dispatchOnly:true});
for(let i=0;i<400;i++)engine.step(cluster,layout(null),1/60,false,1);
assert.equal(engine.getRipples().length,0,'dispatch cannot claim successful peer delivery');
engine.reset();
for(let i=0;i<600;i++)engine.ingestLiveFlow('a',String(i),'gossip',1,{oneShot:true});
assert.equal(engine.getObservedPaths(layers).length,512,'recent path cache stays bounded');
console.log('Observed paths, protocol isolation, expiration, dispatch semantics and bounded cache checks passed.');

engine.reset();
engine.ingestLiveFlow('a','b','telemetry',1,{},false);
assert.equal(engine.getRibbons().length,0,'hidden telemetry cannot consume visible ribbon capacity');
const painterSource=await readFile(new URL('../src/components/topology/canvas-painters.ts',import.meta.url),'utf8');
const painters={};
vm.runInNewContext(ts.transpileModule(painterSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:painters,require:id=>id.includes('/i18n/')?i18n(id):geometry,Math,performance:{now:()=>1000}});
let lines=0;
const ctx=new Proxy({}, {get:(_,key)=>key==='quadraticCurveTo'?()=>lines++:()=>{}});
const two=geometry.computeTopologyLayout(members.slice(0,2),1200,800);
engine.reset();
painters.drawObservedPaths(ctx,two,engine,{x:600,y:400},'east-1','east-2',layers,painters.getCanvasPalette('dark'));
assert.equal(lines,0,'same DC, Leader and selected member cannot invent a path');
engine.ingestLiveFlow('east-1','east-2','gossip',1,{oneShot:true});
painters.drawObservedPaths(ctx,two,engine,{x:600,y:400},'east-1',null,layers,painters.getCanvasPalette('dark'));
assert.equal(lines,1,'real observed path is drawn');
painters.drawObservedPaths(ctx,two,engine,{x:600,y:400},null,null,{...layers,gossip:false},painters.getCanvasPalette('dark'));
assert.equal(lines,1,'hidden layers leave no inferred paths');
console.log('Canvas evidence-only paths and hidden traffic capacity checks passed.');

// 聚合 Gossip 只播放实际计数，并在采样窗口内均匀呈现，不能一帧发完或依赖随机发射。
engine.reset();
clockMs=1000;
engine.ingestLiveFlow('a','b','gossip',2.5,{oneShot:true,dispatchOnly:true,count:4,windowMs:1600});
const played=new Set(engine.getRibbons().map(r=>r.id));
for(let i=0;i<96;i++) {
  clockMs=1000+(i+1)*1000/60;
  engine.step(cluster,layout(null),1/60,false,1);
  for(const ribbon of engine.getRibbons())played.add(ribbon.id);
  if(i===48)assert.ok(played.size>=3,'aggregate traffic is spread across its observed window');
}
assert.equal(played.size,4,'animation budget never exceeds observed messages');
for(let i=0;i<300;i++) {
  clockMs+=1000/60;
  engine.step(cluster,layout(null),1/60,false,1);
  for(const ribbon of engine.getRibbons())played.add(ribbon.id);
}
assert.equal(played.size,4,'expired windows never extrapolate new traffic');
assert.equal(engine.getRibbons().length,0,'lost observations drain instead of looking perpetually healthy');
assert.equal(engine.getRipples().length,0,'smoothed dispatch never claims delivery');

engine.reset();clockMs=1000;
engine.ingestLiveFlow('a','b','gossip',10,{oneShot:true,count:30,windowMs:6000});
clockMs=4000;
engine.step(cluster,layout(null),1/60,false,1);
assert.ok(engine.getRibbons().length>1,'long measured windows are not truncated at a fixed 2.4 seconds');
assert.ok(engine.getRibbons().length<=2,'returning to a tab does not replay a burst of missed animation');
clockMs=7200;engine.step(cluster,layout(null),1/60,false,1);
const expired=new Set(engine.getRibbons().map(r=>r.id));
for(let i=0;i<300;i++){clockMs+=1000/60;engine.step(cluster,layout(null),1/60,false,1);for(const r of engine.getRibbons())assert.ok(expired.has(r.id));}
engine.reset();clockMs=1000;
engine.ingestLiveFlow('a','b','connection',10,{oneShot:true,count:10,windowMs:5000,outcome:'failed'});
const failureIds=new Set(engine.getRibbons().map(r=>r.id));
for(let i=0;i<300;i++){clockMs+=1000/60;engine.step(cluster,layout(null),1/60,false,1);for(const r of engine.getRibbons())assert.ok(failureIds.has(r.id),'failure events remain one-shot');}
engine.reset();
engine.ingestLiveFlow('a','b','gossip',1,{count:0,windowMs:1600});
assert.equal(engine.getRibbons().length,0,'zero observed count cannot animate traffic');
assert.equal(engine.getObservedPaths(layers).length,0,'zero observed count cannot establish a path');
engine.reset();clockMs=1000;
engine.ingestLiveFlow('a','b','gossip',10000,{windowMs:1600});
const legacyIds=new Set(engine.getRibbons().map(r=>r.id));
for(let i=0;i<120;i++){clockMs+=1000/60;engine.step(cluster,layout(null),1/60,false,1);for(const r of engine.getRibbons())assert.ok(legacyIds.has(r.id),'a rate without an actual count does not invent messages');}
console.log('Finite aggregate playback, measured windows, idle expiry and no catch-up burst checks passed.');
