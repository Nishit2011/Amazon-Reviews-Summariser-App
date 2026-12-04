// Data for the pages, read straight from Postgres (lib/queries.ts). Every
// function is cached ('use cache'), so pages built from them are static and
// only refetch after the cache lifetime runs out: that is this app's ISR. The
// catalogue doesn't change, so an hour is plenty; new AI summaries show up
// within the hour.
import { cacheLife } from "next/cache";
import * as q from "./queries";
import type { ProductSort } from "./types";

export async function getCategories() {
  "use cache";
  cacheLife("hours");
  return q.listCategories();
}

export async function getProducts(category: string, sort: ProductSort, page: number) {
  "use cache";
  cacheLife("hours");
  return q.listProducts({ category, sort, page, pageSize: 24, hasSummary: false });
}

// Products with an AI summary: these product pages are built ahead of time.
export async function getSummarisedProductIds() {
  "use cache";
  cacheLife("hours");
  return q.summarisedProductIds();
}

export async function getProduct(id: string) {
  "use cache";
  cacheLife("hours");
  return q.getProduct(id);
}

export async function getSummary(id: string) {
  "use cache";
  cacheLife("hours");
  const s = await q.getSummary(id);
  return typeof s === "string" ? null : s;
}

// First page of reviews (most helpful), so the product page shows reviews
// immediately. Filtering and "show more" then happen in the browser.
export async function getFirstReviews(id: string) {
  "use cache";
  cacheLife("hours");
  return q.listReviews(id, { sort: "helpful", rating: null, ids: null, page: 1, pageSize: 20 });
}
