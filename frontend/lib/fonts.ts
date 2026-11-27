import { Archivo, IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";

/** Archivo: display + numerals; its width axis (62-125) lets headlines run semi-expanded. */
export const display = Archivo({ subsets: ["latin"], variable: "--font-display", display: "swap", axes: ["wdth"] });
/** IBM Plex Sans: UI and body copy. */
export const body = IBM_Plex_Sans({ subsets: ["latin"], variable: "--font-body", display: "swap", weight: ["400", "500", "600", "700"] });
/** IBM Plex Mono: code and test values only. Also handed to Monaco by family name. */
export const mono = IBM_Plex_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap", weight: ["400", "500"] });
