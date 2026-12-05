import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {performance} from 'node:perf_hooks';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const html=fs.readFileSync(new URL('../lib/finance/portable-template.html',import.meta.url),'utf8');
const code=html.slice(html.indexOf('function kabTableText('),html.indexOf('function KabMetric('));
const context=vm.createContext({Me:React,kabH:React.createElement,kabStatusLabels:{partial:'مدفوعة جزئياً',settled:'مدفوعة'},
 kabFmt:value=>new Intl.NumberFormat('en-US').format(value),
 KabInput:({onChange,...props})=>React.createElement('input',{...props,onChange}),
 KabSelect:({options,onChange,value})=>React.createElement('select',{value,onChange},options.map(([value,label])=>React.createElement('option',{value,key:value},label))),
 KabButton:({children,...props})=>React.createElement('button',props,children)});
vm.runInContext(html.slice(html.indexOf('function kabDigits('),html.indexOf('function kabMoney('))
 +html.slice(html.indexOf('const kabFold ='),html.indexOf('const kabToday ='))+code,context);
const h=React.createElement;
const headers=['الفاتورة','التاريخ','الصيدلية','المتبقي','الحالة',''];
const rows=[['b',h('button',null,'KAB-000002'),'31/12/2025','النور','1,000',h('span',{status:'partial'}),'حذف'],
 ['a',h('button',null,'KAB-000001'),'01/01/2026','الأمل','20,000',h('span',{status:'settled'}),'حذف'],
 ['c',h('button',null,'KAB-000003'),'05/12/2026','النور','٣٬٠٠٠',h('span',{status:'partial'}),'حذف'],
 ['d',h('button',null,'KAB-000004'),'05/12/2026','صيدلية أخرى','-٥٠٠',h('span',{status:'settled'}),'حذف']];
const original=JSON.stringify(rows);
const filter=options=>context.kabFilterTableRows(headers,rows,options);
const ids=result=>Array.from(result,row=>row[0]);
assert.deepEqual(ids(filter({})),['b','a','c','d']);
assert.deepEqual(ids(filter({sort:'3:desc'})),['a','c','b','d'],'Amounts must sort numerically including Arabic digits and credit');
assert.deepEqual(ids(filter({sort:'3:asc'})),['d','b','c','a']);
assert.deepEqual(ids(filter({sort:'1:asc'})),['b','a','c','d'],'Dates sort chronologically across years');
assert.deepEqual(ids(filter({from:'2026-12-05',to:'2026-12-05'})),['c','d'],'Date endpoints are inclusive');
assert.deepEqual(ids(filter({from:'2026-01-01',to:'2025-01-01'})),[]);
assert.deepEqual(ids(filter({query:'KAB-000003'})),['c'],'Button labels are searchable');
assert.deepEqual(ids(filter({query:'النُّور'})),['b','c'],'Actual Arabic normalization ignores vowel marks');
assert.deepEqual(ids(filter({query:'حذف'})),[],'Action buttons are not searchable data');
assert.deepEqual(ids(filter({choices:{2:'النور',4:'مدفوعة جزئياً'},from:'2026-01-01'})),['c']);
assert.equal(JSON.stringify(rows),original,'Sorting/filtering must not mutate source rows or their order');
const many=Array.from({length:10000},(_,i)=>['row-'+i,'KAB-'+i,'05/12/2026','Pharmacy '+i,String(i),'مدفوعة','']);
const times=[];
for(let i=0;i<5;i++){const before=performance.now();const result=context.kabFilterTableRows(headers,many,{sort:'3:desc',query:'pharmacy'});times.push(performance.now()-before);assert.equal(result[0][0],'row-9999');}
console.log('BENCH local: 10,000-row search + numeric sort median '+times.sort((a,b)=>a-b)[2].toFixed(1)+' ms (excludes browser rendering/network).');
const markup=renderToStaticMarkup(h(context.KabTable,{headers,rows:many,filterable:true}));
assert.equal((markup.match(/<tbody>[\s\S]*?<\/tbody>/)?.[0].match(/<tr>/g)||[]).length,50,'Main tables render 50 rows initially, rather than thousands');
assert.ok(markup.includes('10,000'));assert.ok(markup.includes('صفوف الصفحة'));
const editable=renderToStaticMarkup(h(context.KabTable,{headers,rows:many.slice(0,60),productEntry:true}));
assert.equal((editable.match(/<tbody>[\s\S]*?<\/tbody>/)?.[0].match(/<tr>/g)||[]).length,60,'Editable invoice lines must never be paginated or filtered');
assert.ok(!editable.includes('بحث في الجدول'));
const empty=renderToStaticMarkup(h(context.KabTable,{headers,rows:[],filterable:true}));
assert.ok(empty.includes('بحث في الجدول'),'Empty tables retain controls so a filter can be cleared');
for(const key of ['products','pharmacies','people','commissions','exchanges','accounts','expenses','journals'])assert.ok(html.includes('key: "'+key+'", filterable: true'));
assert.ok(html.includes('key: "receipts:" + account'));assert.ok(html.includes('key: "returns:" + account'));
assert.ok(html.includes('[state, modal?.type, modal?.doc, modal?.form.date, modal?.form.party]'),'Prior balance recalculates on relevant changes, rather than every quantity/price/note keystroke');
console.log('PASS: table search, date boundaries, categorical filters, numeric/date sorts, Arabic digits, immutable data, scoped keys, empty-table reset controls, 50-row pagination and unfiltered invoice-edit lines.');
// Exercise the real table event handlers with isolated hook state. This checks
// page/filter interaction, including an empty result and data changing remotely.
let slots=[],cursor=0;
context.Me={...React,useState(initial){const index=cursor++;if(!(index in slots))slots[index]=initial;return [slots[index],next=>{slots[index]=typeof next==='function'?next(slots[index]):next;}];},useMemo:factory=>factory()};
let props={headers,rows:many,filterable:true};
const render=()=>{cursor=0;return context.KabTable(props);};
function nodes(node){if(node==null||typeof node!=='object')return [];if(Array.isArray(node))return node.flatMap(nodes);return [node,...nodes(node.props?.children)];}
const bodyRows=tree=>nodes(tree).filter(node=>node.type==='tbody').flatMap(node=>React.Children.toArray(node.props.children));
let tree=render();assert.equal(bodyRows(tree).length,50);
const click=(tree,label)=>{const node=nodes(tree).find(node=>node.type===context.KabButton&&node.props.children===label);assert.ok(node);assert.ok(!node.props.disabled);node.props.onClick();};
click(tree,'التالي');tree=render();assert.ok(bodyRows(tree)[0].key.endsWith('row-50'));
const search=nodes(tree).find(node=>node.type===context.KabInput&&node.props.type==='search');search.props.onChange('no such pharmacy');tree=render();assert.equal(bodyRows(tree).length,0);
click(tree,'مسح فلاتر الجدول');tree=render();assert.ok(bodyRows(tree)[0].key.endsWith('row-0'));
click(tree,'التالي');tree=render();props={...props,rows:many.slice(0,3)};tree=render();assert.equal(bodyRows(tree).length,3,'Remote deletions clamp to a valid page');
const sizeSelect=nodes(tree).find(node=>node.type===context.KabSelect&&node.props.options.some(([value,label])=>value==='250'&&label==='250'));
sizeSelect.props.onChange('0');props={...props,rows:many.slice(0,60)};tree=render();assert.equal(bodyRows(tree).length,60,'Show all is explicit and preserves every row');
assert.deepEqual(ids(context.kabFilterTableRows(headers,rows,{query:'موزّع خاص',searchText:{b:'موزّع خاص'}})),['b'],'Hidden invoice distributor/collector metadata remains searchable');
assert.equal(context.kabTableDate('05/12/2026, 16:25:32'),'2026-12-05','Audit timestamp dates support date filtering');
console.log('PASS: interactive next-page/search/reset/show-all handlers and page clamping after upstream data changes.');
