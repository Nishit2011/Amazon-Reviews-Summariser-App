// /p/B01N3ASPNV: product info, then the AI summary card, then the reviews.
// Products with a summary are built ahead of time; any other product is built
// on its first visit and then served from the cache (ISR).
import { Suspense } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReviewExplorer } from "@/components/ReviewExplorer";
import { Stars } from "@/components/Stars";
import { getFirstReviews, getProduct, getSummarisedProductIds, getSummary } from "@/lib/api";
import { categoryLabel, plural, price } from "@/lib/format";

type Props = PageProps<"/p/[id]">;

export async function generateStaticParams() {
  return (await getSummarisedProductIds()).map((id) => ({ id }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = await getProduct((await params).id);
  return { title: product ? product.title.slice(0, 70) : "Product not found" };
}

async function ProductDetail({ params }: Pick<Props, "params">) {
  const { id } = await params;
  const [product, summary, firstReviews] = await Promise.all([getProduct(id), getSummary(id), getFirstReviews(id)]);
  if (!product || !firstReviews) notFound();
  const amount = price(product.price);

  return (
    <article className="flex flex-col gap-6">
      <nav className="text-sm text-stone-500">
        <Link href={`/c/${product.category}`} className="hover:underline">
          ← {categoryLabel(product.category)}
        </Link>
      </nav>

      <section className="grid grid-cols-1 gap-6 rounded-2xl border border-stone-200 bg-white p-5 md:grid-cols-[minmax(0,320px)_1fr]">
        <div className="relative aspect-square">
          {product.images[0] ? (
            <Image
              src={product.images[0]}
              alt={product.title}
              fill
              priority
              sizes="(min-width: 768px) 320px, 90vw"
              className="object-contain"
            />
          ) : (
            <div className="flex h-full items-center justify-center rounded-xl bg-stone-100 text-stone-400">No image</div>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-3 break-words">
          {product.main_category && (
            <p className="text-xs font-medium uppercase tracking-wide text-stone-500">{product.main_category}</p>
          )}
          <h1 className="text-xl font-semibold leading-snug md:text-2xl">{product.title}</h1>
          <div className="flex items-center gap-2 text-sm">
            <Stars rating={product.avg_rating} size="text-lg" />
            {product.avg_rating !== null && <span className="font-medium">{product.avg_rating.toFixed(1)}</span>}
            <a href="#reviews" className="text-stone-500 hover:underline">
              {plural(product.review_count, "review")}
            </a>
          </div>
          <p className="text-2xl font-semibold">{amount ?? <span className="text-base font-normal text-stone-400">Price not listed</span>}</p>
          {product.images.length > 1 && (
            <ul className="mt-2 flex gap-2 overflow-x-auto" aria-label="More photos">
              {product.images.slice(1, 6).map((src) => (
                <li key={src} className="relative size-16 shrink-0 rounded-lg border border-stone-200 bg-white">
                  <Image src={src} alt="" fill sizes="64px" className="object-contain p-1" />
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <ReviewExplorer
        productId={product.product_id}
        totalReviews={product.review_count}
        histogram={product.rating_histogram}
        summary={summary}
        firstReviews={firstReviews}
      />
    </article>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex animate-pulse flex-col gap-6">
      <div className="h-4 w-32 rounded bg-stone-200" />
      <div className="h-80 rounded-2xl bg-stone-200" />
      <div className="h-64 rounded-2xl bg-stone-200" />
    </div>
  );
}

export default function ProductPage({ params }: Props) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <ProductDetail params={params} />
    </Suspense>
  );
}
