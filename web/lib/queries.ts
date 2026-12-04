// The Step 5 API's database queries, now inside the Next.js app so the whole
// site deploys to Vercel as one project. Used two ways:
//   - by the REST endpoints in app/api/** (same URLs and JSON as before, under /api)
//   - directly by the pages (lib/api.ts), with no HTTP hop in between
import { pool } from "./db";
import type { Category, Histogram, Page, Product, ProductCard, Review, Summary } from "./types";

const PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;
// "Top rated" ignores products with only a handful of reviews: otherwise a
// product with one 5-star review would beat one with 4.8 stars from 10,000.
const RATING_SORT_MIN_REVIEWS = 20;

// Every ORDER BY comes from these lists, never from the URL, so the sort
// parameter can't be used to inject SQL.
const PRODUCT_ORDER = {
  popular: "p.review_count DESC, p.product_id",
  rating: "p.avg_rating DESC NULLS LAST, p.review_count DESC, p.product_id",
  price_low: "p.price ASC NULLS LAST, p.product_id",
  price_high: "p.price DESC NULLS LAST, p.product_id",
} as const;
const REVIEW_ORDER = {
  helpful: "helpful_vote DESC, review_id",
  recent: "reviewed_at DESC NULLS LAST, review_id",
  rating_high: "rating DESC, helpful_vote DESC, review_id",
  rating_low: "rating ASC, helpful_vote DESC, review_id",
} as const;
export type ProductOrder = keyof typeof PRODUCT_ORDER;
export type ReviewOrder = keyof typeof REVIEW_ORDER;

// ------------------------------------------------------------------ input checks

// A 4xx answer with our own message. Anything else becomes a plain 500.
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function wholeNumber(value: string | null, name: string, min: number, max: number | null, fallback: number | null) {
  if (value === null || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || (max !== null && n > max)) {
    throw new HttpError(400, `${name} must be a whole number from ${min}${max !== null ? ` to ${max}` : ""}`);
  }
  return n;
}

function oneOf<T extends string>(value: string | null, options: Record<T, unknown>, name: string, fallback: T): T {
  if (value === null || value === "") return fallback;
  if (!Object.hasOwn(options, value)) throw new HttpError(400, `${name} must be one of: ${Object.keys(options).join(", ")}`);
  return value as T;
}

// "?ids=12,34,56" -> [12, 34, 56]: the reviews behind one point of an AI summary.
function reviewIds(value: string | null) {
  if (value === null || value === "") return null;
  const ids = value.split(",").map(Number);
  if (ids.length > MAX_PAGE_SIZE || !ids.every((n) => Number.isInteger(n) && n > 0)) {
    throw new HttpError(400, `ids must be up to ${MAX_PAGE_SIZE} review ids separated by commas`);
  }
  return ids;
}

type Paging = { page: number; pageSize: number };
function paging(q: URLSearchParams): Paging {
  return {
    page: wholeNumber(q.get("page"), "page", 1, null, 1)!,
    pageSize: wholeNumber(q.get("page_size"), "page_size", 1, MAX_PAGE_SIZE, PAGE_SIZE)!,
  };
}

const pageOf = <T>({ page, pageSize }: Paging, total: number, items: T[]): Page<T> => ({
  page,
  page_size: pageSize,
  total,
  total_pages: Math.ceil(total / pageSize),
  items,
});

// Turn URL query parameters into checked options (throws HttpError 400).
export function productQuery(q: URLSearchParams) {
  return {
    category: q.get("category") || null,
    sort: oneOf<ProductOrder>(q.get("sort"), PRODUCT_ORDER, "sort", "popular"),
    hasSummary: q.get("has_summary") === "true",
    ...paging(q),
  };
}
export function reviewQuery(q: URLSearchParams) {
  return {
    sort: oneOf<ReviewOrder>(q.get("sort"), REVIEW_ORDER, "sort", "helpful"),
    rating: wholeNumber(q.get("rating"), "rating", 1, 5, null),
    ids: reviewIds(q.get("ids")),
    ...paging(q),
  };
}

// Postgres NUMERIC and BIGINT arrive as strings in Node; the ::float8 and
// ::int casts below turn them into plain numbers.

// ------------------------------------------------------------------ queries

async function productExists(id: string) {
  const { rowCount } = await pool.query("SELECT 1 FROM products WHERE product_id = $1", [id]);
  return (rowCount ?? 0) > 0;
}

export async function listCategories(): Promise<Category[]> {
  const { rows } = await pool.query(
    `SELECT p.category,
            count(*)::int             AS product_count,
            sum(p.review_count)::int  AS review_count,
            count(s.product_id)::int  AS summary_count
       FROM products p LEFT JOIN summaries s USING (product_id)
      GROUP BY p.category
      ORDER BY p.category`,
  );
  return rows;
}

export async function listProducts(o: ReturnType<typeof productQuery>): Promise<Page<ProductCard>> {
  const where: string[] = [];
  const args: unknown[] = [];
  if (o.category) {
    args.push(o.category);
    where.push(`p.category = $${args.length}`);
  }
  if (o.sort === "rating") where.push(`p.review_count >= ${RATING_SORT_MIN_REVIEWS}`);
  if (o.hasSummary) where.push("EXISTS (SELECT 1 FROM summaries s WHERE s.product_id = p.product_id)");
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const [count, items] = await Promise.all([
    pool.query(`SELECT count(*)::int AS n FROM products p ${whereSql}`, args),
    pool.query(
      `SELECT p.product_id, p.title, p.category, p.price::float8 AS price,
              p.avg_rating::float8 AS avg_rating, p.review_count, p.images[1] AS image,
              EXISTS (SELECT 1 FROM summaries s WHERE s.product_id = p.product_id) AS has_summary
         FROM products p
         ${whereSql}
        ORDER BY ${PRODUCT_ORDER[o.sort]}
        LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
      [...args, o.pageSize, (o.page - 1) * o.pageSize],
    ),
  ]);
  return pageOf(o, count.rows[0].n, items.rows);
}

// Star histogram, counted by the database.
async function ratingHistogram(id: string): Promise<Histogram> {
  const { rows } = await pool.query(
    "SELECT rating, count(*)::int AS n FROM reviews WHERE product_id = $1 GROUP BY rating",
    [id],
  );
  const hist: Histogram = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const r of rows) hist[String(r.rating) as keyof Histogram] = r.n;
  return hist;
}

export async function getProduct(id: string): Promise<Product | null> {
  const [{ rows }, histogram] = await Promise.all([
    pool.query(
      `SELECT p.product_id, p.title, p.category, p.main_category, p.price::float8 AS price,
              p.avg_rating::float8 AS avg_rating, p.review_count, p.images,
              p.average_rating::float8 AS amazon_avg_rating, p.rating_number AS amazon_rating_count,
              EXISTS (SELECT 1 FROM summaries s WHERE s.product_id = p.product_id) AS has_summary
         FROM products p WHERE p.product_id = $1`,
      [id],
    ),
    ratingHistogram(id),
  ]);
  return rows.length ? { ...rows[0], rating_histogram: histogram } : null;
}

// null when the product doesn't exist.
export async function listReviews(id: string, o: ReturnType<typeof reviewQuery>): Promise<Page<Review> | null> {
  const args = [id, o.rating, o.ids];
  const whereSql = `WHERE product_id = $1 AND ($2::smallint IS NULL OR rating = $2)
                      AND ($3::bigint[] IS NULL OR review_id = ANY($3))`;
  const [exists, count, items] = await Promise.all([
    productExists(id),
    pool.query(`SELECT count(*)::int AS n FROM reviews ${whereSql}`, args),
    pool.query(
      `SELECT review_id::int AS review_id, rating, title, text, helpful_vote,
              verified_purchase, reviewed_at
         FROM reviews
         ${whereSql}
        ORDER BY ${REVIEW_ORDER[o.sort]}
        LIMIT $4 OFFSET $5`,
      [...args, o.pageSize, (o.page - 1) * o.pageSize],
    ),
  ]);
  return exists ? pageOf(o, count.rows[0].n, items.rows) : null;
}

// The summary, or why there isn't one.
export async function getSummary(id: string): Promise<Summary | "no_summary" | "no_product"> {
  const { rows } = await pool.query(
    "SELECT product_id, summary, review_count, model, generated_at FROM summaries WHERE product_id = $1",
    [id],
  );
  if (rows.length) return rows[0];
  return (await productExists(id)) ? "no_summary" : "no_product";
}

export async function summarisedProductIds(): Promise<string[]> {
  const { rows } = await pool.query("SELECT product_id FROM summaries ORDER BY product_id");
  return rows.map((r) => r.product_id);
}
