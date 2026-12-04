// Shared bits for the REST endpoints in app/api/**.
import { unstable_rethrow } from "next/navigation";
import { HttpError } from "./queries";

const HEADERS = {
  // Anyone may call the API from their own page (it's read-only, public data).
  "Access-Control-Allow-Origin": "*",
};

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: HEADERS });

// Our own message for 4xx errors, a generic one for anything unexpected.
export async function handle(fn: () => Promise<Response>) {
  try {
    return await fn();
  } catch (err) {
    // Let Next.js's own control-flow signals (e.g. "this route is dynamic,
    // stop prerendering it") pass through instead of turning them into a 500.
    unstable_rethrow(err);
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error(err);
    return json({ error: "Something went wrong" }, 500);
  }
}
