import type { Metadata } from "next";
import Link from "next/link";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "Review Summariser", template: "%s · Review Summariser" },
  description: "Product reviews with AI summaries you can check against the reviews behind them.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans">
        <header className="border-b border-stone-200 bg-white">
          <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3">
            <Link href="/" className="text-lg font-semibold tracking-tight">
              Review Summariser
            </Link>
            <span className="hidden text-sm text-stone-500 sm:inline">reviews, summarised and checkable</span>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">{children}</main>
        <footer className="border-t border-stone-200 py-4 text-center text-xs text-stone-500">
          Data:{" "}
          <a href="https://amazon-reviews-2023.github.io/" className="underline">
            Amazon Reviews 2023
          </a>{" "}
          (Hou et al., 2024, McAuley Lab, UCSD), used for learning and research. Not a commercial product. Summaries are
          AI-generated.
        </footer>
      </body>
    </html>
  );
}
