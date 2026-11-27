/** Difficulty 1-10 as a coloured tag. Colour follows the tier, and the tier name is spelled out
 *  so the meaning never relies on colour alone. */
export const TIERS = [
  { max: 3, name: "Easy", cls: "diff-1" },
  { max: 5, name: "Medium", cls: "diff-2" },
  { max: 7, name: "Hard", cls: "diff-3" },
  { max: 9, name: "Expert", cls: "diff-4" },
  { max: 10, name: "Master", cls: "diff-5" },
] as const;

export function tierOf(d: number) {
  return TIERS.find((t) => d <= t.max) ?? TIERS[TIERS.length - 1];
}

export function DifficultyTag({ value, className = "" }: { value: number; className?: string }) {
  const d = Math.max(1, Math.min(10, Math.round(value || 3)));
  const t = tierOf(d);
  return (
    <span className={`badge ${t.cls} ${className}`} title={`Difficulty ${d} of 10 (${t.name})`}>
      <span aria-hidden data-stars>★</span>
      <span>{d}<span className="sr-only"> of 10 stars,</span> {t.name}</span>
    </span>
  );
}

/** 1-10 picker for forms: a select (keyboard and screen-reader friendly) with a live tag preview. */
export function DifficultyField({ value, onChange, id = "difficulty" }: { value: number; onChange: (v: number) => void; id?: string }) {
  return (
    <label htmlFor={id}>
      <span className="lbl">Difficulty</span>
      <span className="flex items-center gap-2">
        <select id={id} className="field" value={value} onChange={(e) => onChange(Number(e.target.value))}>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>{n} {n === 1 ? "star" : "stars"} ({tierOf(n).name})</option>
          ))}
        </select>
        <DifficultyTag value={value} className="flex-none" />
      </span>
    </label>
  );
}
