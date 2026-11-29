import fs from 'node:fs';
import vm from 'node:vm';
const dir=new URL('../lib/stock/',import.meta.url);
let html=fs.readFileSync(new URL('portable-template.html',dir),'utf8');
const engine=fs.readFileSync(new URL('engine.mjs',dir),'utf8');
for(const [start,uiEnd,serverEnd] of [
 ['function amount(', 'const money =', 'const money ='],
 ['function discountedPrice(', 'function validDate(', 'function validDate('],
 ['function validDate(', 'let directory = null;', 'export {validate,'],
]){
 const section=(text,end)=>text.slice(text.indexOf(start),text.indexOf(end,text.indexOf(start))).trim();
 if(section(html,uiEnd)!==section(engine,serverEnd))throw Error('Stock client/server rules differ: '+start);
}
function between(start,end,replacement) {
 const a=html.indexOf(start),b=html.indexOf(end,a);
 if(a<0||b<0)throw Error('Stock template changed: '+start);
 html=html.slice(0,a)+replacement+html.slice(b);
}
const records=fs.readFileSync(new URL('records.mjs',dir),'utf8').replaceAll('export function','function');
between('async function readFile()', 'function button(', records+'\n'+fs.readFileSync(new URL('online-ui.js.txt',dir),'utf8')+'\n');
html=html.replace('let directory = null;','');
html=html.replace("for (const id of ['backup', 'restore', 'close']) document.getElementById(id).hidden = !state;", "for (const id of ['backup', 'close']) document.getElementById(id).hidden = !state; document.getElementById('restore').hidden = false;");
html=html.replace('اختَر مجلد البيانات على الكمبيوتر أو الفلاشة لفتح جرد المستودع وحركاته.','ابدأ جرداً جديداً أو استورد ملف kab-stock.data.json من مجلد Data.');
html=html.replace("button(opening ? 'اختَر المجلد من نافذة المتصفح' : 'اختيار مجلد البيانات', 'open'", "button(opening ? 'جارٍ الاتصال…' : 'بدء جرد جديد / فتح المستودع', 'open'");
html=html.replace('التشغيل والحفظ بلا إنترنت.','يتم حفظ بيانات المستودع في قاعدة مستقلة. يلزم الاتصال بالإنترنت.');
html=html.replace('إغلاق البيانات','العودة إلى لوحة الإدارة');
between("document.getElementById('close').onclick", "window.addEventListener('beforeunload'", `document.getElementById('close').onclick = () => {if(!busy && !opening)parent.postMessage({type:'kab-stock-close'},'*');};
document.getElementById('importFile').onchange = async event => {
 const file=event.target.files[0];event.target.value='';
 if(!file || busy || opening)return;
 try {
  if(file.size>1_500_000)throw Error('الملف كبير للاستيراد المباشر. احتفظ به وتواصل مع الإدارة للاستيراد المجزأ.');
  const imported=validate(JSON.parse(await file.text()));
  const summary='الأصناف: '+imported.products.length+' · الحركات: '+imported.movements.length+' · الفئات: '+(imported.categories||[]).length;
  if(!confirm(summary+'\\n'+(state?'استبدال بيانات المستودع؟ صدّر نسخة احتياطية أولاً.':'استيراد هذه البيانات إلى المستودع؟')))return;
  if(state)await cloudWrite(writeAttempt('restore',{raw:JSON.stringify(imported)}));
  else {
   opening=true;
   try {
    await rpc('POST',{operation:'setup'});
    await rpc('POST',{operation:'import',raw:JSON.stringify(imported)});
    state=await loadCloud();
   }finally {opening=false;}
  }
  page='stock';selectedHistory='';productFilter='';search='';message='';render();
 }catch(error){
  if(['INVALID','CONFLICT','EMPTY','SIZE','AUTH','ORIGIN'].includes(error.code))lastAttempt=null;
  message=friendlyError(error);render();
 }
};
`);
const tail="render();\n</script>";
if(!html.includes(tail))throw Error('Stock bootstrap missing');
html=html.replace(tail,"render();\nvoid reload();\n</script>");
html=html.replaceAll('confirm(', 'await stockConfirm(');
html=html.replace("document.addEventListener('click', event => {", "document.addEventListener('click', async event => {");
html=html.replace('<meta name="viewport"',`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><meta name="viewport"`);
html=html.replace('</head>','<style id="kab-stock-presentation">'+fs.readFileSync(new URL('presentation.css',dir),'utf8')+'</style></head>');
if(/showDirectoryPicker|createWritable|getFileHandle|localStorage|indexedDB/.test(html))throw Error('Local filesystem storage remains in cloud Stock');
new vm.Script(html.split("<script>")[1].split('</script>')[0]);
fs.writeFileSync(new URL('ui.json',dir),JSON.stringify({html}));
console.log('Stock cloud UI generated and syntax checked.');
