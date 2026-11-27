export const COMPONENTS = [
  { key: "prompt_quality", label: "Prompt quality", short: "Prompt", max: 40, cls: "c-pq", block: "block-tangerine" },
  { key: "prompt_improvement", label: "Prompt improvement", short: "Improvement", max: 10, cls: "c-pi", block: "block-sun" },
  { key: "test_cases", label: "Test cases", short: "Tests", max: 30, cls: "c-tc", block: "block-teal" },
  { key: "debug", label: "Debug test cases", short: "Debug", max: 20, cls: "c-db", block: "block-bubble" },
] as const;

export const compMeta = (key: string) => COMPONENTS.find((c) => c.key === key) ?? COMPONENTS[0];

/** One segment per score component; segment width = rubric weight, fill = share of it earned. */
export function ScoreBar({ points, height = 10 }: { points: Record<string, number>; height?: number }) {
  const label = COMPONENTS.map((c) => `${c.label} ${points[c.key] ?? 0} of ${c.max}`).join(", ");
  return (
    <div className="scorebar" style={{ gridTemplateColumns: COMPONENTS.map((c) => `${c.max}fr`).join(" "), height }} role="img" aria-label={label}>
      {COMPONENTS.map((c) => (
        <span key={c.key} title={`${c.label}: ${points[c.key] ?? 0}/${c.max}`}>
          <i className={c.cls} style={{ width: `${Math.min(100, ((points[c.key] ?? 0) / c.max) * 100)}%` }} />
        </span>
      ))}
    </div>
  );
}

export function ScoreKey() {
  return (
    <div className="key" aria-hidden>
      {COMPONENTS.map((c) => <span key={c.key}><i className={c.cls} />{c.short} {c.max}</span>)}
    </div>
  );
}
