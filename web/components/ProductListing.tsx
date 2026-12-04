// The category page: sidebar, sort tabs, product grid, pagination.
// Server component; everything comes from cached API calls (lib/api.ts).
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCategories, getProducts } from "@/lib/api";
import { categoryLabel, count, plural, price } from "@/lib/format";
import { PRODUCT_SORTS, type ProductCard, type ProductSort } from "@/lib/types";
import { Stars } from "./Stars";

export const listingHref = (category: string, sort: ProductSort = "popular", page = 1) =>
  sort === "popular" && page === 1 ? `/c/${category}` : `/c/${category}/${sort}/${page}`;

export async function ProductListing({ category, sort, page }: { category: string; sort: string; page: number }) {
  const categories = await getCategories();
  const current = categories.find((c) => c.category === category);
  if (!current || !(sort in PRODUCT_SORTS) || !Number.isInteger(page) || page < 1) notFound();
  const products = await getProducts(category, sort as ProductSort, page);
  if (page > 1 && page > products.total_pages) notFound();

  return (
    <div className="flex flex-col gap-6 md:flex-row">
      <nav aria-label="Categories" className="md:w-56 md:shrink-0">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone-500">Categories</h2>
        <ul className="flex gap-2 overflow-x-auto md:flex-col md:gap-1">
          {categories.map((c) => {
            const active = c.category === category;
            return (
              <li key={c.category} className="shrink-0">
                <Link
                  href={listingHref(c.category)}
                  aria-current={active ? "page" : undefined}
                  className={`block rounded-lg px-3 py-2 text-sm ${
                    active ? "bg-stone-900 text-white" : "bg-white text-stone-700 hover:bg-stone-100 md:bg-transparent"
                  }`}
                >
                  <span className="font-medium">{categoryLabel(c.category)}</span>
                  <span className={`block text-xs ${active ? "text-stone-300" : "text-stone-500"}`}>
                    {count(c.product_count)} products · {c.summary_count} summarised
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <section className="min-w-0 flex-1">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{categoryLabel(category)}</h1>
            <p className="text-sm text-stone-500">
              {plural(products.total, "product")}
              {sort === "rating" && " with 20+ reviews"}
            </p>
          </div>
          <div role="tablist" aria-label="Sort products" className="flex flex-wrap gap-1 rounded-lg bg-stone-200/60 p-1">
            {(Object.keys(PRODUCT_SORTS) as ProductSort[]).map((s) => (
              <Link
                key={s}
                role="tab"
                aria-selected={s === sort}
                href={listingHref(category, s)}
                className={`rounded-md px-3 py-1.5 text-sm ${
                  s === sort ? "bg-white font-medium shadow-sm" : "text-stone-600 hover:text-stone-900"
                }`}
              >
                {PRODUCT_SORTS[s]}
              </Link>
            ))}
          </div>
        </div>

        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {products.items.map((p, i) => (
            <li key={p.product_id}>
              <ProductTile product={p} priority={i < 4} />
            </li>
          ))}
        </ul>

        <Pagination category={category} sort={sort as ProductSort} page={page} totalPages={products.total_pages} />
      </section>
    </div>
  );
}

function ProductTile({ product: p, priority }: { product: ProductCard; priority: boolean }) {
  return (
    <Link
      href={`/p/${p.product_id}`}
      className="group flex h-full flex-col overflow-hidden rounded-xl border border-stone-200 bg-white transition hover:border-stone-300 hover:shadow-md"
    >
      <div className="relative aspect-square bg-white">
        {p.image ? (
          <Image
            src={p.image}
            alt=""
            fill
            priority={priority}
            sizes="(min-width: 1024px) 18vw, (min-width: 640px) 30vw, 45vw"
            className="object-contain p-3"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-stone-400">No image</div>
        )}
        {p.has_summary && (
          <span className="absolute left-2 top-2 rounded-full bg-violet-600 px-2 py-0.5 text-[11px] font-medium text-white">
            ✦ AI summary
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 border-t border-stone-100 p-3">
        <h3 className="line-clamp-2 text-sm leading-snug group-hover:underline">{p.title}</h3>
        <div className="mt-auto flex items-center gap-1.5 pt-1 text-xs text-stone-500">
          <Stars rating={p.avg_rating} />
          <span>{count(p.review_count)}</span>
        </div>
        <p className="text-sm font-semibold">{price(p.price) ?? <span className="font-normal text-stone-400">No price</span>}</p>
      </div>
    </Link>
  );
}

function Pagination({ category, sort, page, totalPages }: { category: string; sort: ProductSort; page: number; totalPages: number }) {
  if (totalPages <= 1) return null;
  // 1 … 4 5 [6] 7 8 … 6863
  const shown = new Set([1, totalPages]);
  for (let p = page - 2; p <= page + 2; p++) if (p >= 1 && p <= totalPages) shown.add(p);
  const pages = [...shown].sort((a, b) => a - b);

  const cls = "min-w-9 rounded-md px-3 py-1.5 text-center text-sm";
  return (
    <nav aria-label="Pages" className="mt-6 flex flex-wrap items-center justify-center gap-1">
      {page > 1 && (
        <Link href={listingHref(category, sort, page - 1)} className={`${cls} hover:bg-stone-200`}>
          ← Prev
        </Link>
      )}
      {pages.map((p, i) => (
        <span key={p} className="flex items-center gap-1">
          {i > 0 && p - pages[i - 1] > 1 && <span className="px-1 text-stone-400">…</span>}
          <Link
            href={listingHref(category, sort, p)}
            aria-current={p === page ? "page" : undefined}
            className={`${cls} ${p === page ? "bg-stone-900 text-white" : "hover:bg-stone-200"}`}
          >
            {count(p)}
          </Link>
        </span>
      ))}
      {page < totalPages && (
        <Link href={listingHref(category, sort, page + 1)} className={`${cls} hover:bg-stone-200`}>
          Next →
        </Link>
      )}
    </nav>
  );
}

export function ListingSkeleton() {
  return (
    <div className="grid animate-pulse grid-cols-2 gap-3 sm:grid-cols-3 md:ml-62 lg:grid-cols-4">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="aspect-[3/4] rounded-xl bg-stone-200" />
      ))}
    </div>
  );
}
