/**
 * Translations live in src/locales/<code>.json. Any file dropped there is picked
 * up at build time and offered in Settings › Language, so adding a language is
 * one JSON file and no code.
 *
 * A value is a string, or an object of plural forms ("one", "other", and for
 * languages that need them "zero", "two", "few", "many") chosen by the {n} param.
 * {name} placeholders are filled from params. Text may carry <b> and <br>.
 */

type Plural = Partial<Record<Intl.LDMLPluralRule, string>>;
type Dict = { [key: string]: string | Plural | Dict };

export interface LocaleMeta {
  code: string;
  name: string;
  nativeName: string;
  authors: string[];
  coverage: number; // 0..1, keys present compared to English
}

const FALLBACK = "en";
const files = import.meta.glob<{ default: Dict }>("./locales/*.json", { eager: true });

const dicts = new Map<string, Dict>();
for (const [path, mod] of Object.entries(files)) {
  const code = path.match(/([\w-]+)\.json$/)![1];
  dicts.set(code, mod.default);
}

let current = FALLBACK;
let rules = new Intl.PluralRules(FALLBACK);

const isPlural = (v: unknown): v is Plural =>
  !!v && typeof v === "object" && "other" in (v as object) && typeof (v as Plural).other === "string";

function lookup(dict: Dict | undefined, key: string): string | Plural | undefined {
  let node: unknown = dict;
  for (const part of key.split(".")) {
    if (!node || typeof node !== "object") return undefined;
    node = (node as Dict)[part];
  }
  return typeof node === "string" || isPlural(node) ? node : undefined;
}

function countLeaves(d: Dict, into: Set<string>, prefix = "") {
  for (const [k, v] of Object.entries(d)) {
    if (k === "_meta") continue;
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string" || isPlural(v)) into.add(key);
    else countLeaves(v as Dict, into, key);
  }
}

const escHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

type Params = Record<string, string | number>;

function format(key: string, params: Params | undefined, escapeParams: boolean): string {
  let v = lookup(dicts.get(current), key) ?? lookup(dicts.get(FALLBACK), key);
  if (v === undefined) return key;
  if (typeof v !== "string") {
    const n = Number(params?.n ?? 0);
    v = v[rules.select(n)] ?? v.other!;
  }
  if (!params) return v;
  return v.replace(/\{(\w+)\}/g, (m, name) => {
    if (!(name in params)) return m;
    const p = params[name];
    const s = typeof p === "number" ? p.toLocaleString(current) : p;
    return escapeParams ? escHtml(s) : s;
  });
}

/** For HTML: params are escaped, the message's own <b>/<br> stays. */
export const t = (key: string, params?: Params) => format(key, params, true);
/** Plain text, for textContent and labels. */
export const tx = (key: string, params?: Params) => format(key, params, false).replace(/<[^>]+>/g, "");
/** For attribute values. */
export const ta = (key: string, params?: Params) => escHtml(tx(key, params));

export const has = (key: string) => lookup(dicts.get(current), key) !== undefined || lookup(dicts.get(FALLBACK), key) !== undefined;

export function lang() {
  return current;
}

export function setLang(code: string) {
  current = dicts.has(code) ? code : FALLBACK;
  rules = new Intl.PluralRules(current);
  document.documentElement.lang = current;
}

/** The first of the system's preferred languages we have a file for. */
export function detectLang(): string {
  for (const l of navigator.languages ?? [navigator.language]) {
    const base = l.toLowerCase().split("-")[0];
    if (dicts.has(l)) return l;
    if (dicts.has(base)) return base;
  }
  return FALLBACK;
}

export function locales(): LocaleMeta[] {
  const ref = new Set<string>();
  countLeaves(dicts.get(FALLBACK) ?? {}, ref);
  return [...dicts].map(([code, d]) => {
    const meta = (d._meta ?? {}) as Record<string, unknown>;
    const have = new Set<string>();
    countLeaves(d, have);
    const covered = [...ref].filter((k) => have.has(k)).length;
    return {
      code,
      name: String(meta.name ?? code),
      nativeName: String(meta.nativeName ?? meta.name ?? code),
      authors: Array.isArray(meta.authors) ? meta.authors.map(String) : [],
      coverage: ref.size ? covered / ref.size : 1,
    };
  }).sort((a, b) => a.nativeName.localeCompare(b.nativeName));
}
