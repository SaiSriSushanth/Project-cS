"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { icons } from "./icons";

const NAV = [
  { href: "/", label: "Start assessment", short: "Start", icon: icons.start, page: "start" },
  { href: "/studio", label: "Challenge studio", short: "Studio", icon: icons.studio, page: "studio" },
  { href: "/scorecards", label: "Scorecards", short: "Scores", icon: icons.scorecards, page: "scorecards" },
];

function pageFor(path: string): string {
  if (path.startsWith("/session/")) return "workspace";
  if (path.startsWith("/review/")) return "review";
  return NAV.find((n) => n.href !== "/" && path.startsWith(n.href))?.page ?? "start";
}

export function Chrome({ children }: { children: ReactNode }) {
  const path = usePathname();
  const page = pageFor(path);
  return (
    <div className="app" data-page={page}>
      <a className="skip" href="#main">Skip to content</a>
      <header className="site">
        <Link href="/" className="brand" aria-label="CodeSavant home">
          {icons.brand}
          <span>CodeSavant</span>
        </Link>
        <nav aria-label="Main">
          {NAV.map((n) => {
            const active = n.page === page || (n.page === "scorecards" && page === "review") || (n.page === "start" && page === "workspace");
            return (
              <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined}>
                {n.icon}
                <span className="lbl-long">{n.label}</span>
                <span className="lbl-short">{n.short}</span>
              </Link>
            );
          })}
        </nav>
      </header>
      <main className="stage" id="main">{children}</main>
    </div>
  );
}

export function Topbar({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="topbar">
      <h1>{title}</h1>
      {children}
    </header>
  );
}
