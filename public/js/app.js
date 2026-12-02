// Shared app state: which conversation is open, and small helpers used by every page.
import { getConversation, settings } from './store.js';
import { demoConversation, tokensFromUtterances, turnsFromTokens } from './transcript.js';

let cur = settings.get('current', 'demo');        // kept in memory too, in case browser storage is blocked
export const currentId = () => cur;
export function setCurrent(id) { cur = id; settings.set('current', id); }
// ---- the bundled CS-Dialogue corpus (100 conversations, files stored beside the page) ----
let uttP = null;
export async function corpusConversation(id) {
  uttP ||= fetch('corpus/cs-dialogue-utterances.json').then((r) => { if (!r.ok) throw new Error('corpus not found'); return r.json(); }).catch((e) => { uttP = null; throw e; });
  const c = (await uttP).convs.find((x) => x.id === id);
  if (!c) return null;
  const tokens = tokensFromUtterances(c.u);
  return { id, builtin: true, corpus: true,
    topic: c.topic || '',
    secondaryLanguage: 'zh',
    lang2: 'zh', title: 'CS-Dialogue ' + id.slice(4).replace('-', ' × '), note: 'CS-Dialogue (BAAI), CC BY-NC-SA 4.0. Topic: ' + c.topic, created: 0, updated: 0, consent: true, speakers: ['A', 'B'], tokens, turns: turnsFromTokens(tokens) };
}
export async function currentConversation() {
  if (cur === 'demo') return demoConversation();
  if (cur.startsWith('csd-')) return (await corpusConversation(cur).catch(() => null)) || (setCurrent('demo'), demoConversation());
  return (await getConversation(cur)) || (setCurrent('demo'), demoConversation());
}
export const newId = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

let intent = false;

export const takeIntent = () => {
  const v = intent;
  intent = false;
  return v;
};

export const go = (route) => {
  if (route === 'trajectory') intent = true;
  location.hash = route;
};

export const when = (t) => (t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Built in');
