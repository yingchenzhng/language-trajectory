// Languages. English is the fixed language; every conversation pairs it with one other language.
// A word is told apart by its script (Mandarin, Japanese, Korean, Arabic). Spanish shares the Latin script with
// English, so it is told apart by accented letters and a list of common Spanish words (experimental).
const ES = new Set(('el la los las un una unos unas y o pero porque que qué como cómo cuando cuándo donde dónde quien quién cual cuál ' +
  'yo tú vos usted nosotros ellos ellas mi mis tu tus su sus nuestro nuestra me te se lo le les nos ' +
  'es soy eres somos son era fue ser estar estoy estás está estamos están estaba estuvo hay había tengo tienes tiene tenemos tienen tenía ' +
  'voy vas va vamos van iba hacer hago haces hace hacemos hacen puedo puedes puede podemos pueden quiero quieres quiere queremos quieren ' +
  'sé sabes sabe sabemos saben digo dices dice dicen veo ves ve vemos ven creo crees cree pienso piensa ' +
  'de del al en con sin por para sobre entre hasta desde hacia según durante ' +
  'sí si no ya muy más menos mucho mucha muchos muchas poco poca todo toda todos todas nada algo alguien nadie siempre nunca también tampoco ' +
  'aquí allí ahí ahora hoy ayer mañana luego después antes entonces bueno buena bien mal pues vale claro ' +
  'esto eso esta este esa ese estos esos estas esas aquello cosa cosas gente día días vez veces año años ' +
  'hola gracias adiós por favor amigo amiga trabajo casa familia tiempo vida otro otra otros otras mismo misma ' +
  'cuánto cuánta cuántos cuántas qué quién dónde cuándo').split(/\s+/));
export const LANGS = {
  zh: { name: 'Mandarin', code: 'ZH', re: /[一-鿿]/, seg: 'zh', chars: true },
  ja: { name: 'Japanese', code: 'JA', re: /[぀-ヿㇰ-ㇿ一-鿿]/, seg: 'ja', chars: true },
  ko: { name: 'Korean', code: 'KO', re: /[가-힯ᄀ-ᇿ㄰-㆏]/, seg: 'ko', chars: true },
  es: { name: 'Spanish', code: 'ES', re: null, seg: 'es', chars: false, experimental: true },
  ar: { name: 'Arabic', code: 'AR', re: /[؀-ۿݐ-ݿ]/, seg: 'ar', chars: false },
};
let active = 'zh';
export const activeLang = () => active;
export const setActiveLang = (k) => { active = LANGS[k] ? k : 'zh'; };
export function withLang(k, fn) { const prev = active; setActiveLang(k); try { return fn(); } finally { active = prev; } }
export const langInfo = (k = active) => LANGS[k] || LANGS.zh;

// is this word in the other language?
export function isL2(text, k = active) {
  const L = langInfo(k);
  if (L.re) return L.re.test(text);
  return /[ñáéíóúü¿¡]/i.test(text) || ES.has(String(text).toLowerCase());
}
// 'zh' = the other language, 'en' = English, 'other' = number or symbol   (the internal key stays 'zh' for every pair)
export function tagLanguage(text, k = active) {
  if (isL2(text, k)) return 'zh';
  if (/[A-Za-z]/.test(text)) return 'en';
  return 'other';
}
const segs = {};
export function segmenterFor(k = active) {
  const L = langInfo(k);
  if (!(L.seg in segs)) segs[L.seg] = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(L.seg === 'es' ? 'en' : L.seg, { granularity: 'word' }) : null;
  return segs[L.seg];
}
