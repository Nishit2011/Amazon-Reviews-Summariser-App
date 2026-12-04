// GET /api/categories
import { listCategories } from "@/lib/queries";
import { handle, json } from "@/lib/route";

export async function GET() {
  return handle(async () => json(await listCategories()));
}
