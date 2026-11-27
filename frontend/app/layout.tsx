import type { Metadata, Viewport } from "next";
import { Suspense, type ReactNode } from "react";
import { AuthGate, AuthProvider } from "@/components/Auth";
import { Nav } from "@/components/Nav";
import { body, display, mono } from "@/lib/fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "CodeSavant",
  description: "AI-assisted coding assessments that score how well candidates guide, check and debug with AI, and how efficiently they use it.",
};
export const viewport: Viewport = { themeColor: "#F4F6F9", viewportFit: "cover" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-brand focus:p-3 focus:font-bold focus:text-white">Skip to content</a>
        {/* URL-reading client hooks must sit under Suspense with Cache Components */}
        <AuthProvider>
          <Suspense fallback={null}><Nav /></Suspense>
          <main id="main" className="px-4 pb-32 pt-3 md:pl-32 md:pr-8 md:pb-14 md:pt-7">
            <div className="mx-auto max-w-[1240px]">
              <Suspense fallback={<div className="skeleton">Loading CodeSavant…</div>}><AuthGate>{children}</AuthGate></Suspense>
            </div>
          </main>
        </AuthProvider>
      </body>
    </html>
  );
}
