import { requireStockAdmin } from "@/lib/stock/auth";
import { StockError } from "@/lib/stock/types";
import ui from "@/lib/stock/ui.json";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const headers = {"Cache-Control":"private, no-store", "X-Robots-Tag":"noindex, nofollow"};
  try {await requireStockAdmin(request);return Response.json(ui,{headers});}
  catch(error) {return Response.json({error:error instanceof StockError ? error.message : "تعذّر فتح المستودع."},{status:error instanceof StockError ? error.status : 500,headers});}
}
