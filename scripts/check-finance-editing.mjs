import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as server from '../lib/finance/engine.mjs';
import {encodeState,decodeState} from '../lib/finance/records.mjs';
const html=fs.readFileSync(new URL('../lib/finance/portable-template.html',import.meta.url),'utf8');
const client=vm.createContext({crypto:globalThis.crypto,structuredClone,Date,Intl,console,TextEncoder,TextDecoder,an:()=>new Date().toISOString().slice(0,10)});
const start=html.indexOf('var Ht='),end=html.indexOf('const kabH =',start);
assert.ok(start>=0&&end>start);
const legacyEnd=html.indexOf('var o=at(',start);
const workflowStart=html.indexOf('const kabStatusLabels',legacyEnd);
assert.ok(legacyEnd>start&&workflowStart>legacyEnd);
const script=html.slice(html.indexOf('<script>')+8,html.lastIndexOf('</script>'));
const ast=ts.createSourceFile('finance.js',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
let validator='';
function findValidator(node){if(ts.isFunctionDeclaration(node)&&node.name?.text==='kabLegacyValidate')validator=node.getText(ast);ts.forEachChild(node,findValidator);}
findValidator(ast);assert.ok(validator);
const constantsStart=html.indexOf('var tn=');const constants=html.slice(constantsStart,html.indexOf(';',constantsStart)+1);
vm.runInContext(constants+html.slice(start,legacyEnd)+validator+html.slice(workflowStart,end)+'\nglobalThis.api={applyAction:Qi,emptyState:aL,projectState:kabProject,validateState:gd};',client);
// Check the actual invoice DOM builder as well as ledger data, without using
// customer data or a signed-in browser session.
class PrintNode {
 constructor(tag,text=''){this.tag=tag;this.value=text;this.children=[];this.className='';}
 set textContent(value){this.value=String(value);this.children=[];}
 get textContent(){return this.value+this.children.map(child=>child.textContent).join(' ');}
 append(...children){this.children.push(...children);}
 createTHead(){const node=new PrintNode('thead');this.append(node);return node;}
 createTBody(){const node=new PrintNode('tbody');this.append(node);return node;}
 insertRow(){const node=new PrintNode('tr');this.append(node);return node;}
 insertCell(){const node=new PrintNode('td');this.append(node);return node;}
}
const print=vm.createContext({document:{createElement:tag=>new PrintNode(tag),createTextNode:text=>new PrintNode('#text',String(text))},Map,
 kabFmt:value=>new Intl.NumberFormat('en-US').format(value),kabDisplayDate:value=>value});
const printStart=html.indexOf('function kabPrintNode('),printEnd=html.indexOf('function kabClearPrint(',printStart);
vm.runInContext(html.slice(printStart,printEnd),print);
function walk(node){return [node,...node.children.flatMap(walk)];}
const actor='test-admin';
for(const [runtime,api] of [['server',server],['client',client.api]]) {
 const {applyAction,emptyState,projectState,validateState}=api;
 const act=(state,type,payload)=>{const original=JSON.stringify(state);const next=applyAction(state,{type,payload},actor);assert.equal(JSON.stringify(state),original,'Actions must not mutate the input snapshot');validateState(next);reconcile(next);return next;};
 function setup(){let state=emptyState(actor);for(const [name,price] of [['A',1000],['B',2000]])state=act(state,'product',{name,code:name,kind:'finished',unit:'piece',price,publicPrice:price*2,min:0,active:true});return act(state,'party',{name:'Test pharmacy',kind:'customer',phone:'',area:'Test'});}
 function reconcile(state){const p=projectState(state);for(const [id,a] of p.parties){const balance=a.opening+a.bills.reduce((n,b)=>n+b.remaining,0)-a.wallet.reduce((n,l)=>n+l.amount,0);const ledger=state.docs.flatMap(d=>d.entries).filter(e=>e.account==='1200'&&e.party===id).reduce((n,e)=>n+e.debit-e.credit,0);assert.equal(balance,ledger,'Every projected pharmacy balance must match the ledger');}return p;}
 function balance(state){const a=reconcile(state).parties.get(state.parties[0].id);return a?a.opening+a.bills.reduce((n,b)=>n+b.remaining,0)-a.wallet.reduce((n,l)=>n+l.amount,0):0;}
 const sale=(state,qty=5)=>({kind:'sale',date:'2026-12-02',salesWorkflow:true,party:state.parties[0].id,method:'credit',includePreviousBalance:true,discount:0,lines:[{product:state.products[0].id,qty,price:1000,publicPrice:2000,bonus:0,sourceIndex:0}]});
 const edit=(state,id,document,extra={})=>act(state,'document_edit',{id,reason:'Regression test',document,...extra});
 function invoicePayload(doc){const payload={...doc.source};delete payload.createdOrder;return {...payload,lines:doc.lines.map((line,index)=>({product:line.product,qty:line.qty,bonus:line.bonus||0,price:line.price,publicPrice:line.publicPrice,sourceIndex:index}))};}
 // User's example: debt 1000, return 2000, customer pays 1500 => credit 2500.
 let state=setup();const party=state.parties[0].id,product=state.products[0].id;
 state=act(state,'document',{kind:'party_opening',date:'2026-12-01',party,total:1000,reverse:false});
 state=act(state,'document',{kind:'sale_return',salesWorkflow:true,date:'2026-12-02',party,lines:[{product,qty:2,price:1000,publicPrice:2000}]});
 const independent=structuredClone(state.docs.at(-1));assert.equal(balance(state),-1000);
 state=act(state,'document',{kind:'receipt',salesWorkflow:true,date:'2026-12-03',party,method:'cash',total:1500});
 const receiptId=state.docs.at(-1).id;
 assert.equal(balance(state),-2500);
 assert.equal(state.docs.find(d=>d.id===independent.id).total,2000);
 for(const total of [1600,1500,2000,1500]){
  const receipt=state.docs.find(d=>d.id===receiptId);
  state=edit(state,receiptId,{...receipt.source,total});
  assert.equal(balance(state),1000-2000-total);
  assert.equal(state.docs.find(d=>d.id===independent.id).total,2000,'Receipt edits must retain the return');
 }
 state=act(state,'document_delete',{id:receiptId,reason:'Regression test'});assert.equal(balance(state),-1000);
 state=act(state,'document_restore',{id:receiptId,reason:'Regression test'});assert.equal(balance(state),-2500);
 state=act(state,'document_delete',{id:independent.id,reason:'Regression test'});assert.equal(balance(state),-500);
 state=act(state,'document_restore',{id:independent.id,reason:'Regression test'});assert.equal(balance(state),-2500);
 // Prior debt, a linked return, a payment, and repeated invoice modifications.
 state=setup();const p=state.parties[0].id;
 state=act(state,'document',{kind:'party_opening',date:'2026-12-01',party:p,total:1000,reverse:false});
 state=act(state,'document',sale(state));const invoiceId=state.docs.at(-1).id;
 state=act(state,'document',{kind:'sale_return',salesWorkflow:true,date:'2026-12-03',original:invoiceId,lines:[{index:0,qty:2,bonus:0}]});
 const linked=structuredClone(state.docs.at(-1));
 state=act(state,'document',{kind:'receipt',salesWorkflow:true,date:'2026-12-04',party:p,invoice:invoiceId,method:'cash',total:1500});
 const paymentId=state.docs.at(-1).id;
 assert.equal(balance(state),2500);
 const amended=invoicePayload(state.docs.find(d=>d.id===invoiceId));amended.lines.unshift({product:state.products[1].id,qty:1,bonus:0,price:2000,publicPrice:4000});
 state=edit(state,invoiceId,amended);
 assert.equal(balance(state),4500);
 let returned=state.docs.find(d=>d.id===linked.id);
 assert.equal(returned.lines[0].product,linked.lines[0].product,'Return must stay with its product after inserting an earlier row');
 assert.equal(returned.lines[0].originalIndex,1);
 assert.equal(returned.total,2000,'Saved return amount must not be recomputed');
 assert.ok(reconcile(state).bills.get(invoiceId).returns.some(r=>r.id===linked.id));
 const prices=invoicePayload(state.docs.find(d=>d.id===invoiceId));prices.lines.find(l=>l.product===linked.lines[0].product).price=1200;
 state=edit(state,invoiceId,prices);
 assert.equal(state.docs.find(d=>d.id===linked.id).total,2000,'Changing invoice prices must retain the saved return value');
 assert.equal(balance(state),5500);
 for(let i=0;i<30;i++){
  const payload=invoicePayload(state.docs.find(d=>d.id===invoiceId));
  if(i%2)payload.lines.reverse();
  payload.note='Edit '+i;
  state=edit(state,invoiceId,payload);
  const result=state.docs.find(d=>d.id===linked.id);
  assert.equal(result.id,linked.id);assert.equal(result.number,linked.number);assert.equal(result.total,2000);
  assert.equal(result.lines[0].product,linked.lines[0].product);
  assert.equal(balance(state),5500);
  assert.equal(state.docs.find(d=>d.id===paymentId).total,1500);
 }
 const printed=print.kabInvoicePaper(state.docs.find(d=>d.id===invoiceId),reconcile(state).bills.get(invoiceId));
 const returnSection=walk(printed).find(node=>node.className==='k5-paper-returns');
 assert.ok(returnSection,'Invoice output must contain the return section after repeated edits');
 assert.ok(returnSection.textContent.includes(linked.number));
 const returnBody=walk(returnSection).find(node=>node.tag==='tbody');
 assert.equal(returnBody.children[0].children[0].textContent,linked.lines[0].name);
 assert.equal(returnBody.children[0].children[1].textContent,'2');
 assert.equal(returnBody.children[0].children[4].textContent,'2,000');
 const removeReturned=invoicePayload(state.docs.find(d=>d.id===invoiceId));removeReturned.lines=removeReturned.lines.filter(l=>l.product!==linked.lines[0].product);
 const snapshot=JSON.stringify(state);assert.throws(()=>edit(state,invoiceId,removeReturned));assert.equal(JSON.stringify(state),snapshot);
 // Intentionally editing a return remains available and recalculates its balance.
 const currentReturn=state.docs.find(d=>d.id===linked.id);
 state=edit(state,linked.id,{...currentReturn.source,lines:currentReturn.source.lines.map(l=>({...l,returnTotal:1800}))});
 assert.equal(state.docs.find(d=>d.id===linked.id).total,1800);assert.equal(balance(state),5700);
 // Duplicate product rows with different prices must remain distinguishable.
 state=setup();const two=sale(state);two.lines.push({...two.lines[0],sourceIndex:1,price:1500,publicPrice:3000});
 state=act(state,'document',two);const duplicateInvoice=state.docs.at(-1).id;
 state=act(state,'document',{kind:'sale_return',salesWorkflow:true,date:'2026-12-03',original:duplicateInvoice,lines:[{index:1,qty:1,bonus:0}]});
 const secondRowReturn=state.docs.at(-1).id;
 const duplicateSwap=invoicePayload(state.docs.find(d=>d.id===duplicateInvoice));duplicateSwap.lines.reverse();
 state=edit(state,duplicateInvoice,duplicateSwap);
 assert.equal(state.docs.find(d=>d.id===secondRowReturn).lines[0].originalIndex,0);
 assert.equal(state.docs.find(d=>d.id===secondRowReturn).total,1500);
 const deletion=invoicePayload(state.docs.find(d=>d.id===duplicateInvoice));deletion.lines=deletion.lines.filter(l=>l.sourceIndex!==0);
 assert.throws(()=>edit(state,duplicateInvoice,deletion),'A different row of the same product must not take over a removed returned row');
 // The full return must survive a receipt added in the same atomic edit.
 const pay=invoicePayload(state.docs.find(d=>d.id===duplicateInvoice));
 state=edit(state,duplicateInvoice,pay,{receipt:{date:'2026-12-04',method:'cash',total:500}});
 assert.equal(state.docs.find(d=>d.id===secondRowReturn).total,1500);
 assert.equal(reconcile(state).bills.get(duplicateInvoice).cashPaid,500);
 // Equal timestamps and later backdated balances exposed a replay-order bug:
 // a freshly built edit payload does not carry createdOrder from the UI.
 for(const missingOrder of [false,true]){
  let ordered=setup();const owner=ordered.parties[0].id;
  ordered=act(ordered,'document',{...sale(ordered),date:'2026-12-05'});const id=ordered.docs.at(-1).id;
  ordered=act(ordered,'document',{kind:'sale_return',salesWorkflow:true,date:'2026-12-05',original:id,lines:[{index:0,qty:2,bonus:0}]});
  const returnId=ordered.docs.at(-1).id;
  for(const d of ordered.docs){d.createdAt='2026-12-05T08:00:00.000Z';if(missingOrder){delete d.createdOrder;delete d.source.createdOrder;}}
  ordered=act(ordered,'document',{kind:'party_opening',date:'2026-12-01',party:owner,total:1000,reverse:false});
  const beforeBill=reconcile(ordered).bills.get(id);
  ordered=edit(ordered,id,{...invoicePayload(ordered.docs.find(d=>d.id===id)),note:'edit after a backdated balance'});
  const afterBill=reconcile(ordered).bills.get(id);
  assert.equal(afterBill.returned,beforeBill.returned);assert.equal(afterBill.returned,2000);
  assert.ok(afterBill.returns.some(d=>d.id===returnId));assert.equal(balance(ordered),4000);
  const target=ordered.docs.find(d=>d.id===id);const originalOrder=target.createdOrder;
  // Simulate the persisted output of an older buggy edit, retaining its audit snapshot.
  target.createdOrder=999;target.source.createdOrder=999;
  const saved=JSON.stringify(ordered);
  assert.equal(reconcile(ordered).bills.get(id).returned,2000,'Read-only projection recovers original order from recorded history');
  assert.equal(JSON.stringify(ordered),saved,'Displaying an old invoice must not mutate stored data');
  ordered=edit(ordered,id,invoicePayload(target));
  assert.equal(ordered.docs.find(d=>d.id===id).createdOrder,originalOrder);
  assert.equal(balance(ordered),4000);
 }
 // An independent return must stay in the prior-balance breakdown when edited.
 let priorReturn=setup();const customer=priorReturn.parties[0].id;
 priorReturn=act(priorReturn,'document',{kind:'sale_return',salesWorkflow:true,date:'2026-12-05',party:customer,lines:[{product:priorReturn.products[0].id,qty:2,price:1000,publicPrice:2000}]});
 const priorReturnId=priorReturn.docs.at(-1).id;
 priorReturn=act(priorReturn,'document',{...sale(priorReturn),date:'2026-12-05'});const priorSaleId=priorReturn.docs.at(-1).id;
 for(const d of priorReturn.docs)d.createdAt='2026-12-05T08:00:00.000Z';
 priorReturn=act(priorReturn,'document',{kind:'party_opening',date:'2026-12-01',party:customer,total:1000,reverse:false});
 const returnEdit={...priorReturn.docs.find(d=>d.id===priorReturnId).source,note:'same return'};delete returnEdit.createdOrder;
 priorReturn=edit(priorReturn,priorReturnId,returnEdit);
 let priorBill=reconcile(priorReturn).bills.get(priorSaleId);
 assert.equal(priorBill.previousBalance,-1000);
 assert.equal(priorBill.previousReturnCredits.reduce((n,l)=>n+l.amount,0),2000);
 assert.ok(priorBill.allocations.some(l=>l.returnDocument?.id===priorReturnId));
 assert.equal(balance(priorReturn),4000);
 const summaryPaper=print.kabInvoicePaper(priorBill.doc,priorBill);
 const section=walk(summaryPaper).find(n=>n.className==='k5-paper-returns');
 assert.equal(walk(section).filter(n=>n.className==='k5-paper-return-ref').length,1,'Prior snapshot and allocation must not print the return twice');
 // A standalone return created after the sale can be explicitly applied.
 // Subsequent edits and receipt changes must retain that application.
 let applied=setup();const appliedParty=applied.parties[0].id;
 applied=act(applied,'document',{...sale(applied),date:'2026-12-05'});const appliedSale=applied.docs.at(-1).id;
 applied=act(applied,'document',{kind:'sale_return',salesWorkflow:true,date:'2026-12-05',party:appliedParty,lines:[{product:applied.products[0].id,qty:2,price:1000,publicPrice:2000}]});
 const appliedReturn=applied.docs.at(-1).id;
 applied=act(applied,'document',{kind:'return_credit',date:'2026-12-05',party:appliedParty,invoice:appliedSale,total:2000});
 for(const d of applied.docs)d.createdAt='2026-12-05T08:00:00.000Z';
 applied=act(applied,'document',{kind:'party_opening',date:'2026-12-01',party:appliedParty,total:1000,reverse:false});
 applied=edit(applied,appliedSale,invoicePayload(applied.docs.find(d=>d.id===appliedSale)));
 assert.equal(reconcile(applied).bills.get(appliedSale).returnCreditApplied,2000);
 applied=act(applied,'document',{kind:'receipt',salesWorkflow:true,date:'2026-12-05',party:appliedParty,invoice:appliedSale,method:'cash',total:1500});
 const appliedBill=reconcile(applied).bills.get(appliedSale);
 assert.equal(appliedBill.returnCreditApplied,2000);assert.equal(balance(applied),2500);
 assert.ok(appliedBill.allocations.some(l=>l.returnDocument?.id===appliedReturn));
 assert.ok(walk(print.kabInvoicePaper(appliedBill.doc,appliedBill)).find(n=>n.className==='k5-paper-returns'));
 // A cash-paid invoice has no credit allocation, but its net prior balance still
 // includes the return. Its detail must be visible without another deduction.
 let cashSale=setup();const cashParty=cashSale.parties[0].id;
 cashSale=act(cashSale,'document',{kind:'sale_return',salesWorkflow:true,date:'2026-12-01',party:cashParty,lines:[{product:cashSale.products[0].id,qty:2,price:1000,publicPrice:2000}]});
 const cashReturnId=cashSale.docs.at(-1).id;
 cashSale=act(cashSale,'document',{...sale(cashSale),method:'cash',initialPaid:5000});const cashId=cashSale.docs.at(-1).id;
 const cashBill=reconcile(cashSale).bills.get(cashId);
 assert.equal(cashBill.previousBalance,-2000);assert.equal(cashBill.allocations.filter(l=>l.returnDocument).length,0);
 assert.equal(cashBill.previousReturnCredits[0].returnDocument.id,cashReturnId);
 const cashPaper=print.kabInvoicePaper(cashBill.doc,cashBill);
 assert.ok(walk(cashPaper).find(n=>n.className==='k5-paper-returns'),'Historical return details must not depend on current payment allocation');
 assert.equal(balance(cashSale),-2000);
 // Previous balance and independent return credit stay separate, including a
 // manual import made after the return. This reproduces the newly reported gap.
 function paperRow(paper,label){const totals=walk(paper).find(n=>n.className==='k5-paper-totals');return totals.children.find(n=>n.children[0]?.textContent===label)?.children[1]?.textContent;}
 function returnedPrior(bill){return bill.previousReturnCredits.reduce((sum,lot)=>sum+lot.amount,0);}
 for(const alreadyImported of [false,true]){
  let split=setup();const owner=split.parties[0].id,product=split.products[0].id;
  if(alreadyImported)split=act(split,'document',{kind:'party_opening',date:'2026-12-01',party:owner,total:905000,reverse:false});
  split=act(split,'document',{kind:'sale_return',salesWorkflow:true,date:'2026-12-02',party:owner,lines:[{product,qty:205,price:1000,publicPrice:2000}]});
  const returnId=split.docs.at(-1).id;
  const salePayload={...sale(split,1000),date:'2026-12-05'};
  split=act(split,'sale_with_separate_prior_balance',{document:salePayload,previousBalance:'905,000'});
  const saleId=split.docs.at(-1).id;
  let bill=reconcile(split).bills.get(saleId);
  assert.equal(bill.previousBalance,700000);assert.equal(returnedPrior(bill),205000);
  assert.equal(bill.previousBalance+returnedPrior(bill),905000);
  assert.equal(balance(split),1700000,'905000 + 1000000 - 205000, with one return deduction');
  assert.equal(split.docs.filter(d=>d.kind==='party_opening').length,1,'An existing correct opening must not be duplicated');
  if(!alreadyImported)assert.equal(split.docs.find(d=>d.kind==='party_opening').source.preserveReturnCredits,true);
  let paper=print.kabInvoicePaper(bill.doc,bill);
  assert.equal(paperRow(paper,'الرصيد السابق'),'905,000 ل.س');
  assert.equal(paperRow(paper,'رصيد المرتجعات'),'-205,000 ل.س');
  assert.equal(paperRow(paper,'المجموع الكلي'),'1,700,000 ل.س');
  assert.equal(walk(paper).filter(n=>n.className==='k5-paper-return-ref').length,1,'One visible return detail, without duplicating its snapshot and allocation');
  for(let n=0;n<3;n++){
   split=edit(split,saleId,{...invoicePayload(split.docs.find(d=>d.id===saleId)),note:'Separate balances '+n});
   bill=reconcile(split).bills.get(saleId);assert.equal(returnedPrior(bill),205000);assert.equal(balance(split),1700000);
  }
  const originalReturn=split.docs.find(d=>d.id===returnId);
  split=edit(split,returnId,{...originalReturn.source,lines:originalReturn.source.lines.map(line=>({...line,qty:200}))});
  bill=reconcile(split).bills.get(saleId);assert.equal(returnedPrior(bill),200000);assert.equal(bill.previousBalance,705000);assert.equal(balance(split),1705000);
  split=edit(split,returnId,{...split.docs.find(d=>d.id===returnId).source,lines:originalReturn.source.lines});
  bill=reconcile(split).bills.get(saleId);assert.equal(returnedPrior(bill),205000);assert.equal(bill.previousBalance,700000);assert.equal(balance(split),1700000);
  split=act(split,'document',{kind:'receipt',salesWorkflow:true,date:'2026-12-05',party:owner,invoice:saleId,method:'cash',total:150000});
  const paidId=split.docs.at(-1).id;assert.equal(balance(split),1550000);
  split=edit(split,paidId,{...split.docs.at(-1).source,total:200000});assert.equal(balance(split),1500000);
  bill=reconcile(split).bills.get(saleId);assert.equal(returnedPrior(bill),205000);
  split=act(split,'document_delete',{id:paidId,reason:'Regression'});assert.equal(balance(split),1700000);
  split=act(split,'document_delete',{id:saleId,reason:'Regression'});assert.equal(balance(split),700000);
  split=act(split,'document',salePayload);
  const recreated=split.docs.at(-1).id;bill=reconcile(split).bills.get(recreated);
  assert.equal(bill.previousBalance,700000);assert.equal(returnedPrior(bill),205000);assert.equal(balance(split),1700000);
  paper=print.kabInvoicePaper(bill.doc,bill);
  assert.ok(walk(paper).some(n=>n.className==='k5-paper-return-ref'&&n.textContent.includes(split.docs.find(d=>d.id===returnId).number)),'Return detail survives deleting and recreating the sale');
  split=act(split,'document',salePayload);bill=reconcile(split).bills.get(split.docs.at(-1).id);
  assert.equal(returnedPrior(bill),0,'Consumed return credit must not be deducted again on the next sale');
  assert.equal(bill.previousBalance,1700000);assert.equal(balance(split),2700000);
 }
 for(const prior of [-905000,-700000,0,700000]){
  let split=setup();const owner=split.parties[0].id;
  split=act(split,'document',{kind:'sale_return',salesWorkflow:true,date:'2026-12-02',party:owner,lines:[{product:split.products[0].id,qty:205,price:1000,publicPrice:2000}]});
  split=act(split,'sale_with_separate_prior_balance',{document:{...sale(split,1000),date:'2026-12-05'},previousBalance:String(prior)});
  const bill=reconcile(split).bills.get(split.docs.at(-1).id);
  assert.equal(bill.previousBalance,prior-205000);assert.equal(returnedPrior(bill),205000);
  assert.equal(balance(split),1000000+prior-205000);
  const paper=print.kabInvoicePaper(bill.doc,bill);
  assert.equal(paperRow(paper,'الرصيد السابق'),new Intl.NumberFormat('en-US').format(prior)+' ل.س');
  assert.equal(paperRow(paper,'رصيد المرتجعات'),'-205,000 ل.س');
 }
 // A return larger than one sale carries its unused portion forward, while
 // the full account follows prior debt + sales - one total return deduction.
 let carry=setup();const carryParty=carry.parties[0].id;
 carry=act(carry,'document',{kind:'sale_return',salesWorkflow:true,date:'2026-12-02',party:carryParty,lines:[{product:carry.products[0].id,qty:205,price:1000,publicPrice:2000}]});
 carry=act(carry,'sale_with_separate_prior_balance',{document:{...sale(carry,100),date:'2026-12-05'},previousBalance:'905000'});
 let carryBill=reconcile(carry).bills.get(carry.docs.at(-1).id);assert.equal(returnedPrior(carryBill),205000);assert.equal(balance(carry),800000);
 carry=act(carry,'document',{...sale(carry,100),date:'2026-12-05'});
 carryBill=reconcile(carry).bills.get(carry.docs.at(-1).id);assert.equal(returnedPrior(carryBill),105000);assert.equal(carryBill.previousBalance,800000);assert.equal(balance(carry),900000);
 carry=act(carry,'document',{...sale(carry,100),date:'2026-12-05'});
 carryBill=reconcile(carry).bills.get(carry.docs.at(-1).id);assert.equal(returnedPrior(carryBill),5000);assert.equal(balance(carry),1000000);
 // Several returns plus unrelated customer cash credit remain distinguishable.
 let split=setup();const splitParty=split.parties[0].id;
 for(const qty of [205,10])split=act(split,'document',{kind:'sale_return',salesWorkflow:true,date:'2026-12-02',party:splitParty,lines:[{product:split.products[0].id,qty,price:1000,publicPrice:2000}]});
 split=act(split,'document',{kind:'receipt',salesWorkflow:true,date:'2026-12-03',party:splitParty,method:'cash',total:50000});
 split=act(split,'sale_with_separate_prior_balance',{document:{...sale(split,1000),date:'2026-12-05'},previousBalance:'905000'});
 const splitBill=reconcile(split).bills.get(split.docs.at(-1).id);
 assert.equal(returnedPrior(splitBill),215000);assert.equal(splitBill.previousBalance,690000);assert.equal(balance(split),1690000);
 assert.equal(walk(print.kabInvoicePaper(splitBill.doc,splitBill)).filter(n=>n.className==='k5-paper-return-ref').length,2);
 const invalidSnapshot=JSON.stringify(split);
 assert.throws(()=>applyAction(split,{type:'sale_with_separate_prior_balance',payload:{document:{...sale(split),lines:[]},previousBalance:'1000000'}},actor));
 assert.equal(JSON.stringify(split),invalidSnapshot,'A failed combined save must not leave a partial prior-balance correction');
 assert.throws(()=>applyAction({...split,settings:{...split.settings,closedThrough:'2026-12-05'}},{type:'sale_with_separate_prior_balance',payload:{document:{...sale(split),date:'2026-12-05'},previousBalance:'1000000'}},actor));
 console.log('PASS '+runtime+': separate 905000 prior / 205000 return, manual import before or after return, signed credit/debt, zero, multiple returns and cash credit, one deduction, invoice/payment edits, delete/recreate, next invoice, print rows and balanced ledger.');
 // Independent arithmetic oracle across multiple pharmacies and repeated edits.
 // Expected balances are calculated from inputs, not from the engine's entries.
 let mixed=setup();
 for(let n=1;n<4;n++)mixed=act(mixed,'party',{name:'Pharmacy '+n,kind:'customer',phone:'',area:'Test'});
 const expected=new Map(mixed.parties.map((person,i)=>[person.id,i%2 ? -1000 : 1000]));
 for(const person of mixed.parties)mixed=act(mixed,'document',{kind:'party_opening',date:'2026-12-01',party:person.id,total:1000,reverse:expected.get(person.id)<0});
 function checkOracle(){
  const projected=reconcile(mixed);
  for(const person of mixed.parties){const a=projected.parties.get(person.id);const actual=a.opening+a.bills.reduce((n,b)=>n+b.remaining,0)-a.wallet.reduce((n,l)=>n+l.amount,0);
   assert.equal(actual,expected.get(person.id),'Mixed-operation balance must match independent arithmetic for '+person.name);}
  for(const d of mixed.docs){assert.equal(d.entries.reduce((n,e)=>n+e.debit-e.credit,0),0,'Each document must balance');}
 }
 for(let n=0;n<40;n++){
  const owner=mixed.parties[n%4].id,qty=3+n%5,price=1000+(n%3)*500,cash=n%5===0;
  mixed=act(mixed,'document',{...sale(mixed),party:owner,method:cash?'cash':'credit',date:'2026-12-05',lines:[{product:mixed.products[0].id,qty,price,publicPrice:price*2,bonus:0}]});
  const saleId=mixed.docs.at(-1).id;
  expected.set(owner,expected.get(owner)+(cash?0:qty*price));checkOracle();
  mixed=act(mixed,'document',{kind:'sale_return',salesWorkflow:true,date:'2026-12-05',original:saleId,lines:[{index:0,qty:1,bonus:0}]});
  expected.set(owner,expected.get(owner)-price);checkOracle();
  const amount=500+(n%3)*200;
  mixed=act(mixed,'document',{kind:'receipt',salesWorkflow:true,date:'2026-12-05',party:owner,method:n%2?'bank':'cash',total:amount});
  expected.set(owner,expected.get(owner)-amount);checkOracle();
  const id=mixed.docs.at(-1).id;
  mixed=edit(mixed,id,{...mixed.docs.at(-1).source,total:amount+100});
  expected.set(owner,expected.get(owner)-100);checkOracle();
  mixed=edit(mixed,saleId,{...invoicePayload(mixed.docs.find(d=>d.id===saleId)),note:'Repeated mixed edit '+n});checkOracle();
 }
 // Closed periods, invalid values and rejected edits must leave the source intact.
 const protectedState={...mixed,settings:{...mixed.settings,closedThrough:'2026-12-05'}};
 const protectedSnapshot=JSON.stringify(protectedState);
 const target=mixed.docs.find(d=>d.kind==='sale');
 assert.throws(()=>api.applyAction(protectedState,{type:'document_edit',payload:{id:target.id,reason:'closed',document:invoicePayload(target)}},actor));
 assert.equal(JSON.stringify(protectedState),protectedSnapshot);
 for(const total of [-1,'1,00','NaN',1000000000001]){
  const before=JSON.stringify(mixed);assert.throws(()=>api.applyAction(mixed,{type:'document',payload:{kind:'receipt',salesWorkflow:true,date:'2026-12-05',party:mixed.parties[0].id,method:'cash',total}},actor));
  assert.equal(JSON.stringify(mixed),before,'Rejected writes cannot partially change accounts');
 }
 console.log('PASS '+runtime+': 200 mixed sale/return/receipt/edit operations across 4 pharmacies, independent arithmetic after every operation, balanced documents, closed periods and immutable failed writes.');
 console.log('PASS '+runtime+': invoice print output retained, 1000 debt / 2000 return / 1500 receipt, payment edit-delete-restore, 30 invoice edits, stable return product/value, duplicate-row protection, historical-order recovery, prior-return visibility and ledger reconciliation.');
}
// Execute the actual Wi component with isolated hook caches. Repeated typing
// must reuse the chronological prior balance while changing date/party refreshes it.
let hookSlot=0,memoSlot=0,hookValues=[],memoValues=[];
client.Me={createElement:(type,props,...children)=>({type,props:{...props,children}}),Fragment:Symbol('fragment'),
 useState(initial){const index=hookSlot++;if(!(index in hookValues))hookValues[index]=initial;return [hookValues[index],value=>{hookValues[index]=typeof value==='function'?value(hookValues[index]):value;}];},
 useRef:value=>({current:value}),useEffect:()=>{},
 useMemo(factory,deps){const index=memoSlot++,previous=memoValues[index];if(previous&&previous.deps.length===deps.length&&deps.every((value,i)=>Object.is(value,previous.deps[i])))return previous.value;const value=factory();memoValues[index]={deps,value};return value;}};
vm.runInContext(html.slice(html.indexOf('const kabH ='),html.indexOf('function kabPrintNode(')),client);
let typedState=server.emptyState(actor);
for(const [type,payload] of [['product',{name:'Typing test',code:'TYPE',kind:'finished',unit:'piece',price:1000,publicPrice:2000,min:0,active:true}],['party',{name:'Typing pharmacy',kind:'customer',area:'Test'}]])typedState=server.applyAction(typedState,{type,payload},actor);
typedState=server.applyAction(typedState,{type:'document',payload:{kind:'party_opening',date:'2026-12-01',party:typedState.parties[0].id,total:1000,reverse:false}},actor);
hookValues[0]={state:typedState,actor,version:1};hookValues[5]='invoices';
hookValues[6]={type:'sale',doc:null,form:{date:'05/12/2026',party:typedState.parties[0].id,rep:'',distributor:'',paymentPreference:'',lines:[{product:typedState.products[0].id,qty:1,price:1000,publicPrice:2000,bonus:0}],discountMode:'amount',discountValue:'',includePreviousBalance:true,legacyBalance:'',legacyBalanceTouched:false,note:''}};
vm.runInContext('globalThis.projectCalls=0; const originalProjection=kabProject; kabProject=function(state){projectCalls++;return originalProjection(state);};',client);
function renderWi(){hookSlot=0;memoSlot=0;return client.Wi({transport:{},onLock:()=>{}});}
renderWi();assert.equal(client.projectCalls,2,'Initial render computes state and prior projection once');
const initialPrior=memoValues[1].value.net;assert.equal(initialPrior,1000);
for(let n=0;n<30;n++){
 const modal=hookValues[6];hookValues[6]={...modal,form:{...modal.form,note:'Typing '+n,lines:modal.form.lines.map(line=>({...line,qty:n+1}))}};
 renderWi();assert.equal(memoValues[1].value.net,1000);
}
assert.equal(client.projectCalls,2,'Thirty quantity/note changes must not rerun the ledger projection');
hookValues[6]={...hookValues[6],form:{...hookValues[6].form,date:'30/11/2026'}};renderWi();
assert.equal(client.projectCalls,3);assert.equal(memoValues[1].value.net,0,'Changing invoice date must recalculate its historical balance');
hookValues[6]={...hookValues[6],form:{...hookValues[6].form,date:'05/12/2026'}};renderWi();
assert.equal(client.projectCalls,4);assert.equal(memoValues[1].value.net,1000);
console.log('PASS: actual invoice component reuses projections for 30 quantity/note changes and recalculates correctly when the invoice date changes.');
let refreshed=server.applyAction(typedState,{type:'party',payload:{name:'Other pharmacy',kind:'customer',area:'Test'}},actor);
const otherParty=refreshed.parties.at(-1).id;
refreshed=server.applyAction(refreshed,{type:'document',payload:{kind:'party_opening',date:'2026-12-01',party:otherParty,total:2000,reverse:false}},actor);
hookValues[0]={state:refreshed,actor,version:2};renderWi();assert.equal(client.projectCalls,6);assert.equal(memoValues[1].value.net,1000);
hookValues[6]={...hookValues[6],form:{...hookValues[6].form,party:otherParty}};renderWi();assert.equal(client.projectCalls,7);assert.equal(memoValues[1].value.net,2000,'Changing pharmacy must refresh its balance');
console.log('PASS: refreshed saved data and switching pharmacies invalidate the prior-balance cache correctly.');
// User-facing entry/save path: enter the full prior debt, keep return credit in
// its read-only field, save through the real submit handler and inspect print.
let separateUi=server.emptyState(actor);
for(const [type,payload] of [['product',{name:'Split UI product',code:'SPLIT-UI',kind:'finished',unit:'piece',price:1000,publicPrice:2000,min:0,active:true}],['party',{name:'Split UI pharmacy',kind:'customer',area:'Test'}]])separateUi=server.applyAction(separateUi,{type,payload},actor);
const separateParty=separateUi.parties[0].id,separateProduct=separateUi.products[0].id;
separateUi=server.applyAction(separateUi,{type:'document',payload:{kind:'sale_return',salesWorkflow:true,date:'2026-12-02',party:separateParty,lines:[{product:separateProduct,qty:205,price:1000,publicPrice:2000}]}},actor);
hookValues=[];memoValues=[];
hookValues[0]={state:separateUi,actor,version:1};hookValues[5]='invoices';
hookValues[6]={type:'sale',doc:null,form:{date:'05/12/2026',party:separateParty,rep:'',distributor:'',paymentPreference:'',lines:[{product:separateProduct,qty:1000,price:1000,publicPrice:2000,bonus:0}],discountMode:'amount',discountValue:'',includePreviousBalance:true,legacyBalance:'',legacyBalanceTouched:false,note:''}};
let submitted;
const uiTransport={async save(version,action){assert.equal(version,hookValues[0].version);submitted=action;const state=server.applyAction(hookValues[0].state,action,actor);server.validateState(state);return {...hookValues[0],version:version+1,state};}};
function renderSeparateUi(){hookSlot=0;memoSlot=0;return client.Wi({transport:uiTransport,onLock:()=>{}});}
function uiNodes(node){if(node==null||typeof node!=='object')return [];if(Array.isArray(node))return node.flatMap(uiNodes);return [node,...uiNodes(node.props?.children)];}
function balanceInput(tree,label){const field=uiNodes(tree).find(node=>node.type===client.KabField&&node.props.label===label);assert.ok(field,'Missing field '+label);return uiNodes(field).find(node=>node.type===client.KabInput);}
let uiTree=renderSeparateUi();
assert.equal(balanceInput(uiTree,'الرصيد السابق').props.value,'0');
assert.equal(balanceInput(uiTree,'رصيد المرتجعات').props.value,'205,000');
assert.equal(balanceInput(uiTree,'رصيد المرتجعات').props.readOnly,true);
balanceInput(uiTree,'الرصيد السابق').props.onChange('905,000');uiTree=renderSeparateUi();
assert.equal(balanceInput(uiTree,'الرصيد السابق').props.value,'905,000');
assert.equal(balanceInput(uiTree,'رصيد المرتجعات').props.value,'205,000');
const summary=uiNodes(uiTree).find(node=>node.props?.className==='k5-wide k5-invoice-totals');
assert.ok(uiNodes(summary).some(node=>node.type==='bdi'&&node.props.children.includes('1,700,000')));
await uiNodes(uiTree).find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
assert.equal(submitted.type,'sale_with_separate_prior_balance');assert.equal(submitted.payload.previousBalance,'905,000');
assert.equal(hookValues[6],null,'Only close the form after successful save');
let savedSplit=hookValues[0].state;
const savedSale=savedSplit.docs.find(doc=>doc.kind==='sale');
const savedBill=server.projectState(savedSplit).bills.get(savedSale.id);
assert.equal(savedBill.previousBalance,700000);
assert.equal(savedBill.previousReturnCredits.reduce((sum,lot)=>sum+lot.amount,0),205000);
const savedPaper=print.kabInvoicePaper(savedSale,savedBill);
assert.ok(savedPaper.textContent.includes('905,000'));assert.ok(savedPaper.textContent.includes('-205,000'));assert.ok(savedPaper.textContent.includes('1,700,000'));
hookValues[6]={type:'sale',doc:savedSale,form:client.kabExistingSale(savedSale,savedSplit.products)};
uiTree=renderSeparateUi();assert.equal(balanceInput(uiTree,'الرصيد السابق').props.value,'905,000');assert.equal(balanceInput(uiTree,'رصيد المرتجعات').props.value,'205,000');
const withoutPrior={...hookValues[6],form:{...hookValues[6].form,includePreviousBalance:false}};hookValues[6]=withoutPrior;
uiTree=renderSeparateUi();assert.equal(balanceInput(uiTree,'الرصيد السابق').props.disabled,true);assert.equal(balanceInput(uiTree,'رصيد المرتجعات').props.value,'0');
console.log('PASS: real form fields, separate read-only return balance, 905000 entry, 1700000 preview, real submit/server save, reopened invoice and matching print; disabling previous balance excludes both components.');

const storedSplit=decodeState([...encodeState(savedSplit).values()]);
assert.deepEqual(JSON.parse(JSON.stringify(storedSplit)),JSON.parse(JSON.stringify(savedSplit)));
const storedBill=server.projectState(storedSplit).bills.get(savedSale.id);
assert.equal(storedBill.previousBalance,700000);assert.equal(storedBill.previousReturnCredits.reduce((sum,lot)=>sum+lot.amount,0),205000);
console.log('PASS: separate-balance correction metadata survives the real record encoding/decoding storage round-trip.');
