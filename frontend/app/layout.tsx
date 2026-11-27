import type { Metadata, Viewport } from "next";
import { Albert_Sans, Bricolage_Grotesque } from "next/font/google";
import { Suspense, type ReactNode } from "react";
import { Nav } from "@/components/Nav";
import "./globals.css";

// Self-hosted by next/font; the CSS reads --font-display and --font-body.
const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-display", display: "swap", axes: ["opsz", "wdth"] });
const body = Albert_Sans({ subsets: ["latin"], variable: "--font-body", display: "swap" });

export const metadata: Metadata = {
  title: "CodeSavant",
  description: "AI-assisted coding assessments that score how well candidates guide, check and debug with AI, and how efficiently they use it.",
};
export const viewport: Viewport = { themeColor: "#F3F7F5", viewportFit: "cover" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-sun focus:p-3 focus:font-bold">Skip to content</a>
        {/* URL-reading client hooks must sit under Suspense with Cache Components */}
        <Suspense fallback={null}><Nav /></Suspense>
        <main id="main" className="px-4 pb-32 pt-3 md:pl-32 md:pr-8 md:pb-14 md:pt-7">
          <div className="mx-auto max-w-[1240px]">
            <Suspense fallback={<div className="skeleton">Loading CodeSavant…</div>}>{children}</Suspense>
          </div>
        </main>
      </body>
    </html>
  );
}
