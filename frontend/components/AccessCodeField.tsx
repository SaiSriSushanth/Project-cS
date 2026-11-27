"use client";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I: codes get read aloud and typed

function generate(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

/** Optional access code. With a code, a problem is private: started only by entering the code, never listed or shared. */
export function AccessCodeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="lbl" htmlFor="access-code">Access code (optional)</label>
      <div className="flex gap-1.5">
        <input id="access-code" className="field mono uppercase tracking-wider" value={value} maxLength={24} placeholder="Public: leave empty"
               onChange={(e) => onChange(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ""))} aria-describedby="access-code-help" />
        <button type="button" className="btn secondary sm h-auto flex-none" onClick={() => onChange(generate())}>Generate</button>
        {value && <button type="button" className="btn ghost sm flex-none" onClick={() => onChange("")}>Clear</button>}
      </div>
      <p id="access-code-help" className="mt-1 text-xs text-muted">
        {value ? "Private: candidates start it only with this code. It's hidden from the problem list and can't be shared to Community."
               : "Without a code the problem is public and listed for everyone."}
      </p>
    </div>
  );
}
