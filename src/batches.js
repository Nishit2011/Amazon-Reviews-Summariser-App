import Anthropic from "@anthropic-ai/sdk";
import { BATCH_CHUNK, BATCH_PRICES } from "./config.js";

// Picks up credentials from ANTHROPIC_API_KEY or your `ant auth login` profile.
export const client = new Anthropic();

// Send requests as one or more Message Batches. Returns the batch ids.
export async function submit(requests) {
  const ids = [];
  for (let i = 0; i < requests.length; i += BATCH_CHUNK) {
    const batch = await client.messages.batches.create({ requests: requests.slice(i, i + BATCH_CHUNK) });
    ids.push(batch.id);
  }
  return ids;
}

export async function status(id) {
  const b = await client.messages.batches.retrieve(id);
  return { ended: b.processing_status === "ended", counts: b.request_counts };
}

// Yields every result of a batch. Results come back in any order: always
// match them by custom_id.
export async function* results(id) {
  for await (const r of await client.messages.batches.results(id)) yield r;
}

// Turn one batch result into { data } or { error }, and add its token usage to `usage`.
export function parseResult(r, usage) {
  if (r.result.type !== "succeeded") {
    const detail = r.result.type === "errored" ? `: ${r.result.error?.error?.message ?? "unknown error"}` : "";
    return { error: `${r.result.type}${detail}` };
  }
  const msg = r.result.message;
  const u = (usage[msg.model] ??= { input: 0, output: 0 });
  u.input += msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0);
  u.output += msg.usage.output_tokens;

  if (msg.stop_reason === "refusal") return { error: "the model declined this request" };
  if (msg.stop_reason === "max_tokens") return { error: "answer was cut off (max_tokens)" };
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  try {
    return { data: JSON.parse(text) };
  } catch {
    return { error: "answer was not valid JSON" };
  }
}

export function estimateCost(usage) {
  let total = 0;
  for (const [model, u] of Object.entries(usage)) {
    const price = Object.entries(BATCH_PRICES).find(([m]) => model.startsWith(m))?.[1];
    if (price) total += (u.input * price.input + u.output * price.output) / 1e6;
  }
  return total;
}
