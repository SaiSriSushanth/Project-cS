"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutGroup, motion } from "motion/react";
import { icons } from "./icons";

const ITEMS = [
  { href: "/", label: "Start", icon: icons.start, match: (p: string) => p === "/" || p.startsWith("/session") },
  { href: "/studio", label: "Studio", icon: icons.studio, match: (p: string) => p.startsWith("/studio") },
  { href: "/scorecards", label: "Scores", icon: icons.scorecards, match: (p: string) => p.startsWith("/scorecards") || p.startsWith("/review") },
];

/** Brand mark: a 2x2 grid, one square per score component (prompt quality, improvement, tests, debug). */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 28 28" width={size} height={size} aria-hidden="true">
      <rect x="1" y="1" width="12" height="12" fill="var(--c-pq)" /><rect x="15" y="1" width="12" height="12" fill="var(--c-pi)" />
      <rect x="1" y="15" width="12" height="12" fill="var(--c-tc)" /><rect x="15" y="15" width="12" height="12" fill="var(--c-db)" />
    </svg>
  );
}

export function Nav() {
  const path = usePathname();
  return (
    <LayoutGroup>
      <header className="flex items-center justify-between border-b border-line bg-surface px-4 py-3 md:hidden">
        <Link href="/" className="flex items-center gap-2 font-display text-lg font-extrabold tracking-tight"><Mark size={24} />CodeSavant</Link>
      </header>

      <aside className="fixed inset-y-0 left-0 z-30 hidden w-24 flex-col items-center border-r border-line bg-surface py-6 md:flex">
        <Link href="/" aria-label="CodeSavant home"><Mark size={34} /></Link>
        <nav aria-label="Main" className="mt-10 flex flex-col gap-2">
          {ITEMS.map((i) => {
            const on = i.match(path);
            return (
              <Link key={i.href} href={i.href} aria-current={on ? "page" : undefined}
                className={`group relative grid w-[68px] place-items-center gap-1 py-2.5 text-[11px] font-semibold transition-colors ${on ? "text-white" : "text-muted hover:text-ink"}`}>
                {on && <motion.span layoutId="dock-d" className="absolute inset-0 bg-ink" transition={{ type: "spring", stiffness: 380, damping: 32 }} />}
                {on && <motion.span layoutId="dock-d-rule" className="absolute inset-y-0 left-0 w-[3px] bg-signal" transition={{ type: "spring", stiffness: 380, damping: 32 }} />}
                <span className="relative [&_svg]:size-[20px]">{i.icon}</span>
                <span className="relative">{i.label}</span>
              </Link>
            );
          })}
        </nav>
      </aside>

      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-3 border-t border-ink2 bg-ink pb-[env(safe-area-inset-bottom)] md:hidden">
        {ITEMS.map((i) => {
          const on = i.match(path);
          return (
            <Link key={i.href} href={i.href} aria-current={on ? "page" : undefined}
              className={`relative grid min-h-[54px] place-items-center gap-0.5 py-1.5 text-[10px] font-semibold ${on ? "text-white" : "text-white/65"}`}>
              {on && <motion.span layoutId="dock-m" className="absolute inset-x-0 top-0 h-[3px] bg-signal" transition={{ type: "spring", stiffness: 380, damping: 32 }} />}
              <span className="relative [&_svg]:size-5">{i.icon}</span><span className="relative">{i.label}</span>
            </Link>
          );
        })}
      </nav>
    </LayoutGroup>
  );
}
