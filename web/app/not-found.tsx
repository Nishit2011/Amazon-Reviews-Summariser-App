import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <h1 className="text-2xl font-semibold">Not found</h1>
      <p className="mt-2 text-stone-500">That product or page doesn’t exist.</p>
      <Link href="/" className="mt-6 inline-block rounded-full bg-stone-900 px-5 py-2 text-sm text-white">
        Back to products
      </Link>
    </div>
  );
}
