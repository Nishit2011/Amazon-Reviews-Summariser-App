// GET /api/products?category=&sort=&page=&page_size=&has_summary=true
//   sort: popular (default) | rating | price_low | price_high
import type { NextRequest } from "next/server";
import { listProducts, productQuery } from "@/lib/queries";
import { handle, json } from "@/lib/route";

export async function GET(req: NextRequest) {
  return handle(async () => json(await listProducts(productQuery(req.nextUrl.searchParams))));
}
