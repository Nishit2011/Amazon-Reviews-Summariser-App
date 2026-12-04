import { TOP_ASPECTS, QUOTES_PER_SENTIMENT } from "./config.js";

// "Battery-Life!" and "battery life" should count as the same aspect.
export function normaliseAspect(s) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9& ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Turn the map step's per-review extractions into counts per aspect.
// This is the "count in code, not in the LLM" step.
//   extractions: [{ review_id, aspects: [{ aspect, sentiment, quote }] }]
//   reviews:     Map review_id -> { text, helpful_vote, ... } (what the model saw)
export function aggregate(extractions, reviews) {
  const byAspect = new Map();
  let droppedQuotes = 0;

  for (const ex of extractions) {
    const review = reviews.get(ex.review_id);
    if (!review) continue; // the model returned an id we never sent
    const seen = new Set(); // count each aspect once per review

    for (const a of ex.aspects) {
      const key = normaliseAspect(a.aspect);
      if (!key || seen.has(key)) continue;
      seen.add(key);

      let entry = byAspect.get(key);
      if (!entry) {
        entry = { aspect: key, positive: 0, negative: 0, mixed: 0, quotes: [] };
        byAspect.set(key, entry);
      }
      entry[a.sentiment]++;

      // Keep a quote only if it really appears in the review.
      const quote = a.quote.trim();
      if (quote && review.text.toLowerCase().includes(quote.toLowerCase())) {
        entry.quotes.push({ review_id: ex.review_id, sentiment: a.sentiment, quote, helpful: review.helpful_vote });
      } else {
        droppedQuotes++;
      }
    }
  }

  const ranked = [...byAspect.values()]
    .map((e) => ({ ...e, total: e.positive + e.negative + e.mixed }))
    .filter((e) => e.total >= 2)
    .sort((a, b) => b.total - a.total)
    .slice(0, TOP_ASPECTS);

  const aspects = ranked.map((e, i) => {
    const quotes = [];
    for (const s of ["positive", "negative", "mixed"]) {
      quotes.push(
        ...e.quotes
          .filter((q) => q.sentiment === s)
          .sort((a, b) => b.helpful - a.helpful)
          .slice(0, QUOTES_PER_SENTIMENT)
          .map(({ helpful, ...q }) => q),
      );
    }
    return { id: `A${i + 1}`, aspect: e.aspect, positive: e.positive, negative: e.negative, mixed: e.mixed, quotes };
  });

  return { aspects, droppedQuotes };
}

// Clean up the model's summary before saving: keep only review ids it was
// actually shown, and attach the real counts (from code) to each point.
export function finaliseSummary(raw, { allowedIds, aspects }) {
  const byId = new Map((aspects ?? []).map((a) => [a.id, a]));
  const fixPoint = (p) => {
    const aspect = byId.get(p.aspect_id);
    return {
      point: p.point,
      aspect: aspect ? aspect.aspect : null,
      mentions: aspect ? { positive: aspect.positive, negative: aspect.negative, mixed: aspect.mixed } : null,
      review_ids: [...new Set(p.review_ids)].filter((id) => allowedIds.has(id)),
    };
  };
  // A "pro" whose counts are mostly negative (or a "con" that is mostly
  // positive) contradicts the numbers shown next to it: drop it.
  const agrees = (side) => (p) =>
    !p.mentions ||
    (side === "pro" ? p.mentions.positive > p.mentions.negative : p.mentions.negative > p.mentions.positive);
  return {
    overview: raw.overview,
    pros: raw.pros.map(fixPoint).filter(agrees("pro")),
    cons: raw.cons.map(fixPoint).filter(agrees("con")),
    best_for: raw.best_for,
  };
}
