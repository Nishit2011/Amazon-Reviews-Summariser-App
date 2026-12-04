// All the knobs for Step 4 in one place.

// Map step: a cheap model pulls aspects out of each review.
export const MAP_MODEL = "claude-haiku-5-5";
// Reduce step (and small products): the model that writes the summary.
// Haiku keeps this side project cheap (about 40x less than Opus). For more
// polished summaries, switch to "claude-sonnet-5-5" or "claude-opus-5-5".
export const REDUCE_MODEL = "claude-haiku-5-5";

// Products with this many reviews or fewer: send every review in one call.
export const DIRECT_MAX_REVIEWS = 50;
// Bigger products: put this many reviews through the map step, sampled across
// star ratings so the 1-star voices aren't drowned out by the 5-star ones.
export const MAP_SAMPLE_SIZE = 200;
// How many reviews go into one map request. Fewer requests = less repeated prompt.
export const REVIEWS_PER_MAP_REQUEST = 20;
// Very long reviews are cut to this many characters before sending.
export const MAX_REVIEW_CHARS = 2000;

// Skip products with too few reviews to be worth summarising.
export const MIN_REVIEWS = 10;
// How many aspects (after counting) the reduce step gets to see.
export const TOP_ASPECTS = 20;
// Quotes per aspect per sentiment handed to the reduce step.
export const QUOTES_PER_SENTIMENT = 2;

// Requests per Message Batch (the API allows up to 100,000 / 256 MB).
export const BATCH_CHUNK = 5000;

// Batch prices are half the normal rate. $ per million tokens, used only to
// print a cost estimate after each run.
export const BATCH_PRICES = {
  "claude-haiku-5-5": { input: 0.05, output: 0.25 },
  "claude-sonnet-5-5": { input: 1.0, output: 5.0 },
  "claude-opus-5-5": { input: 2.0, output: 10.0 },
};
