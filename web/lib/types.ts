// Shapes of what the Step 5 API returns.

export type Histogram = Record<"1" | "2" | "3" | "4" | "5", number>;

export interface Category {
  category: string;
  product_count: number;
  review_count: number;
  summary_count: number;
}

export interface Page<T> {
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
  items: T[];
}

export interface ProductCard {
  product_id: string;
  title: string;
  category: string;
  price: number | null;
  avg_rating: number | null;
  review_count: number;
  image: string | null;
  has_summary: boolean;
}

export interface Product extends Omit<ProductCard, "image"> {
  main_category: string | null;
  images: string[];
  rating_histogram: Histogram;
}

export interface Review {
  review_id: number;
  rating: number;
  title: string | null;
  text: string;
  helpful_vote: number;
  verified_purchase: boolean | null;
  reviewed_at: string | null;
}

export interface SummaryPoint {
  point: string;
  aspect: string | null;
  // Counted in code from the sampled reviews; null for small products.
  mentions: { positive: number; negative: number; mixed: number } | null;
  // The reviews the model cited for this point (Step 4 evidence).
  review_ids: number[];
}

export interface Summary {
  product_id: string;
  review_count: number;
  model: string;
  generated_at: string;
  summary: {
    overview: string;
    pros: SummaryPoint[];
    cons: SummaryPoint[];
    best_for: string[];
    method: "direct" | "map_reduce";
    reviews_used: number;
    rating_histogram: Histogram;
  };
}

export const PRODUCT_SORTS = {
  popular: "Most reviewed",
  rating: "Top rated",
  price_low: "Price: low to high",
  price_high: "Price: high to low",
} as const;
export type ProductSort = keyof typeof PRODUCT_SORTS;

export const REVIEW_SORTS = {
  helpful: "Most helpful",
  recent: "Most recent",
} as const;
export type ReviewSort = keyof typeof REVIEW_SORTS;
