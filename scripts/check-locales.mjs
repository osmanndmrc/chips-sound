// Validates every src/locales/*.json against en.json: parses, has _meta.name and
// _meta.nativeName, keeps {placeholders} intact. Missing keys are reported but
// allowed (the app falls back to English for them).
import { readdirSync, readFileSync } from "node:fs";

const dir = new URL("../src/locales/", import.meta.url);
const read = (f) => JSON.parse(readFileSync(new URL(f, dir), "utf8"));
const leaves = (o, p = "", out = new Map()) => {
  for (const [k, v] of Object.entries(o)) {
    if (k === "_meta") continue;
    const key = p ? `${p}.${k}` : k;
    if (typeof v === "string") out.set(key, v);
    else if (v && typeof v === "object" && typeof v.other === "string") out.set(key, Object.values(v).join(" "));
    else leaves(v, key, out);
  }
  return out;
};
const holes = (s) => new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));

const en = leaves(read("en.json"));
let failed = false;
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  let data;
  try {
    data = read(f);
  } catch (e) {
    console.error(`✗ ${f}: not valid JSON (${e.message})`);
    failed = true;
    continue;
  }
  if (!data._meta?.name || !data._meta?.nativeName) {
    console.error(`✗ ${f}: _meta.name and _meta.nativeName are required`);
    failed = true;
  }
  const mine = leaves(data);
  const missing = [...en.keys()].filter((k) => !mine.has(k));
  for (const [k, v] of mine) {
    if (!en.has(k)) { console.warn(`  ${f}: unknown key ${k}`); continue; }
    const want = holes(en.get(k));
    for (const h of holes(v)) if (!want.has(h)) { console.error(`✗ ${f}: ${k} uses {${h}}, which English does not have`); failed = true; }
  }
  const pct = Math.floor(((en.size - missing.length) / en.size) * 100);
  console.log(`${missing.length ? "•" : "✓"} ${f}: ${pct}% (${missing.length} missing)`);
}
process.exit(failed ? 1 : 0);
