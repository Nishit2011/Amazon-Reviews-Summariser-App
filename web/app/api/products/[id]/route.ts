// GET /api/products/:id
import { getProduct, HttpError } from "@/lib/queries";
import { handle, json } from "@/lib/route";

export async function GET(_req: Request, ctx: RouteContext<"/api/products/[id]">) {
  return handle(async () => {
    const product = await getProduct((await ctx.params).id);
    if (!product) throw new HttpError(404, "Product not found");
    return json(product);
  });
}
