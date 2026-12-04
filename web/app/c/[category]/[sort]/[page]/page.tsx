// /c/Video_Games/rating/2: any sort, any page. The first page of each sort is
// built ahead of time; other pages are built on their first visit and then
// served from the cache (ISR).
import { Suspense } from "react";
import type { Metadata } from "next";
import { ListingSkeleton, ProductListing } from "@/components/ProductListing";
import { getCategories } from "@/lib/api";
import { categoryLabel } from "@/lib/format";
import { PRODUCT_SORTS } from "@/lib/types";

type Props = PageProps<"/c/[category]/[sort]/[page]">;

export async function generateStaticParams() {
  const categories = await getCategories();
  return categories.flatMap((c) =>
    Object.keys(PRODUCT_SORTS).map((sort) => ({ category: c.category, sort, page: "1" })),
  );
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { category, sort, page } = await params;
  const sortLabel = PRODUCT_SORTS[sort as keyof typeof PRODUCT_SORTS] ?? sort;
  return { title: `${categoryLabel(category)}: ${sortLabel}, page ${page}` };
}

async function Listing({ params }: Pick<Props, "params">) {
  const { category, sort, page } = await params;
  return <ProductListing category={category} sort={sort} page={/^\d+$/.test(page) ? Number(page) : NaN} />;
}

export default function SortedCategoryPage({ params }: Props) {
  return (
    <Suspense fallback={<ListingSkeleton />}>
      <Listing params={params} />
    </Suspense>
  );
}
