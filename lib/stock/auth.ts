import "server-only";
import { getAdminFromRequest } from "@/lib/admin-auth";
import { StockError } from "./types";
export async function requireStockAdmin(request: Request) {
  const user = await getAdminFromRequest(request);
  if (!user) throw new StockError("هذه الصفحة مخصّصة للإدارة. سجّل الدخول بحساب الأدمن.",403,"AUTH");
  const allowed = (process.env.STOCK_ADMIN_EMAILS || "").split(",").map(item => item.trim().toLowerCase()).filter(Boolean);
  if (allowed.length && !allowed.includes((user.email || "").toLowerCase())) throw new StockError("حسابك لا يملك صلاحية المستودع.",403,"AUTH");
  return user;
}
