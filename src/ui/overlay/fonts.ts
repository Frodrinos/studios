import { browser } from '#imports';

const STYLE_ELEMENT_ID = 'suflyor-inter-font-face';

function interFontFaceCss(): string {
  const cyrillic = browser.runtime.getURL('/fonts/inter-cyrillic-wght-normal.woff2');
  const latin = browser.runtime.getURL('/fonts/inter-latin-wght-normal.woff2');
  return `
@font-face {
  font-family: "Inter";
  font-style: normal;
  font-display: swap;
  font-weight: 100 900;
  src: url("${cyrillic}") format("woff2");
  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116;
}
@font-face {
  font-family: "Inter";
  font-style: normal;
  font-display: swap;
  font-weight: 100 900;
  src: url("${latin}") format("woff2");
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}`.trim();
}

/** Chromium ignores @font-face declared only inside a shadow root, so the overlay's fonts go on the host page. */
export function registerOverlayFonts(doc: Document = document): () => void {
  if (doc.getElementById(STYLE_ELEMENT_ID)) return () => {};
  const style = doc.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = interFontFaceCss();
  doc.head.appendChild(style);
  return () => style.remove();
}
