"use client";

// The AI summary card and the review list, together because they share one
// filter: clicking a pro/con chip (or a histogram bar) filters the reviews.
// Chips use the evidence ids saved in Step 4, so readers can check every
// point against the reviews behind it.

import { useEffect, useRef, useState } from "react";
import { count, date, decodeEntities, plural } from "@/lib/format";
import { REVIEW_SORTS, type Histogram, type Page, type Review, type ReviewSort, type Summary, type SummaryPoint } from "@/lib/types";
import { Stars } from "./Stars";

type Evidence = { side: "pro" | "con"; index: number; point: SummaryPoint };
type Filter = { rating: number | null; sort: ReviewSort; evidence: Evidence | null };
type Loaded = { key: string; reviews: Review[]; page: number; total: number; totalPages: number; error?: string };

const DEFAULT_FILTER: Filter = { rating: null, sort: "helpful", evidence: null };
const filterKey = (f: Filter) => JSON.stringify([f.rating, f.sort, f.evidence?.point.review_ids ?? null]);

function reviewsUrl(productId: string, f: Filter, page: number) {
  const qs = new URLSearchParams({ sort: f.sort, page: String(page) });
  if (f.rating) qs.set("rating", String(f.rating));
  if (f.evidence) qs.set("ids", f.evidence.point.review_ids.join(","));
  return `/api/products/${encodeURIComponent(productId)}/reviews?${qs}`;
}

async function fetchReviews(url: string, signal?: AbortSignal): Promise<Page<Review>> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`The reviews didn't load (error ${res.status}).`);
  return res.json();
}

export function ReviewExplorer(props: {
  productId: string;
  totalReviews: number;
  histogram: Histogram;
  summary: Summary | null;
  firstReviews: Page<Review>;
}) {
  const { productId, summary, histogram, totalReviews, firstReviews } = props;
  const [filter, setFilter] = useState<Filter>(DEFAULT_FILTER);
  // The server already sent the default first page, so nothing loads at first.
  const [loaded, setLoaded] = useState<Loaded>({
    key: filterKey(DEFAULT_FILTER),
    reviews: firstReviews.items,
    page: 1,
    total: firstReviews.total,
    totalPages: firstReviews.total_pages,
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const listRef = useRef<HTMLElement>(null);

  const key = filterKey(filter);
  const loading = loaded.key !== key;

  // Whenever the filter changes, load its first page.
  useEffect(() => {
    if (loaded.key === key) return;
    const ctrl = new AbortController();
    fetchReviews(reviewsUrl(productId, filter, 1), ctrl.signal)
      .then((r) => setLoaded({ key, reviews: r.items, page: 1, total: r.total, totalPages: r.total_pages }))
      .catch((e: Error) => {
        if (e.name !== "AbortError") setLoaded({ key, reviews: [], page: 1, total: 0, totalPages: 0, error: e.message });
      });
    return () => ctrl.abort();
  }, [key, productId, filter, loaded.key]);

  async function loadMore() {
    setLoadingMore(true);
    try {
      const r = await fetchReviews(reviewsUrl(productId, filter, loaded.page + 1));
      setLoaded((l) => (l.key === key ? { ...l, reviews: [...l.reviews, ...r.items], page: l.page + 1 } : l));
    } catch (e) {
      setLoaded((l) => ({ ...l, error: (e as Error).message }));
    } finally {
      setLoadingMore(false);
    }
  }

  const scrollToList = () => listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });

  function showEvidence(side: "pro" | "con", index: number, point: SummaryPoint) {
    const same = filter.evidence?.side === side && filter.evidence.index === index;
    setFilter((f) => ({ ...f, rating: null, evidence: same ? null : { side, index, point } }));
    if (!same) scrollToList();
  }

  function showRating(rating: number | null) {
    setFilter((f) => ({ ...f, evidence: null, rating: f.rating === rating ? null : rating }));
  }

  return (
    <>
      <SummaryCard
        summary={summary}
        histogram={histogram}
        totalReviews={totalReviews}
        selected={filter.evidence}
        selectedRating={filter.rating}
        onPoint={showEvidence}
        onRating={(r) => {
          showRating(r);
          scrollToList();
        }}
      />

      <section ref={listRef} id="reviews" className="scroll-mt-4 rounded-2xl border border-stone-200 bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Reviews</h2>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Filter by stars" className="flex flex-wrap gap-1">
              {[null, 5, 4, 3, 2, 1].map((r) => {
                const active = filter.rating === r && !filter.evidence;
                return (
                  <button
                    key={r ?? "all"}
                    type="button"
                    aria-pressed={active}
                    onClick={() => showRating(r)}
                    className={`rounded-full border px-3 py-1 text-sm ${
                      active ? "border-stone-900 bg-stone-900 text-white" : "border-stone-300 hover:bg-stone-100"
                    }`}
                  >
                    {r === null ? "All" : `${r}★`}
                  </button>
                );
              })}
            </div>
            <label className="flex items-center gap-1.5 text-sm text-stone-600">
              Sort
              <select
                value={filter.sort}
                onChange={(e) => setFilter((f) => ({ ...f, sort: e.target.value as ReviewSort }))}
                className="rounded-md border border-stone-300 bg-white px-2 py-1 text-sm text-stone-900"
              >
                {(Object.keys(REVIEW_SORTS) as ReviewSort[]).map((s) => (
                  <option key={s} value={s}>
                    {REVIEW_SORTS[s]}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {filter.evidence && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm">
            <p>
              <span className="font-medium">
                {loading ? "The reviews" : `The ${plural(loaded.total, "review")}`} behind this{" "}
                {filter.evidence.side === "pro" ? "pro" : "con"}:
              </span>{" "}
              “{filter.evidence.point.point}”
            </p>
            <button
              type="button"
              onClick={() => setFilter((f) => ({ ...f, evidence: null }))}
              className="rounded-full border border-violet-300 bg-white px-3 py-1 text-violet-800 hover:bg-violet-100"
            >
              Show all reviews ✕
            </button>
          </div>
        )}

        <p className="mb-3 text-sm text-stone-500" aria-live="polite">
          {loading
            ? "Loading reviews…"
            : loaded.error
              ? loaded.error
              : `Showing ${count(loaded.reviews.length)} of ${plural(loaded.total, "review")}`}
        </p>

        <ul className={`flex flex-col divide-y divide-stone-100 transition-opacity ${loading ? "opacity-40" : ""}`}>
          {loaded.reviews.map((r) => (
            <ReviewItem key={r.review_id} review={r} />
          ))}
        </ul>

        {!loading && loaded.page < loaded.totalPages && (
          <div className="mt-4 text-center">
            <button
              type="button"
              onClick={loadMore}
              disabled={loadingMore}
              className="rounded-full border border-stone-300 px-5 py-2 text-sm font-medium hover:bg-stone-100 disabled:opacity-50"
            >
              {loadingMore ? "Loading…" : "Show more reviews"}
            </button>
          </div>
        )}
      </section>
    </>
  );
}

// ------------------------------------------------------------- summary card

function SummaryCard(props: {
  summary: Summary | null;
  histogram: Histogram;
  totalReviews: number;
  selected: Evidence | null;
  selectedRating: number | null;
  onPoint: (side: "pro" | "con", index: number, point: SummaryPoint) => void;
  onRating: (rating: number) => void;
}) {
  const { summary, histogram, totalReviews, selected, selectedRating, onPoint, onRating } = props;
  const s = summary?.summary;
  const source = !s
    ? null
    : s.method === "direct"
      ? `AI-generated from all ${plural(s.reviews_used, "review")}`
      : `AI-generated from a sample of ${count(s.reviews_used)} of ${plural(summary!.review_count, "review")}`;

  return (
    <section aria-labelledby="summary-heading" className="rounded-2xl border border-violet-200 bg-white p-5 shadow-sm">
      <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="summary-heading" className="text-lg font-semibold">
              What buyers say
            </h2>
            {source && (
              <span
                className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-medium text-violet-800"
                title={`Written by ${summary!.model} on ${date(summary!.generated_at)}`}
              >
                ✦ {source}
              </span>
            )}
          </div>

          {!s ? (
            <p className="text-sm text-stone-500">
              No AI summary for this product yet. Summaries were made for the most-reviewed products in each
              category; the star breakdown and all reviews are still here.
            </p>
          ) : (
            <>
              <p className="leading-relaxed text-stone-800">{s.overview}</p>
              {s.best_for.length > 0 && (
                <p className="flex flex-wrap items-center gap-1.5 text-sm">
                  <span className="text-stone-500">Best for</span>
                  {s.best_for.map((b) => (
                    <span key={b} className="rounded-full bg-stone-100 px-2.5 py-0.5">
                      {b}
                    </span>
                  ))}
                </p>
              )}
              <div className="grid gap-4 md:grid-cols-2">
                <PointList title="Pros" side="pro" points={s.pros} selected={selected} onPoint={onPoint} />
                <PointList title="Cons" side="con" points={s.cons} selected={selected} onPoint={onPoint} />
              </div>
              <p className="text-xs text-stone-500">
                Click a pro or con to read the reviews it came from. Mention counts are from the reviews the AI
                read, counted by code, not by the AI.
              </p>
            </>
          )}
        </div>

        <RatingBars histogram={histogram} total={totalReviews} selected={selectedRating} onRating={onRating} />
      </div>
    </section>
  );
}

function PointList(props: {
  title: string;
  side: "pro" | "con";
  points: SummaryPoint[];
  selected: Evidence | null;
  onPoint: (side: "pro" | "con", index: number, point: SummaryPoint) => void;
}) {
  const { title, side, points, selected, onPoint } = props;
  if (!points.length) return null;
  const pro = side === "pro";
  return (
    <div>
      <h3 className={`mb-2 text-sm font-semibold ${pro ? "text-emerald-700" : "text-rose-700"}`}>{title}</h3>
      <ul className="flex flex-col gap-2">
        {points.map((p, i) => {
          const active = selected?.side === side && selected.index === i;
          // A pro counts the positive mentions of its aspect, a con the negative ones.
          const n = p.mentions ? (pro ? p.mentions.positive : p.mentions.negative) : null;
          const breakdown = p.mentions
            ? `“${p.aspect}”: ${p.mentions.positive} positive, ${p.mentions.negative} negative, ${p.mentions.mixed} mixed mentions`
            : undefined;
          return (
            <li key={i}>
              <button
                type="button"
                aria-pressed={active}
                disabled={!p.review_ids.length}
                onClick={() => onPoint(side, i, p)}
                title={breakdown}
                className={`flex w-full items-start gap-2 rounded-xl border px-3 py-2 text-left text-sm transition disabled:cursor-default ${
                  pro
                    ? active
                      ? "border-emerald-600 bg-emerald-600 text-white"
                      : "border-emerald-200 bg-emerald-50 hover:border-emerald-400"
                    : active
                      ? "border-rose-600 bg-rose-600 text-white"
                      : "border-rose-200 bg-rose-50 hover:border-rose-400"
                }`}
              >
                <span aria-hidden className="mt-px">{pro ? "＋" : "−"}</span>
                <span className="flex-1">{p.point}</span>
                {n !== null && (
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                      active ? "bg-white/20" : pro ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"
                    }`}
                  >
                    {plural(n, "mention")}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RatingBars(props: { histogram: Histogram; total: number; selected: number | null; onRating: (r: number) => void }) {
  const { histogram, total, selected, onRating } = props;
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">Star ratings</h3>
      <p className="mb-3 text-xs text-stone-500">All {plural(total, "review")}, counted from the database</p>
      <ul className="flex flex-col gap-1.5">
        {([5, 4, 3, 2, 1] as const).map((star) => {
          const n = histogram[star];
          const pct = total ? Math.round((n / total) * 100) : 0;
          return (
            <li key={star}>
              <button
                type="button"
                aria-pressed={selected === star}
                onClick={() => onRating(star)}
                aria-label={`${star} stars: ${count(n)} reviews (${pct}%). Show these reviews.`}
                className={`flex w-full items-center gap-2 rounded-md px-1 py-0.5 text-sm hover:bg-stone-100 ${
                  selected === star ? "bg-amber-50 ring-1 ring-amber-300" : ""
                }`}
              >
                <span className="w-7 shrink-0 text-left">{star}★</span>
                <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-stone-200">
                  <span className="block h-full rounded-full bg-amber-500" style={{ width: `${pct}%` }} />
                </span>
                <span className="w-10 shrink-0 text-right tabular-nums text-stone-500">{pct}%</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- one review

function ReviewItem({ review: r }: { review: Review }) {
  const text = decodeEntities(r.text);
  const long = text.length > 600;
  const [open, setOpen] = useState(false);
  return (
    <li className="flex flex-col gap-1.5 py-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <Stars rating={r.rating} />
        {r.title && <h3 className="font-semibold">{decodeEntities(r.title)}</h3>}
      </div>
      <p className="text-xs text-stone-500">
        {date(r.reviewed_at)}
        {r.verified_purchase && <span className="ml-2 font-medium text-amber-700">Verified purchase</span>}
      </p>
      <p className={`whitespace-pre-line text-sm leading-relaxed text-stone-800 ${long && !open ? "line-clamp-5" : ""}`}>
        {text}
      </p>
      {long && (
        <button type="button" onClick={() => setOpen(!open)} className="self-start text-sm text-violet-700 hover:underline">
          {open ? "Show less" : "Read more"}
        </button>
      )}
      {r.helpful_vote > 0 && (
        <p className="text-xs text-stone-500">{count(r.helpful_vote)} {r.helpful_vote === 1 ? "person" : "people"} found this helpful</p>
      )}
    </li>
  );
}
