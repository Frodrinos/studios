/**
 * File-type classification, size limits, and security filters for Context document ingestion.
 */
import type { DocumentKind, SkipReason, SkippedFileEntry, StagingFileEntry } from './types';

export const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_OFFICE_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_PDF_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_ZIP_RAW_BYTES = 30 * 1024 * 1024;
/**
 * Largest image a document upload may decode for OCR: 32 MP (~128 MB of RGBA) keeps phone photos and
 * scans while bounding offscreen memory. Live Screen and Tests OCR are not limited by this.
 */
export const MAX_DOC_IMAGE_SOURCE_DIM = 12_000;
export const MAX_DOC_IMAGE_SOURCE_AREA = 32_000_000;
export const MAX_SELECTION_FILES = 200;
export const MAX_SELECTION_BYTES = 100 * 1024 * 1024;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 20 * 1024 * 1024;
export const MAX_ZIP_ENTRIES_INSPECTED = 2048;
export const MAX_ZIP_INCLUDED_FILES = 150;
export const MAX_ZIP_EXPANSION_RATIO = 100;
export const MAX_ZIP_RATIO_FLOOR_BYTES = 1 * 1024 * 1024;
export const MAX_PATH_DEPTH = 16;

export const MAX_OOXML_ENTRIES = 2048;
export const MAX_OOXML_PART_BYTES = 8 * 1024 * 1024;
export const MAX_OOXML_TOTAL_BYTES = 24 * 1024 * 1024;
export const MAX_XML_DEPTH = 64;

const IGNORED_DIRS = new Set([
  'node_modules', 'dist', 'vendor', 'venv', '__pycache__',
  'coverage', 'obj', 'third_party', 'bower_components', 'Pods', 'DerivedData',
]);

const LOCKFILES = new Set([
  'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'cargo.lock', 'poetry.lock',
  'composer.lock', 'gemfile.lock', 'go.sum', 'flake.lock', 'bun.lockb', 'bun.lock',
  'pipfile.lock', 'npm-shrinkwrap.json',
]);

const OUTPUT_DIRS = new Set(['build', 'out', 'bin', 'target', 'pkg']);
const ARTIFACT_RE = /\.(?:class|jar|o|obj|exe|dll|so|a|wasm|pdb|map|js|mjs|css)$/i;
const SECRET_FILENAME_RE =
  /^(?:\.env.*|env\.(?!(?:.*\.)?(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|php|sh|ps1|md|txt|pdf|docx?|pptx?)$).+|id_(?:rsa|dsa|ecdsa|ed25519).*|\.npmrc|\.netrc|\.pypirc|\.htpasswd|authorized_keys|known_hosts|kubeconfig|(?:service[-_]?account.*|client[-_]?secret.*|firebase-adminsdk.*|token|google-services)\.json|GoogleService-Info\.plist)$/i;
// Case-sensitive so that `secretsStudio` matches and `secretary` does not.
const CREDENTIAL_NAME_RE = /^(?:[Cc]redentials|CREDENTIALS|[Ss]ecrets?|SECRETS?)(?![a-z])/;
const CONFIG_EXT_RE = /\.(?:json|ya?ml|toml|ini|env|cfg|conf|config|properties|xml|txt|csv|tsv)$/i;
const SECRET_EXT_RE = /\.(?:pem|key|p12|pfx|jks|keystore|kdbx|secret|token|crt|cer|der|tfstate)(?:\.backup)?$/i;
// The body may sit on one line, separated by spaces or by escaped `\n` as in JSON key files.
const PRIVATE_KEY_BLOCK_RE =
  /-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY)-----(?:\s|\\[rn])*((?:[A-Za-z0-9-]+: [^\n]*\r?\n)*(?:\r?\n)?(?:[A-Za-z0-9+/=\s]|\\[rn])+?)(?:\s|\\[rn])*-----END \1-----/g;
const PEM_MIN_BODY_CHARS = 64;
const SECRET_TOKEN_RE =
  /(?<![A-Za-z0-9])(gh[pousr]_|github_pat_|AKIA|ASIA|sk-(?:proj-|ant-|or-v1-)?|[sr]k_(?:live|test)_|xox[baprs]-|hf_|glpat-|GOCSPX-|AIza|\d{6,12}:AA)([A-Za-z0-9_-]+)/g;
const JWT_RE = /eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g;
const URL_AUTH_RE = /(\b[a-z][a-z\d+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi;
// snake_case and UPPER_CASE names start after a non-alphanumeric; camelCase names (`userPassword`,
// `apiKey`) may follow a lower-case letter when they start with a capital.
const SECRET_FIELD = '(?:(?<![A-Za-z\\d])(?:aws_secret_access_key|password|passwd|pwd|secret(?:[_-]?[Kk]ey)?|token|api[_-]?[Kk]ey|private[_-]?[Kk]ey)' +
  '|(?<![A-Z\\d])(?:AWS_SECRET_ACCESS_KEY|PASSWORD|PASSWD|PWD|SECRET(?:[_-]?KEY)?|TOKEN|API[_-]?KEY|PRIVATE[_-]?KEY' +
  '|Password|Passwd|Pwd|Secret(?:[_-]?[Kk]ey)?|Token|Api[_-]?[Kk]ey|Private[_-]?[Kk]ey))';
// Preserve field names and delimiters. A colon needs a quoted value to avoid prose. An unquoted
// value must end the statement, so calls, indexing and arithmetic in student code stay intact.
const ASSIGNMENT_RE = new RegExp(
  `((${SECRET_FIELD})["']?\\]?[ \\t]*(?:=>|=(?!=)|:(?=[ \\t]*["'])|:(?=[ \\t]*[A-Za-z\\d+/]{40}))[ \\t]*)` +
    `("(?:\\\\.|[^"\\\\\\r\\n])*"|'(?:\\\\.|[^'\\\\\\r\\n])*'|[^\\s"'\`,;(){}[\\]<>]+(?=[ \\t]*(?:$|[;,}\\]#]|//)))`,
  'gm',
);
// YAML and properties lines such as `db_password: value`, also commented out, whose single unquoted
// value ends the line.
const LINE_ASSIGNMENT_RE = new RegExp(
  `^([ \\t]*(?:(?:#|//|--|;)[ \\t]*)?(?:- )?[\\w.-]*?(${SECRET_FIELD})[ \\t]*:[ \\t]+)([^\\s"'#]+)(?=[ \\t]*(?:#.*)?$)`,
  'gm',
);
const LITERAL_KEYWORD_RE = /^(?:none|null|nil|true|false|undefined|nan)$/i;
// Interpolation (`$VAR`, `${VAR}`, `%VAR%`, `{{ x }}`, `<value>`), short numbers, attribute paths.
const CODE_REFERENCE_RE = /^(?:[$%{<]|\d{1,4}$|[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$)/;
const TOKEN_MIN_BODY: ReadonlyArray<[RegExp, number]> = [
  [/^gh[pousr]_$/, 30],
  [/^github_pat_$/, 30],
  [/^(?:AKIA|ASIA)$/, 16],
  [/^sk-$/, 20],
  [/^sk-|^[sr]k_/, 12],
  [/^AIza/, 30],
  [/^\d+:AA$/, 30],
  [/^(?:hf_|glpat-|GOCSPX-)/, 12],
  [/^xox/, 10],
];
const SAMPLE_TOKEN_RE = /^(?:[\w-]+[-_]x{8,}|sk-your-[\w-]+|xox[baprs]-not-a-real-[\w-]+)$/i;
const PLACEHOLDER_RE = /x{4,}|\*{3,}|\.{3}|0{8,}|example|your|placeholder|redacted|dummy|sample|fake|changeme/i;
export const REDACTED_SECRET = '[REDACTED]';
const MINIFIED_RE = /\.(?:min|bundle|chunk)\.(?:js|mjs|cjs|css)$/i;
const SOURCEMAP_RE = /\.map$/i;

const TEXT_EXTS = new Set(['txt', 'md', 'markdown', 'rst', 'tex', 'csv', 'tsv']);

const CODE_EXT_LANG: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'tsx',
  jsx: 'jsx',
  py: 'python',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  hpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  cs: 'csharp',
  go: 'go',
  rs: 'rust',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  scala: 'scala',
  sql: 'sql',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  ps1: 'powershell',
  r: 'r',
  m: 'matlab',
  pas: 'pascal',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  vue: 'vue',
  svelte: 'svelte',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  xml: 'xml',
  ini: 'ini',
  cfg: 'ini',
  gradle: 'gradle',
  cmake: 'cmake',
};

const SPECIAL_CODE_NAMES: Record<string, string> = {
  makefile: 'makefile',
  dockerfile: 'dockerfile',
  'cmakelists.txt': 'cmake',
};

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp']);

export type ClassifiedFile =
  | { supported: true; kind: DocumentKind | 'zip'; language?: string; maxBytes: number }
  | { supported: false; reason: SkipReason; detail?: string };

/**
 * Validates and normalizes a relative path or filename.
 * Rejects absolute paths, drive prefixes, `..` segments, control chars, or excessive depth.
 */
export function sanitizeRelativePath(rawPath: string): { ok: true; path: string } | { ok: false; reason: SkipReason } {
  if (!rawPath || typeof rawPath !== 'string') return { ok: false, reason: 'unsafe-path' };
  if (/\p{Cc}/u.test(rawPath)) return { ok: false, reason: 'unsafe-path' };
  const unified = rawPath.replace(/\\/g, '/').trim();
  if (!unified || unified.startsWith('/') || /^[A-Za-z]:/.test(unified)) {
    return { ok: false, reason: 'unsafe-path' };
  }
  const segments = unified.split('/').filter((s) => s.length > 0);
  if (segments.length === 0 || segments.length > MAX_PATH_DEPTH) {
    return { ok: false, reason: 'unsafe-path' };
  }
  for (const seg of segments) {
    if (seg === '.' || seg === '..') return { ok: false, reason: 'unsafe-path' };
  }
  return { ok: true, path: segments.join('/') };
}

/**
 * Applies security and noise skip filters to a safe relative path (secrets, dot-dirs,
 * dependency/build trees, lockfiles, sourcemaps, minified bundles).
 */
export function checkPathSafety(safePath: string): SkipReason | null {
  const segments = safePath.split('/');
  const filename = segments.at(-1)!;
  const lowerFile = filename.toLowerCase();

  // Check directory segments (all except final filename).
  for (let i = 0; i < segments.length - 1; i++) {
    const dir = segments[i]!;
    if (dir.startsWith('.')) return 'dot-dir';
    if (OUTPUT_DIRS.has(dir) && ARTIFACT_RE.test(filename)) return 'ignored-dir';
    if (IGNORED_DIRS.has(dir) || IGNORED_DIRS.has(dir.toLowerCase())) return 'ignored-dir';
  }

  // Secret & credential files (checked before dot-file check so `.env` gets 'secret').
  const credentials = CREDENTIAL_NAME_RE.test(filename) && (!filename.includes('.') || CONFIG_EXT_RE.test(filename));
  if (SECRET_FILENAME_RE.test(filename) || credentials || SECRET_EXT_RE.test(filename)) {
    return 'secret';
  }
  if (filename.startsWith('.')) return 'dot-dir';
  if (LOCKFILES.has(lowerFile)) return 'lockfile';
  if (SOURCEMAP_RE.test(lowerFile)) return 'sourcemap';
  if (MINIFIED_RE.test(lowerFile)) return 'minified';
  return null;
}

/** Classifies a file by its filename/extension and returns its max allowed byte size. */
export function classifyFile(filename: string): ClassifiedFile {
  const base = filename.split('/').at(-1) ?? filename;
  const lower = base.toLowerCase();

  if (Object.hasOwn(SPECIAL_CODE_NAMES, lower)) {
    return { supported: true, kind: 'code', language: SPECIAL_CODE_NAMES[lower], maxBytes: MAX_TEXT_FILE_BYTES };
  }

  const dot = lower.lastIndexOf('.');
  const ext = dot > 0 ? lower.slice(dot + 1) : '';
  if (!ext) return { supported: false, reason: 'unsupported' };

  if (ext === 'docm' || ext === 'pptm' || ext === 'xlsm') {
    return { supported: false, reason: 'macro' };
  }
  if (ext === 'doc' || ext === 'ppt') {
    return { supported: false, reason: 'unsupported', detail: `legacy-${ext}` };
  }
  if (ext === 'pdf') return { supported: true, kind: 'pdf', maxBytes: MAX_PDF_FILE_BYTES };
  if (ext === 'docx') return { supported: true, kind: 'docx', maxBytes: MAX_OFFICE_IMAGE_BYTES };
  if (ext === 'pptx') return { supported: true, kind: 'pptx', maxBytes: MAX_OFFICE_IMAGE_BYTES };
  if (ext === 'zip') return { supported: true, kind: 'zip', maxBytes: MAX_ZIP_RAW_BYTES };
  if (IMAGE_EXTS.has(ext)) return { supported: true, kind: 'image', maxBytes: MAX_OFFICE_IMAGE_BYTES };
  if (TEXT_EXTS.has(ext)) return { supported: true, kind: 'text', maxBytes: MAX_TEXT_FILE_BYTES };
  if (Object.hasOwn(CODE_EXT_LANG, ext)) {
    return { supported: true, kind: 'code', language: CODE_EXT_LANG[ext], maxBytes: MAX_TEXT_FILE_BYTES };
  }
  return { supported: false, reason: 'unsupported' };
}

/** Whether a token body looks like a generated secret rather than documentation, a placeholder or an identifier. */
function looksLikeRealToken(prefix: string, body: string): boolean {
  const minBody = TOKEN_MIN_BODY.find(([re]) => re.test(prefix))?.[1] ?? 24;
  if (body.length < minBody) return false;
  if (/^(?:AKIA|ASIA)$/.test(prefix)) {
    // AWS access key ids are exactly 16 upper-case alphanumerics; `...EXAMPLE` is AWS's documented sample.
    if (!/^[0-9A-Z]{16}$/.test(body) || body.endsWith('EXAMPLE')) return false;
    return /\d/.test(body);
  }
  if (SAMPLE_TOKEN_RE.test(prefix + body)) return false;
  // These prefixes also start identifiers such as `hf_model_name` or `sk-loading-spinner`.
  // Generated keys contain a long run without separators.
  if (/^(?:sk-|[sr]k_|hf_)/.test(prefix)) {
    return body.split(/[-_]/).some((seg) => seg.length >= 20 || (seg.length >= 12 && /\d/.test(seg) && /[A-Za-z]/.test(seg)));
  }
  if (!prefix.startsWith('gh')) return true;
  if (PLACEHOLDER_RE.test(body)) return false;
  if (new Set(body).size < 8) return false;
  return /\d/.test(body) && /[a-z]/.test(body) && /[A-Z]/.test(body);
}

/**
 * Whether an assigned value is clearly not a stored secret: empty, already redacted, a documented
 * sample or, unquoted, a keyword, a variable reference, a short number, or a plain word assigned to
 * a lower-case code variable (`token = next_token`). Upper-case config keys redact any other value.
 */
function keepAssignedValue(field: string, body: string, quoted: boolean): boolean {
  if (!body || body === '[REDACTED' || body === REDACTED_SECRET || SAMPLE_TOKEN_RE.test(body)) return true;
  if (/^token$/i.test(field) && /^(?:EOF|EOL|IDENTIFIER|KEYWORD|NUMBER|STRING|OPERATOR|DELIMITER|WHITESPACE|COMMENT)$/.test(body)) return true;
  if (quoted) return false;
  if (LITERAL_KEYWORD_RE.test(body) || CODE_REFERENCE_RE.test(body)) return true;
  return /[a-z]/.test(field) && /^[A-Za-z_]+$/.test(body);
}

/**
 * Whether a header value such as a `Bearer`/`Basic` credential or an API key has the shape of a
 * generated secret rather than a word of prose (`Bearer tokens are…`, `Authorization: Bearer is…`):
 * base64 padding or `+`, a digit among letters, or base64-like mixed case.
 */
function looksLikeCredential(token: string): boolean {
  const value = token.replace(/\.+$/, '');
  if (/^(?:oauth|rfc)[-\d.]*$/i.test(value)) return false;
  if (/^[A-Za-z]{24,}$/.test(value)) return true;
  if (/^[A-Za-z]+(?:-[a-z]+)*$/.test(value) && !hasMixedCaseRuns(value)) return false;
  if (value.length >= 6 && /[+=]/.test(value)) return true;
  if (value.length < 8) return false;
  return (/\d/.test(value) && /[A-Za-z]/.test(value)) || /^\d{12,}$/.test(value) || hasMixedCaseRuns(value);
}

/** Two or more lower-to-upper case changes, as in base64 (`dXNlcjpwYXNz`), unlike `JavaScript`. */
function hasMixedCaseRuns(value: string): boolean {
  return (value.match(/[a-z][A-Z]/g)?.length ?? 0) >= 2;
}

/**
 * Whether a localized `пароль:`/`токен =` value is prose rather than a secret: a single word
 * (`Токен: лексема`, `Секрет = число`) or a short number. Quoted values and values with digits
 * or symbols (`Морква!4567`) are masked.
 */
function keepLocalizedValue(value: string): boolean {
  if (value === REDACTED_SECRET) return true;
  if (/^["']/.test(value)) return false;
  return /^\p{L}+(?:[-'ʼ’]\p{L}+)*$/u.test(value) || /^\d{1,4}$/.test(value);
}

/**
 * Replaces PEM private key blocks and recognizable access tokens with `[REDACTED]`, so a document that
 * merely contains a secret is still usable as context without the secret ever leaving the browser.
 */
export function redactSecrets(text: string): { text: string; redacted: number } {
  let redacted = 0;
  const withoutKeys = text.replace(PRIVATE_KEY_BLOCK_RE, (block: string, _label: string, body: string) => {
    const bodyChars = body
      .split(/\r?\n|\\n/)
      .filter((line) => !line.includes(':'))
      .join('')
      .replace(/[^A-Za-z0-9+/=]/g, '').length;
    if (bodyChars < PEM_MIN_BODY_CHARS) return block;
    redacted++;
    return REDACTED_SECRET;
  });
  const replace = () => {
    redacted++;
    return REDACTED_SECRET;
  };
  const withoutValues = withoutKeys
    .replace(/(\b(?:authorization[ \t]*:[ \t]*(?:basic|bearer)|bearer)[ \t]+)([\w.~+/\-=]+)(?![\w.~+/\-=])/gi,
      (match: string, lead: string, value: string) => looksLikeCredential(value) ? lead + replace() : match)
    .replace(/(\b(?:set-)?cookie[ \t]*:[ \t]*)(?!(?:name|key)=value\b)([!#$%&'*+\-.^`|~\w]+=[^\r\n]*)/gi,
      (match: string, lead: string, value: string) => value.includes(REDACTED_SECRET) ? match : lead + replace())
    .replace(/(\b(?:x-)?api[-_ ]key[ \t]*:[ \t]*)([\w.~+/\-=]+)(?![\w.~+/\-=])/gi,
      (match: string, lead: string, value: string) => looksLikeCredential(value) ? lead + replace() : match)
    .replace(/((?<![\p{L}\d_])(?:пароль|токен|ключ[ \t]+api|секрет)[ \t]*[:=][ \t]*)("[^"\r\n]+"|'[^'\r\n]+'|[^\s;]+(?=[ \t]*(?:;|$)))/gimu,
      (match: string, lead: string, value: string) => keepLocalizedValue(value) ? match : lead + replace())
    .replace(URL_AUTH_RE, (_, scheme: string) => scheme + replace() + '@')
    .replace(ASSIGNMENT_RE, (_, lead: string, field: string, value: string) => {
      const quote = /^["']/.test(value) ? value[0]! : '';
      const body = quote ? value.slice(1, -1) : value;
      return keepAssignedValue(field, body, Boolean(quote)) ? lead + value : lead + quote + replace() + quote;
    })
    .replace(LINE_ASSIGNMENT_RE, (_, lead: string, field: string, value: string) =>
      keepAssignedValue(field, value, false) ? lead + value : lead + replace())
    .replace(JWT_RE, replace);
  const withoutTokens = withoutValues.replace(SECRET_TOKEN_RE, (match: string, prefix: string, body: string) => {
    if (!looksLikeRealToken(prefix, body)) return match;
    redacted++;
    return REDACTED_SECRET;
  });
  return { text: redacted > 0 ? withoutTokens : text, redacted };
}

/** Whether `text` holds a PEM private key or a recognizable access token that `redactSecrets` would remove. */
export function containsSecretContent(text: string): boolean {
  return redactSecrets(text).redacted > 0;
}

/** Heuristic detector for single-line minified JS/CSS bundles not caught by filename. */
export function looksMinified(text: string, kind: DocumentKind, language?: string): boolean {
  if (kind !== 'code' || (language !== 'javascript' && language !== 'css')) return false;
  if (text.length < 4000) return false;
  const lines = text.split('\n');
  const maxLine = lines.reduce((m, l) => Math.max(m, l.length), 0);
  return maxLine > 4000 && lines.length < Math.max(5, text.length / 1500);
}

export type CheckedFile =
  | { ok: true; path: string; kind: DocumentKind | 'zip'; language?: string }
  | { ok: false; skip: SkippedFileEntry };

/** Path sanitization, secret/ignored/noise filters, file classification and the per-file byte cap. */
export function checkUploadedFile(entry: StagingFileEntry): CheckedFile {
  const rawPath = entry.relativePath?.trim() || entry.name;
  const clean = sanitizeRelativePath(rawPath);
  if (!clean.ok) return { ok: false, skip: { name: rawPath.slice(0, 120), reason: clean.reason } };
  const { path } = clean;
  const safety = checkPathSafety(path);
  if (safety) return { ok: false, skip: { name: path, reason: safety } };
  const classified = classifyFile(path);
  if (!classified.supported) {
    const { reason, detail } = classified;
    return { ok: false, skip: { name: path, reason, ...(detail ? { detail } : {}) } };
  }
  if (entry.blob.size > classified.maxBytes) return { ok: false, skip: { name: path, reason: 'too-large' } };
  return { ok: true, path, kind: classified.kind, language: classified.language };
}

/**
 * Pre-staging filter applied BEFORE writing any blobs to IndexedDB staging:
 * enforces the per-file checks above and selection-wide file-count and cumulative byte caps.
 */
export function filterStagingEntries(entries: readonly StagingFileEntry[]): {
  accepted: StagingFileEntry[];
  skipped: SkippedFileEntry[];
} {
  const accepted: StagingFileEntry[] = [];
  const skipped: SkippedFileEntry[] = [];
  let totalBytes = 0;

  for (const entry of entries) {
    const checked = checkUploadedFile(entry);
    if (!checked.ok) {
      skipped.push(checked.skip);
      continue;
    }
    const safePath = checked.path;
    const size = entry.blob.size;
    if (accepted.length >= MAX_SELECTION_FILES) {
      skipped.push({ name: safePath, reason: 'set-limit', detail: 'selection-file-cap' });
      continue;
    }
    if (totalBytes + size > MAX_SELECTION_BYTES) {
      skipped.push({ name: safePath, reason: 'too-large', detail: 'selection-byte-cap' });
      continue;
    }
    totalBytes += size;
    accepted.push({ ...entry, relativePath: safePath });
  }

  return { accepted, skipped };
}
