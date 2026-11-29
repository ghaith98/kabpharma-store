import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {DatabaseSync} from 'node:sqlite';
import * as engine from '../lib/stock/engine.mjs';
import * as records from '../lib/stock/records.mjs';
const read=name=>fs.readFileSync(new URL('../'+name,import.meta.url),'utf8');
function moduleFrom(name,imports={}){
 const compiled=ts.transpileModule(read(name),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const loaded={exports:{}};
 new Function('require','module','exports',compiled)(name=>{if(name==='server-only')return {};if(name in imports)return imports[name];throw Error('Unexpected import '+name);},loaded,loaded.exports);
 return loaded.exports;
}
const types=moduleFrom('lib/stock/types.ts');
const {schemaStatements}=moduleFrom('lib/stock/schema.ts');
const db=new DatabaseSync(':memory:');
for(let i=0;i<2;i++)for(const sql of schemaStatements)db.exec(sql);
db.exec("CREATE TABLE kab_finance_records(payload TEXT); INSERT INTO kab_finance_records VALUES('finance untouched')");
let loseNextWrite=false;
async function queryD1(sql,params=[]){
 const stmt=db.prepare(sql);const results=stmt.columns().length ? stmt.all(...params) : (stmt.run(...params),[]);
 if(loseNextWrite && sql.trim().startsWith('UPDATE kab_stock_workspace')){loseNextWrite=false;throw Error('Lost response after commit');}
 return {success:true,results};
}
const store=moduleFrom('lib/stock/store.ts',{
 'node:crypto':await import('node:crypto'),'./cloudflare':{queryD1},'./schema':{schemaStatements},'./records.mjs':records,'./engine.mjs':engine,'./types':types,
});
const original=engine.freshData();
original.extra={future:'preserve'};
await store.importStock(JSON.stringify(original),'admin@example.test');
assert.deepEqual(JSON.parse(JSON.stringify((await store.loadStock()).state)),original);
await assert.rejects(store.importStock(JSON.stringify(engine.freshData()),'admin'),error=>error.code==='EXISTS');
const product={name:'منتج اختبار',variant:'100 مل',packSize:12,unitCost:2500,publicPrice:5000,openingUnits:120,openingDate:'2026-11-01',expiry:''};
let nextId=0;
async function save(action){const current=await store.loadStock();await store.saveStock(current.version,action,'test-'+(++nextId),'admin');return (await store.loadStock()).state;}
let data=await save({type:'product',payload:product});
const productId=data.products[0].id;
data=await save({type:'category',payload:{name:'صيدليات',discountPercent:20}});
const categoryId=data.categories[0].id;
const movement={productId,kind:'out',date:'2026-11-02',packSize:12,enteredCases:2,enteredSingles:3,units:27,note:'اختبار',categoryId};
data=await save({type:'movement',payload:movement});
assert.equal(engine.project(data).get(productId).units,93);
assert.deepEqual(engine.splitUnits(93,12),{cases:7,singles:9});
assert.equal(data.movements[0].sale.unitSalePrice,4000);
assert.equal(engine.profitReport(data).profit,40500);
assert.equal(engine.profitReport(data).revenue,108000);
assert.equal(engine.profitReport(data).cost,67500);
assert.equal(engine.profitReport(data,'2026-12-01').profit,0);
const savedMovement=structuredClone(data.movements[0]);
data=await save({type:'product',payload:{...data.products[0],unitCost:3000,publicPrice:6000}});
assert.deepEqual(data.movements[0],savedMovement,'Product prices must not rewrite historical profits');
data=await save({type:'movement',payload:{...movement,id:savedMovement.id,enteredSingles:4,units:28}});
assert.equal(data.movements[0].sale.unitSalePrice,4000,'Editing quantity preserves historical unit price');
data=await save({type:'movement',payload:{...movement,id:savedMovement.id,reprice:true}});
assert.equal(data.movements[0].sale.unitSalePrice,4800,'Explicit reprice uses current product prices');
const before=await store.loadStock();
await assert.rejects(store.saveStock(before.version,{type:'movement',payload:{...movement,enteredCases:100,enteredSingles:0,units:1200}},'invalid','admin'));
assert.deepEqual(await store.loadStock(),before,'Rejected movement must leave all records and version unchanged');
await assert.rejects(store.saveStock(before.version-1,{type:'product-delete',payload:{id:productId}},'stale','admin'),error=>error.code==='CONFLICT');
loseNextWrite=true;
await assert.rejects(store.saveStock(before.version,{type:'movement',payload:{...movement,kind:'in',categoryId:''}},'lost-response','admin'));
const afterLoss=await store.loadStock();
assert.equal(afterLoss.state.movements.length,2);
assert.deepEqual(await store.saveStock(before.version,{type:'movement',payload:{...movement,kind:'in',categoryId:''}},'lost-response','admin'),{reload:true});
assert.deepEqual(await store.loadStock(),afterLoss,'Retrying the same write ID must not duplicate movements');
const restore=engine.freshData();
await store.saveStock(afterLoss.version,undefined,'restore','admin',JSON.stringify(restore));
const restored=await store.loadStock();
assert.equal(restored.id,original.id,'Restore preserves cloud workspace identity');
assert.equal(restored.state.id,original.id);
assert.equal(restored.version,afterLoss.version+1);
assert.equal(restored.state.products.length,0);
// A malformed triggered write rolls back metadata, record deletion and audit log.
const snapshot=JSON.stringify(await store.loadStock());
assert.throws(()=>db.prepare('UPDATE kab_stock_workspace SET version=version+1,write_id=?,delta_json=? WHERE singleton=1').run('broken',JSON.stringify({remove:[[...records.encodeState(restored.state).keys()][0]],upsert:[{key:'bad',kind:'products',position:0,payload:'invalid JSON',array:1}],inverse:{upsert:[],remove:[]}})));
assert.equal(JSON.stringify(await store.loadStock()),snapshot);
assert.equal(db.prepare("SELECT COUNT(*) n FROM kab_stock_commits WHERE write_id='broken'").get().n,0);
assert.equal(db.prepare('SELECT payload FROM kab_finance_records').get().payload,'finance untouched');
// Exact portable import/export, including order and unknown future fields.
const packet=engine.parsePacket(JSON.stringify(data));
assert.deepEqual(JSON.parse(JSON.stringify(records.decodeState([...records.encodeState(packet.state).values()]))),JSON.parse(JSON.stringify(data)));
// Access stays under website admin authentication, plus optional narrower allowlist.
let admin=null;
const auth=moduleFrom('lib/stock/auth.ts',{'@/lib/admin-auth':{getAdminFromRequest:async()=>admin},'./types':types});
await assert.rejects(auth.requireStockAdmin(new Request('https://example.test')),error=>error.code==='AUTH');
admin={id:'admin',email:'allowed@example.test'};process.env.STOCK_ADMIN_EMAILS='other@example.test';
await assert.rejects(auth.requireStockAdmin(new Request('https://example.test')),error=>error.code==='AUTH');
process.env.STOCK_ADMIN_EMAILS='allowed@example.test';await auth.requireStockAdmin(new Request('https://example.test'));delete process.env.STOCK_ADMIN_EMAILS;
// A configured Finance database is rejected before sending any Cloudflare query.
const cloud=moduleFrom('lib/stock/cloudflare.ts',{'./types':types});
process.env.CLOUDFLARE_STOCK_ACCOUNT_ID='a'.repeat(32);process.env.CLOUDFLARE_STOCK_D1_DATABASE_ID='00000000-0000-0000-0000-000000000001';process.env.CLOUDFLARE_STOCK_API_TOKEN='test-only';process.env.CLOUDFLARE_D1_DATABASE_ID=process.env.CLOUDFLARE_STOCK_D1_DATABASE_ID;
await assert.rejects(cloud.queryD1('SELECT 1'),error=>error.code==='ISOLATION');
for(const key of ['CLOUDFLARE_STOCK_ACCOUNT_ID','CLOUDFLARE_STOCK_D1_DATABASE_ID','CLOUDFLARE_STOCK_API_TOKEN','CLOUDFLARE_D1_DATABASE_ID'])delete process.env[key];
// Exercise the actual generated browser app through its postMessage transport.
const html=JSON.parse(read('lib/stock/ui.json')).html;
assert.ok(!/showDirectoryPicker|createWritable|localStorage|CLOUDFLARE_STOCK_API_TOKEN/.test(html));
const elements=new Map();
const element=id=>elements.get(id)||elements.set(id,{innerHTML:'',textContent:'',hidden:false,open:false,close(){this.open=false;},addEventListener(){}}).get(id);
const listeners={};let delivery=0;
const parent={postMessage:async request=>{
 try{
  let result;
  if(request.method==='GET')result=await store.stockRecordsPage(request.body?.version??null,request.body?.after||'');
  else if(request.body.operation==='action')result=await store.saveStock(request.body.version,request.body.action,request.body.requestId,'browser-admin');
  else throw Error('Unexpected RPC');
  delivery++;listeners.message({source:parent,data:{type:'kab-stock-result',id:request.id,result}});
 }catch(error){listeners.message({source:parent,data:{type:'kab-stock-result',id:request.id,error:error.message,code:error.code}});}
}};
let confirmChoice=true;
const createDialog=()=>{const nodes={};return {setAttribute(){},querySelector:key=>nodes[key] ||= {},addEventListener(){},close(){},remove(){},showModal(){queueMicrotask(()=>nodes[confirmChoice?'[data-confirm-yes]':'[data-confirm-no]'].onclick());}};};
const context=vm.createContext({console,Intl,Date,Map,Set,Blob,URL,crypto:globalThis.crypto,structuredClone,setTimeout,clearTimeout,parent,window:{addEventListener:(name,handler)=>{listeners[name]=handler;}},document:{body:{append(){}},createElement:createDialog,getElementById:element,querySelectorAll:()=>[],addEventListener(){}},confirm:()=>true});
vm.runInContext(html.split('<script>')[1].split('</script>')[0],context);
for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));
assert.equal(vm.runInContext('state.version',context),restored.version);
context.testProduct=product;
await vm.runInContext("saveAction({type:'product',payload:testProduct})",context);
assert.equal(vm.runInContext('state.products.length',context),1);
assert.equal(vm.runInContext('state.version',context),restored.version+1);
assert.equal((await store.loadStock()).state.products.length,1);
assert.ok(delivery>=2);
assert.ok(elements.get('main').innerHTML.includes('منتج اختبار'));
confirmChoice=false;await vm.runInContext('removeRecord("delete-product",state.products[0].id)',context);
assert.equal((await store.loadStock()).state.products.length,1,'Cancel must not delete');
confirmChoice=true;await vm.runInContext('removeRecord("delete-product",state.products[0].id)',context);
assert.equal((await store.loadStock()).state.products.length,0,'Custom confirmation must allow intended deletion');
// Route-level authentication, origin and input checks use the real handler.
const route=moduleFrom('app/api/admin/stock/route.ts',{'@/lib/stock/auth':auth,'@/lib/stock/types':types,'@/lib/stock/store':store});
const request=(body,origin='https://example.test')=>new Request('https://example.test/api/admin/stock',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
admin=null;
assert.equal((await route.GET(new Request('https://example.test/api/admin/stock?mode=status'))).status,403);
assert.equal((await route.POST(request({operation:'setup'}))).status,403);
admin={id:'admin',email:'allowed@example.test'};
assert.equal((await route.POST(request(null))).status,400);
assert.equal((await route.POST(request({operation:'setup'},'https://other.test'))).status,403);
assert.equal((await route.POST(request({operation:'action',version:0,action:{type:'product'},requestId:'bad'}))).status,400);
assert.equal((await route.GET(new Request('https://example.test/api/admin/stock?mode=records&version=1.2'))).status,400);
const bothVersion=(await store.loadStock()).version;
const race=await Promise.allSettled(['first','second'].map(name=>store.saveStock(bothVersion,{type:'product',payload:{...product,name}},crypto.randomUUID(),'admin')));
assert.equal(race.filter(r=>r.status==='fulfilled').length,1,'Only one concurrent edit may commit');
assert.equal(race.find(r=>r.status==='rejected').reason.code,'CONFLICT');
assert.equal((await store.loadStock()).state.products.length,1);
const batch=engine.freshData();
batch.products=Array.from({length:205},(_,i)=>({...product,id:crypto.randomUUID(),name:'product '+i}));
await store.saveStock((await store.loadStock()).version,undefined,crypto.randomUUID(),'admin',JSON.stringify(batch));
const firstPage=await store.stockRecordsPage(null,'');
assert.equal(firstPage.rows.length,200);assert.ok(firstPage.cursor);
const secondPage=await store.stockRecordsPage(firstPage.meta.version,firstPage.cursor);
assert.ok(secondPage.rows.length>0);assert.equal(secondPage.cursor,null);
const combined=[...firstPage.rows,...secondPage.rows];
assert.equal(new Set(combined.map(r=>r.key)).size,combined.length);
assert.deepEqual(JSON.parse(JSON.stringify(records.decodeState(combined))),JSON.parse(JSON.stringify((await store.loadStock()).state)));
await store.saveStock(firstPage.meta.version,{type:'category',payload:{name:'new category',discountPercent:10}},crypto.randomUUID(),'admin');
await assert.rejects(store.stockRecordsPage(firstPage.meta.version,firstPage.cursor),error=>error.code==='LOAD_CONFLICT');
const beforeSize=await store.loadStock();
const oversized={...engine.freshData(),extra:'x'.repeat(2_000_000)};
await assert.rejects(store.saveStock(beforeSize.version,undefined,crypto.randomUUID(),'admin',JSON.stringify(oversized)),error=>error.code==='SIZE');
assert.deepEqual(await store.loadStock(),beforeSize,'Oversized import must not partially replace data');
console.log('PASS Stock: portable import/export, stock quantities, negative-stock rejection, exact profits, historical pricing, restore, atomic rollback, concurrency, lost-response idempotency, admin access, DB isolation and generated browser transport.');
db.close();
