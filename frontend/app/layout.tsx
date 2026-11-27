import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { Chrome } from "@/components/Shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "CodeSavant",
  description: "AI-assisted coding assessments that score how well candidates guide, check and debug with AI, and how efficiently they use it.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@600;800&family=Caveat:wght@600;700&family=JetBrains+Mono:wght@400;600&family=Nunito:wght@400;600;700;800&display=swap"
        />
      </head>
      <body>
        {/* Wobble filters for box edges only (text stays sharp). Scale is a notch quieter than stock Sketchbook. */}
        <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden focusable="false">
          <filter id="wobble" x="-3%" y="-3%" width="106%" height="106%">
            <feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="2" seed="7" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="3.6" xChannelSelector="R" yChannelSelector="G" />
          </filter>
          <filter id="wobble-sm" x="-6%" y="-10%" width="112%" height="120%">
            <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="2" seed="3" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="2.2" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </svg>
        {/* URL-reading client hooks (usePathname/useParams) must sit under Suspense with Cache Components */}
        <Suspense fallback={<div className="skeleton" style={{ padding: 40 }}>Loading CodeSavant…</div>}>
          <Chrome>{children}</Chrome>
        </Suspense>
      </body>
    </html>
  );
}
