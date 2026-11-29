import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import ts from 'typescript';
import {applyAction,validateState,emptyState,parsePacket,projectState} from '../lib/finance/engine.mjs';
import {encodeState,decodeState,stateDelta} from '../lib/finance/records.mjs';
const schemaSource=fs.readFileSync(new URL('../lib/finance/schema.ts',import.meta.url),'utf8');
const {schemaStatements}=await import('data:text/javascript;base64,'+Buffer.from(ts.transpileModule(schemaSource,{compilerOptions:{module:ts.ModuleKind.ESNext}}).outputText).toString('base64'));
const db=new DatabaseSync(':memory:');for(const sql of schemaStatements)db.exec(sql);
for(const sql of schemaStatements)db.exec(sql);
let state=emptyState('test-admin');
state=applyAction(state,{type:'product',payload:{name:'Test product',code:'TEST',kind:'finished',unit:'piece',price:100,publicPrice:150,min:0,active:true}},'test-admin');
state=applyAction(state,{type:'party',payload:{name:'Test pharmacy',kind:'customer',phone:'',area:'Test area',governorate:'Test city'}},'test-admin');
state=applyAction(state,{type:'rep',payload:{name:'Test delivery',isRep:true,isDistributor:true,isCollector:false}},'test-admin');
const party=state.parties[0].id,product=state.products[0].id,distributor=state.reps[0].id;
state=applyAction(state,{type:'document',payload:{kind:'sale',date:'2026-11-22',party,distributor,rep:'',method:'credit',salesWorkflow:true,discount:20,initialPaid:0,paymentAccount:'cash',lines:[{product,qty:2,bonus:0,price:100,publicPrice:150}]}},'test-admin');
const invoice=state.docs.at(-1).id;
assert.equal(state.docs.at(-1).total,180);
state=applyAction(state,{type:'document',payload:{kind:'receipt',date:'2026-11-22',party,invoice,method:'cash',salesWorkflow:true,total:80,receivedBy:distributor}},'test-admin');
assert.equal(projectState(state).bills.get(invoice).remaining,100);
state=applyAction(state,{type:'document',payload:{kind:'receipt',date:'2026-11-22',party,invoice,method:'cash',salesWorkflow:true,total:100,receivedBy:distributor}},'test-admin');
assert.equal(projectState(state).bills.get(invoice).remaining,0);
assert.equal(projectState(state).bills.get(invoice).status,'settled');
validateState(state);
assert.throws(()=>applyAction(state,{type:'document',payload:{kind:'receipt',date:'2026-11-22',party,invoice,method:'cash',salesWorkflow:true,total:-10}},'test-admin'));
assert.deepEqual(JSON.parse(JSON.stringify(decodeState([...encodeState(state).values()]))),state);
const encoded=encodeState(state),delta=stateDelta(new Map(),encoded);
const insert=db.prepare('INSERT INTO kab_finance_workspace(singleton,packet_id,owner,version,write_id,updated_by,updated_at,delta_json) VALUES(1,?,?,?,?,?,?,?) ON CONFLICT(singleton) DO NOTHING RETURNING version');
assert.equal(insert.all('test-id','test-admin',0,'import-id','real-admin','2026-11-22',JSON.stringify(delta)).length,1);
assert.equal(insert.all('other-id','test-admin',0,'other-import','real-admin','2026-11-22',JSON.stringify(delta)).length,0);
function read(){return decodeState(db.prepare('SELECT * FROM kab_finance_records').all());}
assert.deepEqual(JSON.parse(JSON.stringify(read())),state);
const store=fs.readFileSync(new URL('../lib/finance/store.ts',import.meta.url),'utf8');
const updateSql=store.match(/`\s*(UPDATE kab_finance_workspace SET version=\?[\s\S]+?RETURNING version)`/)[1];
const update=db.prepare(updateSql);
const updated=applyAction(state,{type:'party',payload:{...state.parties[0],name:'Updated pharmacy'}},'test-admin');
const changes=stateDelta(encoded,encodeState(updated));
assert.ok(changes.upsert.length < 5,'Do not rewrite every record for an account edit');
assert.equal(update.all(1,'save-a','real-admin','2026-11-22',JSON.stringify(changes),0).length,1);
assert.equal(update.all(1,'save-b','second-admin','2026-11-22',JSON.stringify(changes),0).length,0,'Stale save must fail');
assert.deepEqual(JSON.parse(JSON.stringify(read())),updated);
const beforeCount=db.prepare('SELECT COUNT(*) n FROM kab_finance_commits').get().n;
const corrupt={upsert:[{key:'broken',kind:'docs',position:0,payload:'not JSON',array:1}],remove:[[...encoded.keys()][0]],inverse:{upsert:[],remove:[]}};
assert.throws(()=>update.all(2,'failed-write','real-admin','2026-11-22',JSON.stringify(corrupt),1));
assert.equal(db.prepare('SELECT version FROM kab_finance_workspace').get().version,1,'Rollback must include version');
assert.equal(db.prepare('SELECT COUNT(*) n FROM kab_finance_commits').get().n,beforeCount,'Rollback must include commit log');
assert.deepEqual(JSON.parse(JSON.stringify(read())),updated,'Rollback must include records');
assert.equal(db.prepare('SELECT delta_json FROM kab_finance_workspace').get().delta_json,null);
if(process.argv[2]){
 const packet=parsePacket(fs.readFileSync(process.argv[2],'utf8'));
 assert.deepEqual(JSON.parse(JSON.stringify(decodeState([...encodeState(packet.state).values()]))),packet.state);
 console.log('Supplied backup: validated and round-trip matched, no source changes.');
}
const ui=JSON.parse(fs.readFileSync(new URL('../lib/finance/ui.json',import.meta.url),'utf8')).html;
new Function(ui.match(/<script>([\s\S]*)<\/script>/)[1]);
assert.ok(!ui.includes('تم إنشاء نسخة احتياطية داخل Backups'));
assert.ok(ui.includes("operation:'action'"));
assert.ok(!ui.includes('CLOUDFLARE_API_TOKEN'));
console.log('PASS: import preservation, invoice discount, partial/full payments, state round-trip, minimal writes, repeat setup, single import, concurrent-save guard, rollback and UI JavaScript syntax.');
db.close();

// Exercise the actual browser transport against a simulated paged API. No data
// from the supplied backup is exposed to this test or the browser preview.
const vm=await import('node:vm');
const adapter=fs.readFileSync(new URL('../lib/finance/online-ui.js.txt',import.meta.url),'utf8');
const transportSource=adapter.slice(adapter.indexOf('function kabCloudTransport('),adapter.indexOf('\nfunction fS('));
let testPacket={format:'kab-finance-local',id:'test-packet',actor:'test-admin',version:1,state:updated};
let reads=0,actionCalls=0,forceReload=false;
const api=async(method,body,mode)=>{
 if(method==='GET'&&mode==='records'){
  reads++;
  const rows=[...encodeState(testPacket.state).values()].sort((a,b)=>a.key.localeCompare(b.key));
  const index=body.after?rows.findIndex(row=>row.key===body.after)+1:0;
  const page=rows.slice(index,index+3);
  return {meta:{packet_id:testPacket.id,owner:testPacket.actor,version:testPacket.version},rows:page,cursor:index+3<rows.length?page.at(-1).key:null};
 }
 if(method==='POST'){
  actionCalls++;
  if(forceReload){forceReload=false;return {reload:true};}
  assert.equal(body.version,testPacket.version);
  const fresh=applyAction(testPacket.state,body.action,testPacket.actor);
  const changes=stateDelta(encodeState(testPacket.state),encodeState(fresh));
  testPacket={...testPacket,version:testPacket.version+1,state:fresh};
  return {meta:{packet_id:testPacket.id,owner:testPacket.actor,version:testPacket.version},changes};
 }
};
const createTransport=vm.runInNewContext('('+transportSource+')',{kabRpc:api,crypto,decodeState,gd:validateState,Map,JSON,Error,kabDownload:()=>{},document:{hidden:false},window:{dispatchEvent:()=>{}},Event});
const transport=createTransport(()=>{});
assert.deepEqual(JSON.parse(JSON.stringify(await transport.load())),testPacket);
assert.ok(reads>1,'Use multiple pages to load a workspace');
const edit={type:'party',payload:{...testPacket.state.parties[0],name:'Transport test pharmacy'}};
const beforeSaveReads=reads;
const saved=await transport.save(testPacket.version,edit);
assert.deepEqual(JSON.parse(JSON.stringify(saved)),testPacket);
const readCount=reads;
assert.equal(saved.state.parties[0].name,'Transport test pharmacy');
assert.equal(reads,beforeSaveReads,'Ordinary saves apply the returned delta without reloading all data');
forceReload=true;
assert.deepEqual(JSON.parse(JSON.stringify(await transport.save(testPacket.version,edit))),testPacket);
assert.ok(reads>readCount,'Idempotent retries can reload the committed revision');
assert.equal(actionCalls,2);
console.log('PASS: paged browser loading, incremental save response and lost-response recovery.');

// Notes remain separate from all financial and personnel records, through edits,
// deletion, persistence and multiple notes for a person with several roles.
const financialBefore = structuredClone(state);
let annotated = applyAction(state, {type:'rep_note',payload:{personId:distributor,text:'  ملاحظة أولى  '}}, 'test-admin');
annotated = applyAction(annotated, {type:'rep_note',payload:{personId:distributor,text:'ملاحظة ثانية'}}, 'test-admin');
assert.equal(annotated.repNotes.length, 2);
assert.equal(annotated.repNotes[0].text, 'ملاحظة أولى');
const firstNote=annotated.repNotes[0];
annotated=applyAction(annotated,{type:'rep_note',payload:{...firstNote,text:'تم التعديل'}},'test-admin');
assert.equal(annotated.repNotes[0].id,firstNote.id);
assert.equal(annotated.repNotes[0].createdAt,firstNote.createdAt);
assert.equal(annotated.repNotes[0].text,'تم التعديل');
assert.deepEqual(JSON.parse(JSON.stringify(decodeState([...encodeState(annotated).values()]))),annotated);
validateState(annotated);
const noteChanges=stateDelta(encodeState(state),encodeState(annotated));
assert.ok(noteChanges.upsert.every(record=>record.kind==='repNotes'));
const {repNotes,...financialAfter}=annotated;
assert.deepEqual(financialAfter,financialBefore,'Notes must not change amounts, personnel, docs or rates');
assert.deepEqual(projectState(annotated),projectState(state));
assert.throws(()=>applyAction(state,{type:'rep_note',payload:{personId:'missing',text:'x'}},'test-admin'));
for(const text of ['', '  ', 'x'.repeat(10001)]) assert.throws(()=>applyAction(state,{type:'rep_note',payload:{personId:distributor,text}},'test-admin'));
assert.throws(()=>applyAction(state,{type:'rep_note_delete',payload:{id:'missing'}},'test-admin'));
assert.throws(()=>applyAction({...state,members:[...state.members,{email:'accountant',role:'accountant'}]},
 {type:'rep_note',payload:{personId:distributor,text:'x'}},'accountant'));
annotated=applyAction(annotated,{type:'rep_note_delete',payload:{id:firstNote.id}},'test-admin');
assert.equal(annotated.repNotes.length,1);
assert.notEqual(annotated.repNotes[0].id,firstNote.id);
annotated=applyAction(annotated,{type:'rep_note_delete',payload:{id:annotated.repNotes[0].id}},'test-admin');
assert.deepEqual(annotated.repNotes,[]);
// Execute the actual invoice-row builder with partially paid and debt invoices.
const invoiceRowsSource=ui.slice(ui.indexOf('  function invoiceRows('),ui.indexOf('  function invoices('));
const fixtures=[
 {party:'p1',remaining:100,net:900,paid:800,status:'partial',doc:{id:'a',number:'A',date:'2026-11-22',party:{name:'A'}}},
 {party:'p2',remaining:300,net:300,paid:0,status:'credit',doc:{id:'b',number:'B',date:'2026-11-22',party:{name:'B'}}},
 {party:'p1',remaining:0,net:500,paid:500,status:'settled',doc:{id:'c',number:'C',date:'2026-11-22',party:{name:'C'}}}
];
const context={bills:fixtures,invoiceQuery:'',statusFilter:[],repFilter:[],invoiceSort:'default',
 kabFold:v=>String(v).toLowerCase(),kabDisplayedStatus:b=>b.status,kabPartyLabel:p=>p.name,
 returnCredit:()=>0,kabDisplayDate:v=>v,kabFmt:v=>v,kabH:()=>null,KabBadge:()=>{},button:()=>null,busy:false};
const invoiceRows=vm.runInNewContext('('+invoiceRowsSource.trim()+')',context);
const ids=account=>Array.from(invoiceRows(account),row=>row[0]);
assert.deepEqual(ids(),['c','b','a']);
context.invoiceSort='high';assert.deepEqual(ids(),['b','a','c']);
context.invoiceSort='low';assert.deepEqual(ids(),['c','a','b']);
context.statusFilter=['partial','credit'];assert.deepEqual(ids(),['a','b']);
context.invoiceSort='high';assert.deepEqual(ids('p1'),['a']);
assert.deepEqual(fixtures.map(b=>b.remaining),[100,300,0]);
// Keep the client and server note rules identical.
const template=fs.readFileSync(new URL('../lib/finance/portable-template.html',import.meta.url),'utf8');
const engineText=fs.readFileSync(new URL('../lib/finance/engine.mjs',import.meta.url),'utf8');
const noteBranch=text=>text.slice(text.indexOf('  if (["rep_note", "rep_note_delete"]'),text.indexOf('  if (action.type === "exchange_note"'));
assert.equal(noteBranch(template),noteBranch(engineText));
console.log('PASS: note creation/edit/delete, authorization, persistence, financial isolation and remaining-balance sorting with combined filters.');

const formatNoteSource=ui.slice(ui.indexOf('function kabFormatNoteNumbers('),ui.indexOf('function KabNoteText('));
const formatNote=vm.runInNewContext('('+formatNoteSource.trim()+')');
for (const [input, expected] of [
 ['1000000','1,000,000'], ['المبلغ 1000000 والباقي 25000','المبلغ 1,000,000 والباقي 25,000'],
 ['1,000,000','1,000,000'], ['1234567.50','1,234,567.50'], ['١٠٠٠٠٠٠','١,٠٠٠,٠٠٠'],
 ['۰۱۲۳۴۵۶۷۸۹','۰۱۲۳۴۵۶۷۸۹'], ['0930123456','0930123456'],
 ['26/11/2026','26/11/2026'], ['2026-11-26','2026-11-26'],
 ['1000000000000000000000','1,000,000,000,000,000,000,000'], ['مرحبا\n1000','مرحبا\n1,000']
]) {assert.equal(formatNote(input),expected);assert.equal(formatNote(expected),expected);}
console.log('PASS: automatic note number grouping, Arabic digits, decimals, identifiers and exact large-number preservation.');

let typedNote='';
for(const digit of '1000000') typedNote=formatNote(typedNote+digit);
assert.equal(typedNote,'1,000,000');
const noteComponentSource=ui.slice(ui.indexOf('function KabNoteText('),ui.indexOf('function KabDateInput('));
const noteContext={Me:{useRef:()=>({current:false})},kabFormatNoteNumbers:formatNote,kabH:(tag,props)=>props,
 document:{activeElement:null},requestAnimationFrame:callback=>callback()};
const noteComponent=vm.runInNewContext('('+noteComponentSource.trim()+')',noteContext);
function editNote(before,raw,cursor,inputType){
 let saved, selection;
 const node={value:raw,selectionStart:cursor,selectionEnd:cursor,isConnected:true,setSelectionRange:(...args)=>{selection=args;}};
 noteContext.document.activeElement=node;
 noteComponent({value:before,onChange:value=>{saved=value;}}).onChange({target:node,nativeEvent:{inputType}});
 return {saved,selection};
}
assert.equal(editNote('1,000','1,0000',6,'insertText').saved,'10,000');
assert.equal(editNote('1,000','1000',1,'deleteContentBackward').saved,'000');
assert.equal(editNote('1,234','1234',1,'deleteContentForward').saved,'134');
assert.deepEqual(Array.from(editNote('1,000,000','1,0200,000',4,'insertText').selection),[4,4]);
console.log('PASS: live note input, separator deletion and cursor restoration.');

// Imported historical balances must not be treated as sales, cash or invoice lines.
const base={...structuredClone(state),docs:[],audit:[]};
const debtTotal=s=>{const a=projectState(s).parties.get(party);return a ? a.opening+a.bills.reduce((n,b)=>n+b.remaining,0)-a.wallet.reduce((n,l)=>n+l.amount,0):0;};
const salePayload={kind:'sale',date:'2026-11-22',party,rep:'',method:'credit',salesWorkflow:true,initialPaid:0,
 discount:0,includePreviousBalance:true,lines:[{product,qty:50,bonus:0,price:100,publicPrice:150}]};
const openingAction={type:'legacy_balance',payload:{date:'2026-11-22',party,legacyBalance:'-1,000'}};
let oldDebt=applyAction(base,openingAction,'test-admin');
assert.equal(oldDebt.docs.length,1);assert.equal(oldDebt.docs[0].kind,'party_opening');
assert.equal(debtTotal(oldDebt),1000);assert.equal(projectState(oldDebt).bills.size,0);
assert.equal(projectState(oldDebt).cashByMonth.size,0);
let oldAndNew=applyAction(oldDebt,{type:'document',payload:salePayload},'test-admin');
const newId=oldAndNew.docs.at(-1).id;
assert.equal(debtTotal(oldAndNew),6000);
assert.equal(projectState(oldAndNew).bills.get(newId).previousBalance,1000);
assert.equal(projectState(oldAndNew).bills.get(newId).remaining,5000);
let nextInvoice=applyAction(oldAndNew,{type:'document',payload:{...salePayload,lines:[{product,qty:10,bonus:0,price:100,publicPrice:150}]}},'test-admin');
assert.equal(projectState(nextInvoice).bills.get(nextInvoice.docs.at(-1).id).previousBalance,6000);
assert.equal(nextInvoice.docs.filter(d=>d.kind==='party_opening').length,1);
assert.equal(debtTotal(nextInvoice),7000);
const edited=applyAction(oldAndNew,{type:'document_edit',payload:{id:newId,reason:'Test edit',document:{...salePayload,lines:[{product,qty:60,bonus:0,price:100,publicPrice:150}]}}},'test-admin');
assert.equal(debtTotal(edited),7000);
assert.equal(edited.docs.filter(d=>d.kind==='party_opening').length,1);
const removed=applyAction(edited,{type:'document_delete',payload:{id:newId,reason:'Test delete'}},'test-admin');
assert.equal(debtTotal(removed),1000,'Deleting a sale must retain independently imported historical debt');
const restored=applyAction(removed,{type:'document_restore',payload:{id:newId,reason:'Test restore'}},'test-admin');
assert.equal(debtTotal(restored),7000);
const paidOld=applyAction(oldAndNew,{type:'document',payload:{kind:'receipt',date:'2026-11-22',party,method:'cash',total:6000,salesWorkflow:true}},'test-admin');
assert.equal(debtTotal(paidOld),0);
let creditOld=applyAction(base,{type:'legacy_balance',payload:{date:'2026-11-22',party,legacyBalance:'1000'}},'test-admin');
assert.equal(debtTotal(creditOld),-1000);
creditOld=applyAction(creditOld,{type:'document',payload:salePayload},'test-admin');
assert.equal(debtTotal(creditOld),4000);
assert.equal(projectState(creditOld).bills.get(creditOld.docs.at(-1).id).creditAtIssue,1000);
assert.equal(projectState(creditOld).cashByMonth.size,0,'Credit imported from old accounts is not new cash');
// Adding old debt after a newer invoice adds to it rather than replacing it.
const firstNew=applyAction(base,{type:'document',payload:salePayload},'test-admin');
const laterOld=applyAction(firstNew,openingAction,'test-admin');
assert.equal(debtTotal(laterOld),6000);
const combinedAction={type:'sale_with_opening',payload:{document:salePayload,legacyBalance:'-1000'}};
const combined=applyAction(base,combinedAction,'test-admin');
assert.equal(debtTotal(combined),6000);
assert.equal(combined.docs.length,2);
const beforeFailure=structuredClone(base);
assert.throws(()=>applyAction(base,{...combinedAction,payload:{...combinedAction.payload,document:{...salePayload,lines:[]}}},'test-admin'));
assert.deepEqual(base,beforeFailure,'Failed invoice creation cannot leave a partial opening balance');
for(const legacyBalance of ['-', 'foo', '1000000000001', '0']) assert.throws(()=>applyAction(base,{type:'legacy_balance',payload:{date:'2026-11-22',party,legacyBalance}},'test-admin'));
assert.throws(()=>applyAction({...base,settings:{...base.settings,closedThrough:'2026-11-22'}},openingAction,'test-admin'));
for(const scenario of [oldDebt,oldAndNew,nextInvoice,edited,removed,restored,paidOld,creditOld,laterOld,combined]) {
 validateState(scenario);
 assert.deepEqual(JSON.parse(JSON.stringify(decodeState([...encodeState(scenario).values()]))),JSON.parse(JSON.stringify(scenario)));
 const ledgerDebt=scenario.docs.flatMap(d=>d.entries).filter(e=>e.account==='1200'&&e.party===party).reduce((n,e)=>n+e.debit-e.credit,0);
 assert.equal(debtTotal(scenario),ledgerDebt,'Projected balance must equal the accounting ledger');
}
const balanceDb=new DatabaseSync(':memory:');for(const sql of schemaStatements)balanceDb.exec(sql);
balanceDb.prepare('INSERT INTO kab_finance_workspace(singleton,packet_id,owner,version,write_id,updated_by,updated_at,delta_json) VALUES(1,?,?,?,?,?,?,?)').run('balance-test','test-admin',0,'base','test-admin','2026-11-22',JSON.stringify(stateDelta(new Map(),encodeState(base))));
const atomicUpdate=balanceDb.prepare(updateSql);
assert.equal(atomicUpdate.all(1,'balance-and-sale','test-admin','2026-11-22',JSON.stringify(stateDelta(encodeState(base),encodeState(combined))),0).length,1);
assert.equal(atomicUpdate.all(1,'balance-and-sale','test-admin','2026-11-22',JSON.stringify(stateDelta(encodeState(base),encodeState(combined))),0).length,0,'A retry cannot apply the balance twice');
assert.equal(debtTotal(decodeState(balanceDb.prepare('SELECT * FROM kab_finance_records').all())),6000);
balanceDb.close();
console.log('PASS: debt/credit import without products, 1000+5000=6000, automatic next balance, payments, edit/delete/restore, atomic save and ledger reconciliation.');
const openingId=oldDebt.docs[0].id;
const revisedOpening=applyAction(oldAndNew,{type:'document_edit',payload:{id:openingId,reason:'Correct old debt',document:{...oldDebt.docs[0].source,total:2000,reverse:false}}},'test-admin');
assert.equal(debtTotal(revisedOpening),7000);
assert.equal(projectState(revisedOpening).bills.get(newId).previousBalance,2000);
const deletedOpening=applyAction(oldAndNew,{type:'document_delete',payload:{id:openingId,reason:'Remove mistaken old debt'}},'test-admin');
assert.equal(debtTotal(deletedOpening),5000);
const restoredOpening=applyAction(deletedOpening,{type:'document_restore',payload:{id:openingId,reason:'Restore old debt'}},'test-admin');
assert.equal(debtTotal(restoredOpening),6000);
for(const action of [openingAction,combinedAction]) assert.throws(()=>applyAction({...base,members:[...base.members,{email:'reader',role:'accountant'}]},action,'reader'));
assert.equal(noteBranch(ui),noteBranch(engineText));
const importBranch=text=>text.slice(text.indexOf('  if (["sale_with_opening", "legacy_balance"]'),text.indexOf('  if (["rep_note", "rep_note_delete"]'));
assert.equal(importBranch(ui),importBranch(engineText));
console.log('PASS: old-balance correction/delete/restore, administrative authorization and matching client/server rules.');

// Editable prior-balance field means the complete account balance before this sale,
// not another debt to add to the displayed value.
const withPrior=(s,previousBalance)=>applyAction(s,{type:'sale_with_previous_balance',payload:{document:salePayload,previousBalance}},'test-admin');
const manualDebt=withPrior(base,'-1000');
assert.equal(debtTotal(manualDebt),6000);
assert.equal(projectState(manualDebt).bills.get(manualDebt.docs.at(-1).id).previousBalance,1000);
const manualCredit=withPrior(base,'1000');
assert.equal(debtTotal(manualCredit),4000);
assert.equal(projectState(manualCredit).cashByMonth.size,0);
const unchangedPrior=withPrior(manualDebt,'-6000');
assert.equal(debtTotal(unchangedPrior),11000);
assert.equal(unchangedPrior.docs.filter(d=>d.kind==='party_opening').length,1,'The displayed existing prior balance must not be added twice');
const replacedPrior=withPrior(firstNew,'-1000');
assert.equal(debtTotal(replacedPrior),6000,'Known previous balance replaces the previous displayed balance');
const debtToCredit=withPrior(firstNew,'1000');
assert.equal(debtTotal(debtToCredit),4000);
const creditBefore=applyAction(base,{type:'legacy_balance',payload:{date:'2026-11-22',party,legacyBalance:'1000'}},'test-admin');
const creditToDebt=withPrior(creditBefore,'-1000');
assert.equal(debtTotal(creditToDebt),6000);
const clearedPrior=withPrior(firstNew,'0');
assert.equal(debtTotal(clearedPrior),5000);
const manualId=manualDebt.docs.at(-1).id;
const manualEdited=applyAction(manualDebt,{type:'document_edit',payload:{id:manualId,reason:'Test no duplicate',document:{...salePayload,lines:[{product,qty:60,price:100,bonus:0,publicPrice:150}]}}},'test-admin');
assert.equal(debtTotal(manualEdited),7000);
assert.equal(manualEdited.docs.filter(d=>d.kind==='party_opening').length,1);
const manualDeleted=applyAction(manualDebt,{type:'document_delete',payload:{id:manualId,reason:'Test independent prior'}},'test-admin');
assert.equal(debtTotal(manualDeleted),1000);
for(const scenario of [manualDebt,manualCredit,unchangedPrior,replacedPrior,debtToCredit,creditToDebt,clearedPrior,manualEdited,manualDeleted]) {
 validateState(scenario);
 const ledger=scenario.docs.flatMap(d=>d.entries).filter(e=>e.account==='1200'&&e.party===party).reduce((sum,e)=>sum+e.debit-e.credit,0);
 assert.equal(debtTotal(scenario),ledger);
 const a=projectState(scenario).parties.get(party);
 assert.ok(!(a.opening>0 && a.wallet.some(l=>l.amount>0)),'Corrections must not leave simultaneous opening debt and unapplied credit');
 assert.equal([...projectState(scenario).cashByMonth.values()].reduce((sum,n)=>sum+n,0),0);
}
const targetBefore=structuredClone(base);
assert.throws(()=>applyAction(base,{type:'sale_with_previous_balance',payload:{previousBalance:'-1000',document:{...salePayload,lines:[]}}},'test-admin'));
assert.deepEqual(base,targetBefore);
console.log('PASS: complete prior-balance input, automatic same balance without duplication, zero, credit/debt transitions, invoice replay and ledger reconciliation.');
// Current public convention: positive prior balance is debt; negative is credit.
const priorDebt=(s,amount)=>applyAction(s,{type:'sale_with_prior_debt_balance',payload:{document:salePayload,previousBalance:amount}},'test-admin');
const publicDebt=priorDebt(base,'3000');assert.equal(debtTotal(publicDebt),8000);
assert.equal(projectState(publicDebt).bills.get(publicDebt.docs.at(-1).id).previousBalance,3000);
const publicCredit=priorDebt(base,'-1000');assert.equal(debtTotal(publicCredit),4000);
const samePublic=priorDebt(publicDebt,'8000');assert.equal(debtTotal(samePublic),13000);
assert.equal(samePublic.docs.filter(d=>d.kind==='party_opening').length,1);
assert.equal(debtTotal(priorDebt(publicCredit,'4000')),9000);
assert.equal(debtTotal(priorDebt(publicDebt,'0')),5000);
for(const scenario of [publicDebt,publicCredit,samePublic]) {
 validateState(scenario);
 assert.equal(debtTotal(scenario),scenario.docs.flatMap(d=>d.entries).filter(e=>e.account==='1200'&&e.party===party).reduce((sum,e)=>sum+e.debit-e.credit,0));
}
console.log('PASS: positive debt / negative credit convention, 5000+3000=8000, existing balances retained and no repeat prior balance.');
// Regression: a prior-balance correction does not move inventory and may be
// dated before an unrelated later transaction, without disabling closed periods
// or the chronology guard for actual stock documents.
const futureState=applyAction(base,{type:'document',payload:{...salePayload,date:'2026-11-25'}},'test-admin');
const backdatedBalance=priorDebt(futureState,'3000');
assert.equal(debtTotal(backdatedBalance),13000);
const datedSales=backdatedBalance.docs.filter(d=>d.kind==='sale');
const earlierSale=datedSales.find(d=>d.date==='2026-11-22');
assert.equal(projectState(backdatedBalance).bills.get(earlierSale.id).previousBalance,3000);
assert.equal(projectState(backdatedBalance).bills.get(futureState.docs.at(-1).id).previousBalance,8000);
const backdatedCredit=priorDebt(futureState,'-1000');
assert.equal(debtTotal(backdatedCredit),9000);
assert.deepEqual(backdatedBalance.docs.filter(d=>d.kind==='party_opening').flatMap(d=>d.moves),[]);
validateState(backdatedBalance);
assert.throws(()=>applyAction(futureState,{type:'document',payload:{kind:'opening',date:'2026-11-22',lines:[{product,qty:1,price:100}]}},'test-admin'),/آخر حركة/);
assert.throws(()=>priorDebt({...futureState,settings:{...futureState.settings,closedThrough:'2026-11-22'}},'3000'),/مغلقة/);
console.log('PASS: manual prior balance before later transactions, correct historical totals, stock chronology retained and closed periods protected.');
