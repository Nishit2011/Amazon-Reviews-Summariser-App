// GET /api/products/:id/reviews?rating=&sort=&page=&page_size=&ids=12,34
//   sort: helpful (default) | recent | rating_high | rating_low
//   ids:  only these reviews (the evidence behind one point of the AI summary)
import type { NextRequest } from "next/server";
import { HttpError, listReviews, reviewQuery } from "@/lib/queries";
import { handle, json } from "@/lib/route";

export async function GET(req: NextRequest, ctx: RouteContext<"/api/products/[id]/reviews">) {
  return handle(async () => {
    const options = reviewQuery(req.nextUrl.searchParams);
    const page = await listReviews((await ctx.params).id, options);
    if (!page) throw new HttpError(404, "Product not found");
    return json(page);
  });
}
