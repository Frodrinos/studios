import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

const require = createRequire(import.meta.url);
const packageDir = (name: string, from = require) => path.dirname(from.resolve(`${name}/package.json`));
const tesseractDir = packageDir('tesseract.js');
const tesseractCoreDir = packageDir('tesseract.js-core', createRequire(path.join(tesseractDir, 'package.json')));
const pdfjsDir = packageDir('pdfjs-dist');
const fflateDir = packageDir('fflate');

const FORBIDDEN_CDN_URL = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|mozilla\.github\.io)\//i;

/**
 * Strips unused remote CDN fallback URLs from tesseract.js so the built extension never contains remote-code
 * URLs (Chrome Web Store policy). Studios always supplies local extension URLs for workerPath, corePath and
 * langPath (src/ocr/engine.ts).
 */
const TESSERACT_CDN_URL = /https:\/\/cdn\.jsdelivr\.net\/npm\/(?:tesseract\.js(?:-core)?@v|@tesseract\.js-data\/)[^"'`)]*/g;

function stripTesseractCdn(source: string): string {
  return source.replace(TESSERACT_CDN_URL, '');
}

function stripTesseractCdnPlugin() {
  return {
    name: 'strip-tesseract-cdn',
    transform(code: string, id: string) {
      const normalized = id.replace(/\\/g, '/');
      if (normalized.endsWith('/tesseract.js/package.json')) {
        const { version } = JSON.parse(readFileSync(id, 'utf8')) as { version: string };
        return { code: `export const version = ${JSON.stringify(version)}; export default { version };`, map: null };
      }
      if (!normalized.includes('tesseract.js') || !TESSERACT_CDN_URL.test(code)) return null;
      TESSERACT_CDN_URL.lastIndex = 0;
      return { code: stripTesseractCdn(code), map: null };
    },
  };
}

/**
 * On-device text recognition for screen questions (src/ocr): the Tesseract worker, its LSTM-only WebAssembly
 * core (relaxed SIMD, in every Chrome Studios supports) and the integer "best" models for English, Russian and
 * Ukrainian are bundled, so nothing is downloaded at run time.
 */
const OCR_FILES = [
  { absoluteSrc: path.join(tesseractDir, 'dist/worker.min.js'), relativeDest: 'tesseract/worker.min.js' },
  ...['tesseract-core-relaxedsimd-lstm.js', 'tesseract-core-relaxedsimd-lstm.wasm'].map((file) => ({
    absoluteSrc: path.join(tesseractCoreDir, file),
    relativeDest: `tesseract/${file}`,
  })),
  ...['eng', 'rus', 'ukr'].map((lang) => ({
    absoluteSrc: path.join(packageDir(`@tesseract.js-data/${lang}`), `4.0.0_best_int/${lang}.traineddata.gz`),
    relativeDest: `tesseract/lang/${lang}.traineddata.gz`,
  })),
];

/** Bundled PDF.js worker and parser licenses (no CMaps, no remote URLs). */
const DOCS_FILES = [
  { absoluteSrc: path.join(pdfjsDir, 'build/pdf.worker.min.mjs'), relativeDest: 'pdfjs/pdf.worker.min.mjs' },
  { absoluteSrc: path.join(pdfjsDir, 'LICENSE'), relativeDest: 'licenses/pdfjs-dist.txt' },
  { absoluteSrc: path.join(fflateDir, 'LICENSE'), relativeDest: 'licenses/fflate.txt' },
];

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss(), stripTesseractCdnPlugin()],
  }),
  hooks: {
    // WXT lists a runtime-registered script's UI CSS with the script's matches, which the Zoom script
    // leaves empty (matches would turn into required host permissions). Its CSS is listed below instead.
    'build:manifestGenerated': (_wxt, manifest) => {
      const resources = manifest.web_accessible_resources as Array<string | { matches?: string[] }> | undefined;
      manifest.web_accessible_resources = resources?.filter(
        (entry) => typeof entry === 'string' || (entry.matches?.length ?? 1) > 0,
      ) as typeof manifest.web_accessible_resources;
    },
    'build:publicAssets': (_wxt, files) => {
      files.push(...OCR_FILES, ...DOCS_FILES);
    },
    'build:done': (wxt) => {
      const workerFile = path.join(wxt.config.outDir, 'tesseract/worker.min.js');
      // The distributed worker points to a development map we never ship.
      const cleaned = stripTesseractCdn(readFileSync(workerFile, 'utf8'))
        .replace(/\/\/# sourceMappingURL=worker\.min\.js\.map\s*$/, '');
      writeFileSync(workerFile, cleaned, 'utf8');

      // Assert zero remote CDN URLs in the bundled PDF.js worker.
      const pdfWorkerFile = path.join(wxt.config.outDir, 'pdfjs/pdf.worker.min.mjs');
      const pdfWorkerSource = readFileSync(pdfWorkerFile, 'utf8');
      if (FORBIDDEN_CDN_URL.test(pdfWorkerSource)) {
        throw new Error('Bundled pdf.worker.min.mjs contains a forbidden remote CDN URL.');
      }
    },
  },
  manifest: {
    name: '__MSG_extensionName__',
    short_name: 'Studios',
    description: '__MSG_extensionDescription__',
    default_locale: 'en',
    homepage_url: 'https://github.com/Frodrinos/studios',
    minimum_chrome_version: '140', // First Chrome with storage.local.setAccessLevel.
    action: {
      // Without a title the toolbar tooltip shows the long store name.
      default_title: '__MSG_actionTitle__',
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
        128: 'icon/128.png',
      },
    },
    // `scripting` registers the Zoom content script at runtime. `activeTab` lets the screen question capture
    // the call tab after a Studios shortcut or toolbar icon click. `offscreen` hosts the on-device text
    // recognition worker. None of them shows an install warning.
    permissions: ['storage', 'identity', 'scripting', 'activeTab', 'offscreen'],
    host_permissions: ['https://meet.google.com/*'],
    // Chrome's default extension page policy plus 'wasm-unsafe-eval', which the bundled text recognition engine
    // needs to compile its WebAssembly. Scripts still load only from the extension itself.
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
    optional_host_permissions: [
      // The Zoom web client, requested only when the user picks Zoom (src/zoom/access.ts).
      'https://*.zoom.us/*',
      'https://auth.openai.com/*',
      'https://api.openai.com/*',
      'https://api.anthropic.com/*',
      'https://generativelanguage.googleapis.com/*',
      'https://api.groq.com/*',
      'https://api.deepseek.com/*',
      'https://openrouter.ai/*',
      'https://*/*',
      'http://localhost/*',
      'http://127.0.0.1/*',
      'http://[::1]/*',
    ],
    // The overlay loads its fonts from a shadow root. The Zoom content script is registered at runtime,
    // so WXT does not list its overlay CSS: it is listed here like Meet's (no host access, no warning).
    web_accessible_resources: [
      {
        resources: ['fonts/*.woff2'],
        matches: ['https://meet.google.com/*', 'https://*.zoom.us/*'],
      },
      {
        resources: ['content-scripts/zoom.css'],
        matches: ['https://*.zoom.us/*'],
        use_dynamic_url: true,
      },
    ],
    commands: {
      'toggle-overlay': {
        suggested_key: { default: 'Alt+H' },
        description: '__MSG_toggleOverlayCommand__',
      },
      'answer-latest': {
        suggested_key: { default: 'Alt+A' },
        description: '__MSG_answerLatestCommand__',
      },
      // Alt+S is free in Chrome, Meet and the Zoom web client (only Zoom's desktop app uses it).
      'screen-question': {
        suggested_key: { default: 'Alt+S' },
        description: '__MSG_screenQuestionCommand__',
      },
      // 4th and last suggested shortcut: Alt+Q is free in Chrome, Google Forms and Moodle.
      'answer-test': {
        suggested_key: { default: 'Alt+Q' },
        description: '__MSG_answerTestCommand__',
      },
    },
  },
});
