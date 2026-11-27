"use client";
import { animate, motion, useInView, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

export { useReducedMotion };

/** Fades and lifts children in on mount (staggered by `delay`). Mount-based rather than scroll-based so content
 *  can never stay hidden when IntersectionObserver does not fire (print, screenshots, some embedded browsers). */
export function Reveal({ children, delay = 0, y = 20, className }: { children: React.ReactNode; delay?: number; y?: number; className?: string }) {
  return (
    <motion.div className={className} initial={{ opacity: 0, y }} animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 130, damping: 20, delay }}>
      {children}
    </motion.div>
  );
}

/** Counts to a value when visible and re-tweens when it changes. */
export function CountUp({ value, decimals = 0, className, duration = 1 }: { value: number; decimals?: number; className?: string; duration?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  const reduce = useReducedMotion();
  const from = useRef(0);
  const fmt = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  // The real value is in the markup from the first render (identical on server and client, and correct even if
  // the element never scrolls into view); after that the text is driven only through the ref.
  const [initial] = useState(() => fmt(value));
  const animated = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduce || !inView) { el.textContent = fmt(value); from.current = value; return; }
    const start = animated.current ? from.current : 0;
    animated.current = true;
    from.current = value;
    const c = animate(start, value, { duration, ease: [0.2, 0.8, 0.2, 1], onUpdate: (v) => { el.textContent = fmt(v); } });
    return () => c.stop();
  }, [inView, value, duration, reduce]); // eslint-disable-line react-hooks/exhaustive-deps
  return <span ref={ref} className={className}>{initial}</span>;
}

/** Tile wrapper. The pointer tilt was retired in the professional pass; kept as a plain wrapper so layouts stay intact. */
export function Tilt({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={`h-full ${className ?? ""}`}>{children}</div>;
}

/** Was a magnetic pointer effect; now a plain inline wrapper (professional pass). */
export function Magnetic({ children }: { children: React.ReactNode }) {
  return <div className="inline-block">{children}</div>;
}

export function Marquee({ items, className }: { items: string[]; className?: string }) {
  const row = <div aria-hidden>{items.map((t, i) => <span key={i} className="flex items-center gap-10">{t}<i className="size-2.5 rounded-full bg-current" /></span>)}</div>;
  return <div className={`marquee ${className ?? ""}`}>{row}{row}</div>;
}

const COLORS = ["#2347d9", "#e0a030", "#0f9f8a", "#d64f68", "#9db3ff"];
/** Confetti from a point. Used once: when every public test passes. Skips under reduced motion. */
export function burst(x = innerWidth / 2, y = innerHeight / 2, count = 34) {
  if (typeof document === "undefined" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (let i = 0; i < count; i++) {
    const el = document.createElement("i");
    const s = 6 + Math.random() * 7;
    Object.assign(el.style, { position: "fixed", left: `${x}px`, top: `${y}px`, width: `${s}px`, height: `${s * (Math.random() > 0.5 ? 1 : 0.45)}px`,
      background: COLORS[i % COLORS.length], borderRadius: Math.random() > 0.5 ? "50%" : "2px", pointerEvents: "none", zIndex: "9999" });
    document.body.appendChild(el);
    const a = Math.random() * Math.PI * 2, d = 80 + Math.random() * 170;
    el.animate(
      [{ transform: "translate(0,0) rotate(0)", opacity: 1 },
       { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d - 60}px) rotate(${Math.random() * 540}deg)`, opacity: 1, offset: 0.55 },
       { transform: `translate(${Math.cos(a) * d * 1.2}px, ${Math.sin(a) * d + 170}px) rotate(${Math.random() * 900}deg)`, opacity: 0 }],
      { duration: 1100 + Math.random() * 500, easing: "cubic-bezier(.2,.7,.3,1)" },
    ).onfinish = () => el.remove();
  }
}

export function useToast(): [string | null, (m: string) => void] {
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = (m: string) => { setMsg(m); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setMsg(null), 4200); };
  return [msg, show];
}

export function Toast({ msg }: { msg: string | null }) {
  return <div aria-live="polite">{msg ? <div className="toast" role="status">{msg}</div> : null}</div>;
}
