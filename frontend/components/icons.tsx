import type { ReactNode } from "react";

const I = (d: ReactNode) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);

export const icons = {
  start: I(<><path d="M5 4l14 8-14 8z" /></>),
  studio: I(<><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></>),
  scorecards: I(<><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8 15v-3M12 15V9M16 15v-5" /></>),
  review: I(<><path d="M4 5h11l5 5v9H4z" /><path d="M8 13l2.5 2.5L16 10" /></>),
  check: I(<path d="M5 12l5 5 9-10" />),
  play: I(<path d="M7 5l12 7-12 7z" />),
  send: I(<path d="M4 12l16-8-6 16-2-7z" />),
  download: I(<><path d="M12 4v11M7 10l5 5 5-5" /><path d="M5 20h14" /></>),
  flag: I(<><path d="M5 21V4M5 4h11l-2 4 2 4H5" /></>),
  lock: I(<><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>),
  // brand: a hand-drawn chat bubble wrapping code brackets
  brand: (
    <svg viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M8.2 7.5c7.5-2.1 17-2 23.6.2 3.4 1.2 4.6 4 4.4 9.2-.2 5.6-1.8 8.5-5.4 9.6-3.1 1-6.3 1.2-9.8 1.1L13 33.2l.9-6.1c-3.3-.4-6.2-1.4-7.6-3.6-1.5-2.4-1.7-7.4-.9-11 .5-2.5 1.2-4.2 2.8-5z" />
      <path d="M15.5 13.2l-4 4 4 4M24.5 13.2l4 4-4 4M21.6 11.6l-3.2 11.2" />
    </svg>
  ),
};
