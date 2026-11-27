"use client";
import { useEffect, useState } from "react";
import { icons } from "@/components/icons";

/** Search field that reports its value after a short pause in typing. Esc or the clear button empties it. */
export function SearchBox({ onSearch, placeholder, label, initial = "" }: {
  onSearch: (q: string) => void; placeholder: string; label: string; initial?: string;
}) {
  const [value, setValue] = useState(initial);

  useEffect(() => {
    const t = setTimeout(() => onSearch(value.trim()), 250);
    return () => clearTimeout(t);
  }, [value, onSearch]);

  return (
    <div role="search" className="relative w-full sm:w-80">
      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted [&_svg]:size-4">{icons.search}</span>
      <input
        type="search" className="field sm pl-8 pr-8" value={value} placeholder={placeholder} aria-label={label}
        maxLength={80} onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape" && value) { e.preventDefault(); setValue(""); } }}
      />
      {value && (
        <button type="button" className="absolute right-1.5 top-1/2 -translate-y-1/2 px-1.5 text-lg leading-none text-muted hover:text-ink"
                onClick={() => setValue("")} aria-label="Clear search">×</button>
      )}
    </div>
  );
}
