"use client";

/** Renders a reply's prose and fenced code blocks separately (plain text only; React escapes everything). */
function Rich({ text }: { text: string }) {
  const parts = text.split(/```(?:python|py)?\s*\n([\s\S]*?)```/);
  return (
    <>
      {parts.map((p, i) => i % 2 === 1
        ? <pre key={i} className="codeview my-2 max-h-[280px]">{p}</pre>
        : p.trim() && <p key={i} className="whitespace-pre-wrap">{p.trim()}</p>)}
    </>
  );
}

export function Transcript({ conversation }: { conversation: { n: number; phase: string; prompt: string; reply: string; quality: number | null }[] }) {
  if (!conversation.length) return <div className="empty">This assessment was solved without prompting the assistant.</div>;
  return (
    <ol className="flex flex-col gap-5">
      {conversation.map((c) => (
        <li key={c.n} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span className="num grid size-6 place-items-center bg-ink text-[11px] text-white">{c.n}</span>
            <span className="font-semibold">{c.phase === "debug" ? "Debugging prompt" : "Prompt"}</span>
            {c.quality !== null && <span className={`badge ${c.quality >= 0.75 ? "teal" : c.quality >= 0.5 ? "amber" : "rose"}`}>quality {Math.round(c.quality * 100)}%</span>}
          </div>
          <div className="msg user max-w-none self-stretch">{c.prompt}</div>
          {c.reply && <div className="msg bot max-w-none self-stretch text-[.86rem]"><Rich text={c.reply} /></div>}
        </li>
      ))}
    </ol>
  );
}
