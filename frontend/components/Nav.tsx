"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutGroup, motion } from "motion/react";
import { icons } from "./icons";

const ITEMS = [
  { href: "/", label: "Start", bg: "var(--tangerine)", icon: icons.start, match: (p: string) => p === "/" || p.startsWith("/session") },
  { href: "/studio", label: "Studio", bg: "var(--teal)", icon: icons.studio, match: (p: string) => p.startsWith("/studio") },
  { href: "/scorecards", label: "Scores", bg: "var(--lime)", icon: icons.scorecards, match: (p: string) => p.startsWith("/scorecards") || p.startsWith("/review") },
];

/** Brand mark: one circle per score component (prompt quality, improvement, tests, debug). */
export function Mark({ size = 32 }: { size?: number }) {
  return (
    <motion.svg viewBox="0 0 28 28" width={size} height={size} aria-hidden="true" whileHover={{ rotate: 180, scale: 1.1 }} transition={{ type: "spring", stiffness: 200, damping: 12 }}>
      <circle cx="9" cy="9" r="7" fill="var(--tangerine)" /><circle cx="19" cy="9" r="7" fill="var(--sun)" />
      <circle cx="9" cy="19" r="7" fill="var(--teal)" /><circle cx="19" cy="19" r="7" fill="var(--bubble)" />
    </motion.svg>
  );
}

export function Nav() {
  const path = usePathname();
  return (
    <LayoutGroup>
      <header className="flex items-center justify-between px-4 pb-1 pt-4 md:hidden">
        <Link href="/" className="flex items-center gap-2 font-display text-lg font-extrabold tracking-tight"><Mark size={28} />CodeSavant</Link>
      </header>

      <aside className="fixed inset-y-0 left-0 z-30 hidden w-24 flex-col items-center py-6 md:flex">
        <Link href="/" aria-label="CodeSavant home"><Mark size={40} /></Link>
        <nav aria-label="Main" className="mt-10 flex flex-col gap-3">
          {ITEMS.map((i) => {
            const on = i.match(path);
            return (
              <Link key={i.href} href={i.href} aria-current={on ? "page" : undefined}
                className="group relative grid w-[66px] place-items-center gap-0.5 rounded-[20px] py-2.5 text-[11px] font-bold">
                {on && <motion.span layoutId="dock-d" className="absolute inset-0 rounded-[20px] border-2 border-ink" style={{ background: i.bg, boxShadow: "3px 3px 0 var(--ink)" }} transition={{ type: "spring", stiffness: 380, damping: 28 }} />}
                <span className="relative transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:rotate-[-8deg] [&_svg]:size-[22px]">{i.icon}</span>
                <span className="relative">{i.label}</span>
              </Link>
            );
          })}
        </nav>
      </aside>

      <nav aria-label="Main" className="fixed inset-x-3 bottom-3 z-30 grid grid-cols-3 rounded-[26px] bg-ink p-1.5 pb-[max(.375rem,env(safe-area-inset-bottom))] shadow-[0_18px_40px_-10px_rgb(11_31_29/.6)] md:hidden">
        {ITEMS.map((i) => {
          const on = i.match(path);
          return (
            <Link key={i.href} href={i.href} aria-current={on ? "page" : undefined}
              className={`relative grid min-h-[48px] place-items-center gap-0.5 rounded-[20px] py-1.5 text-[10px] font-bold ${on ? "text-ink" : "text-white/85"}`}>
              {on && <motion.span layoutId="dock-m" className="absolute inset-0 rounded-[20px]" style={{ background: i.bg }} transition={{ type: "spring", stiffness: 380, damping: 28 }} />}
              <span className="relative [&_svg]:size-5">{i.icon}</span><span className="relative">{i.label}</span>
            </Link>
          );
        })}
      </nav>
    </LayoutGroup>
  );
}
