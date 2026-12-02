// English glosses for Mandarin words in hover tips. Data: public/data/zh-gloss.json (word -> [pinyin, gloss]),
// built by scripts/build-gloss.py. Lookup is by word only (no sentence context), so a gloss is approximate.
let dict = null, loading = null;
export function loadGloss() {
  if (dict) return Promise.resolve(dict);
  return loading || (loading = fetch('data/zh-gloss.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({})).then((d) => (dict = d)));
}
const clean = (s) => s.replace(/[\s，。！？、；：“”‘’"'（）()~…—\-.,!?;:]/g, '');
// returns { py, en } or null. Unknown words made only of known parts get "a + b".
export function glossFor(text) {
  if (!dict) return null;
  const w = clean(text); if (!w) return null;
  const hit = dict[w]; if (hit) return { py: hit[0], en: hit[1] };
  if (w.length < 2 || w.length > 6) return null;
  const parts = [];
  for (let i = 0; i < w.length;) {
    let found = null;
    for (let j = Math.min(w.length, i + 3); j > i; j--) { if (dict[w.slice(i, j)]) { found = [w.slice(i, j), dict[w.slice(i, j)]]; i = j; break; } }
    if (!found) return null;
    parts.push(found[1]);
  }
  if (parts.length < 2) return null;
  return { py: parts.map((p) => p[0]).join(' '), en: parts.map((p) => p[1].split(';')[0]).join(' + '), approx: true };
}
