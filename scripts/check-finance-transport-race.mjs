import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {applyAction,emptyState,projectState,validateState} from '../lib/finance/engine.mjs';
import {encodeState,decodeState,stateDelta} from '../lib/finance/records.mjs';
const adapter=fs.readFileSync(new URL('../lib/finance/online-ui.js.txt',import.meta.url),'utf8');
const source=adapter.slice(adapter.indexOf('function kabCloudTransport('),adapter.indexOf('\nfunction fS('));
const actor='transport-test';let state=emptyState(actor);
const act=(type,payload)=>{state=applyAction(state,{type,payload},actor);};
act('party',{name:'Test pharmacy',kind:'customer',area:'Test'});
act('product',{name:'Test product',code:'RACE',kind:'finished',unit:'piece',price:1000,publicPrice:2000,min:0,active:true});
const party=state.parties[0].id,product=state.products[0].id;
act('document',{kind:'party_opening',date:'2026-12-01',party,total:1000,reverse:false});
act('document',{kind:'sale',salesWorkflow:true,date:'2026-12-05',party,method:'credit',discount:0,lines:[{product,qty:5,price:1000,publicPrice:2000,bonus:0}]});
const invoice=state.docs.at(-1).id;
let stored={format:'kab-finance-local',id:'test-workspace',actor,version:1,state},delayRead=false,releaseRead;
const meta=()=>({packet_id:stored.id,owner:stored.actor,version:stored.version});
function commit(action){const before=stored.state,next=applyAction(before,action,actor);stored={...stored,version:stored.version+1,state:next};return {meta:meta(),changes:stateDelta(encodeState(before),encodeState(next))};}
const api=async(method,body,mode)=>{
 if(method==='GET'&&mode==='records'){
  const reply={meta:meta(),rows:[...encodeState(stored.state).values()],cursor:null};
  if(delayRead){delayRead=false;return new Promise(resolve=>{releaseRead=()=>resolve(reply);});}
  return reply;
 }
 if(method==='POST'){assert.equal(body.version,stored.version);return commit(body.action);}
 if(method==='GET'&&mode==='status')return {workspace:{version:stored.version}};
 throw Error('Unexpected test request');
};
const factory=vm.runInNewContext('('+source+')',{kabRpc:api,crypto,decodeState,gd:validateState,Map,JSON,Error,kabDownload:()=>{},document:{hidden:false},window:{dispatchEvent:()=>{}},Event});
const transport=factory(()=>{});
function debt(packet){const a=projectState(packet.state).parties.get(party);return a.opening+a.bills.reduce((sum,b)=>sum+b.remaining,0)-a.wallet.reduce((sum,l)=>sum+l.amount,0);}
assert.equal(debt(await transport.load()),6000);
// A slow refresh takes its snapshot before a payment, but returns after it.
delayRead=true;const olderRefresh=transport.load();assert.equal(typeof releaseRead,'function');
const paid=await transport.save(1,{type:'document',payload:{kind:'receipt',salesWorkflow:true,date:'2026-12-05',party,invoice,method:'cash',total:1500}});
assert.equal(paid.version,2);assert.equal(debt(paid),4500);
releaseRead();const afterRefresh=await olderRefresh;
assert.equal(afterRefresh.version,2,'A late refresh must never roll back a confirmed saved revision');
assert.equal(debt(afterRefresh),4500,'The confirmed payment must stay in the displayed balance');
// A subsequent incremental save must start from the retained latest records.
const sale=stored.state.docs.find(doc=>doc.id===invoice);
const edited=await transport.save(2,{type:'document_edit',payload:{id:invoice,reason:'Race regression',document:{...sale.source,lines:[{product,qty:6,price:1000,publicPrice:2000,bonus:0,sourceIndex:0}]}}});
assert.equal(edited.version,3);assert.equal(debt(edited),5500);
// Two overlapping refreshes can finish in reverse order, including an external save.
delayRead=true;const first=transport.load();
const receipt=stored.state.docs.find(doc=>doc.kind==='receipt');
commit({type:'document_edit',payload:{id:receipt.id,reason:'Other admin',document:{...receipt.source,total:2000}}});
const newer=await transport.load();assert.equal(newer.version,4);assert.equal(debt(newer),5000);
releaseRead();const older=await first;assert.equal(older.version,4);assert.equal(debt(older),5000);
console.log('PASS: delayed refresh after confirmed payment, subsequent invoice edit, reversed concurrent refreshes and external payment edit retain the newest revision and correct balance.');
