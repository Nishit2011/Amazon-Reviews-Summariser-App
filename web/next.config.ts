import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    // web/ is its own app, separate from the scripts' package.json one folder up.
    root: __dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  images: {
    // Product photos come straight from Amazon's image server, which already
    // serves them at a sensible size. Skipping Vercel's image optimisation
    // keeps the site inside the free plan's monthly allowance.
    unoptimized: true,
    remotePatterns: [{ protocol: "https", hostname: "m.media-amazon.com" }],
  },
  // The home page is simply the first category. Done here rather than with
  // redirect() in app/page.tsx, which dev mode reports as a render error.
  async redirects() {
    return [{ source: "/", destination: "/c/All_Beauty", permanent: false }];
  },
};

export default nextConfig;
