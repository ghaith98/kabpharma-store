import { requireStockAdmin } from "@/lib/stock/auth";
import { StockError, type StockAction } from "@/lib/stock/types";
import { stockStatus, stockRecordsPage, importStock, saveStock, setupStock } from "@/lib/stock/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = {"Cache-Control": "private, no-store, max-age=0", "X-Robots-Tag": "noindex, nofollow"};
function json(data: unknown,status=200) {return Response.json(data,{status,headers});}
function failure(error: unknown) {
  if (error instanceof StockError) return json({error: error.message,code:error.code},error.status);
  console.error("Stock operation failed",{type: error instanceof Error ? error.name : "Unknown"});
  return json({error:"تعذّر إكمال العملية. لم يتم تأكيد الحفظ.",code:"INTERNAL"},500);
}
export async function GET(request: Request) {
  try {
    await requireStockAdmin(request);
    const mode = new URL(request.url).searchParams.get("mode");
    if (mode === "status") return json({workspace:await stockStatus()});
    if (mode !== "records") throw new StockError("طلب غير صالح.");
    const url=new URL(request.url), rawVersion=url.searchParams.get("version"), after=url.searchParams.get("after") || "";
    const version=rawVersion===null ? null : Number(rawVersion);
    if ((version!==null && (!Number.isSafeInteger(version)||version<0)) || after.length>1000) throw new StockError("طلب تحميل غير صالح.");
    return json(await stockRecordsPage(version,after));
  } catch(error) {return failure(error);}
}
export async function POST(request: Request) {
  try {
    const user = await requireStockAdmin(request);
    if (request.headers.get("origin") && request.headers.get("origin") !== new URL(request.url).origin) throw new StockError("مصدر الطلب غير مسموح.",403,"ORIGIN");
    const raw = await request.text();
    if (Buffer.byteLength(raw,"utf8") > 3_500_000) throw new StockError("حجم الطلب أكبر من الحد المدعوم.",413,"SIZE");
    let body;
    try {body=JSON.parse(raw);}catch {throw new StockError("صيغة الطلب غير صالحة.");}
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new StockError("طلب غير صالح.");
    const actor=user.email || user.id;
    if (body.operation === "setup") {await setupStock(); return json({success:true});}
    if (body.operation === "import") {
      if (typeof body.raw !== "string") throw new StockError("اختر ملف البيانات.");
      await importStock(body.raw,actor); return json({success:true});
    }
    if (!["action","restore"].includes(body.operation) || !Number.isSafeInteger(body.version) || body.version < 0 || (body.operation === "action" ? typeof body.action?.type !== "string" : typeof body.raw !== "string") || typeof body.requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(body.requestId)) throw new StockError("طلب الحفظ غير صالح.");
    return json(await saveStock(body.version,body.action as StockAction,body.requestId,actor,body.operation === "restore" ? body.raw : undefined));
  } catch(error) {return failure(error);}
}
