import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {applyAction,emptyState,projectState,validateState} from '../lib/finance/engine.mjs';
import {encodeState,decodeState} from '../lib/finance/records.mjs';
const actor='benchmark-admin';
let seed=emptyState(actor);
const action=(type,payload)=>{seed=applyAction(seed,{type,payload},actor);};
action('product',{name:'Benchmark product',code:'PERF',kind:'finished',unit:'piece',price:1000,publicPrice:2000,min:0,active:true});
action('party',{name:'Benchmark pharmacy',kind:'customer',phone:'',area:'Test'});
const party=seed.parties[0].id,product=seed.products[0].id;
action('document',{kind:'sale',salesWorkflow:true,date:'2026-12-05',party,method:'credit',includePreviousBalance:true,discount:0,lines:[{product,qty:5,price:1000,publicPrice:2000,bonus:0}]});
const sale=seed.docs.at(-1);
action('document',{kind:'sale_return',salesWorkflow:true,date:'2026-12-05',original:sale.id,lines:[{index:0,qty:2,bonus:0}]});
const returned=seed.docs.at(-1);
action('document',{kind:'receipt',salesWorkflow:true,date:'2026-12-05',party,invoice:sale.id,method:'cash',total:1500});
const receipt=seed.docs.at(-1);
// Scale valid real-engine document fixtures. Do not time fixture creation or
// server writes: this measures local projection, separately from network latency.
const state={...seed,history:[],audit:[],docs:[],parties:Array.from({length:200},(_,i)=>({...seed.parties[0],id:'party-'+i,name:'Pharmacy '+i}))};
const expected=new Map(state.parties.map(p=>[p.id,0]));
function copy(template,id,owner,invoice){
 const doc=structuredClone(template);doc.id=id;doc.number=id;doc.party=structuredClone(owner);
 doc.createdAt='2026-12-05T00:00:00.000Z';doc.createdOrder=state.docs.length+1;
 doc.source={...doc.source,id,party:owner.id,createdOrder:doc.createdOrder};
 doc.entries=doc.entries.map(e=>({...e,party:e.party?owner.id:''}));
 if(invoice){if(doc.kind==='sale_return'){doc.original=invoice;doc.source.original=invoice;}else{doc.invoice=invoice;doc.source.invoice=invoice;}}
 return doc;
}
for(let i=0;i<1000;i++){
 const owner=state.parties[i%200],saleId='KAB-'+String(i+1).padStart(6,'0');
 state.docs.push(copy(sale,saleId,owner));expected.set(owner.id,expected.get(owner.id)+5000);
 if(i%2===0){state.docs.push(copy(returned,'DOC-'+i,owner,saleId));expected.set(owner.id,expected.get(owner.id)-2000);}
 state.docs.push(copy(receipt,'REC-'+i,owner,saleId));expected.set(owner.id,expected.get(owner.id)-1500);
}
validateState(state);
const times=[];
for(let i=0;i<5;i++){
 const before=performance.now(),projection=projectState(state);times.push(performance.now()-before);
 assert.equal(projection.bills.size,1000);
 for(const [id,customer] of projection.parties){
  const net=customer.opening+customer.bills.reduce((n,b)=>n+b.remaining,0)-customer.wallet.reduce((n,l)=>n+l.amount,0);
  assert.equal(net,expected.get(id),'Large-state projection must match independent input arithmetic');
 }
}
assert.deepEqual(JSON.parse(JSON.stringify(decodeState([...encodeState(state).values()]))),JSON.parse(JSON.stringify(state)),'Large state survives storage round-trip');
console.log('PASS: 200 pharmacies / 1,000 sales / 500 returns / 1,000 receipts, all balances match independent arithmetic and storage round-trip.');
console.log('BENCH local: 2,500-document projection median '+times.sort((a,b)=>a-b)[2].toFixed(1)+' ms; excludes browser rendering, server writes and Cloudflare/network latency.');
