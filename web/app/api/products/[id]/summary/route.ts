// GET /api/products/:id/summary
// Its own endpoint so a page can show the reviews first and add the summary
// when it arrives (or hide the summary box on a 404).
import { getSummary, HttpError } from "@/lib/queries";
import { handle, json } from "@/lib/route";

export async function GET(_req: Request, ctx: RouteContext<"/api/products/[id]/summary">) {
  return handle(async () => {
    const summary = await getSummary((await ctx.params).id);
    if (summary === "no_product") throw new HttpError(404, "Product not found");
    if (summary === "no_summary") throw new HttpError(404, "No summary for this product yet");
    return json(summary);
  });
}
