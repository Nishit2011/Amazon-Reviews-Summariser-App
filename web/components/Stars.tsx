// Five stars, filled to the rating (e.g. 4.3 fills four and a third).
export function Stars({ rating, size = "text-sm" }: { rating: number | null; size?: string }) {
  if (rating === null) return <span className={`${size} text-stone-400`}>No ratings</span>;
  const pct = `${(Math.max(0, Math.min(5, rating)) / 5) * 100}%`;
  return (
    <span
      role="img"
      aria-label={`${rating.toFixed(1)} out of 5 stars`}
      className={`relative inline-block whitespace-nowrap leading-none ${size}`}
    >
      <span className="text-stone-300">★★★★★</span>
      <span className="absolute inset-0 overflow-hidden text-amber-500" style={{ width: pct }}>
        ★★★★★
      </span>
    </span>
  );
}
