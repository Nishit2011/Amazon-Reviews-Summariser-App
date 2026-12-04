// /c/Video_Games: first page, most reviewed first. Built ahead of time for
// every category.
import { Suspense } from "react";
import type { Metadata } from "next";
import { ListingSkeleton, ProductListing } from "@/components/ProductListing";
import { getCategories } from "@/lib/api";
import { categoryLabel } from "@/lib/format";

export async function generateStaticParams() {
  return (await getCategories()).map((c) => ({ category: c.category }));
}

export async function generateMetadata({ params }: PageProps<"/c/[category]">): Promise<Metadata> {
  return { title: categoryLabel((await params).category) };
}

async function Listing({ params }: Pick<PageProps<"/c/[category]">, "params">) {
  const { category } = await params;
  return <ProductListing category={category} sort="popular" page={1} />;
}

export default function CategoryPage({ params }: PageProps<"/c/[category]">) {
  return (
    <Suspense fallback={<ListingSkeleton />}>
      <Listing params={params} />
    </Suspense>
  );
}
