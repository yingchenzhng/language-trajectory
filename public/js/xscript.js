// Transcript panel for the Trajectory page: the conversation as text, linked both ways to the picture.
//  - the word the time cursor is at is highlighted, words not reached yet are dimmed, the list follows playback
//  - clicking a word (or a turn's time) calls onPick(token) so the picture can jump there
//  - setFocus(token) marks the word the picture is pointing at
// Built lazily on first open (a two-hour conversation has tens of thousands of words).
import { esc } from './ui.js';

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function createTranscript(el, model, { onPick, onClose, l2name = 'Other language' }) {
  const toks = model.tokens;
  let built = false, T = 0, cur = -1, selIdx = -1, userScrollAt = 0, list = null, spans = [];
  const turnOf = new Map();                                  // turn id -> token indexes
  toks.forEach((t) => { if (!turnOf.has(t.turn)) turnOf.set(t.turn, []); turnOf.get(t.turn).push(t.i); });
  const mark = new Map();                                    // token index -> event class
  const put = (i, c, strong) => { if (strong || !mark.has(i)) mark.set(i, c); };
  for (const e of model.events) {
    if (e.type === 'switch') put(e.tokenIdx, 'ev-switch');
    else if (e.type === 'follow') put(e.tokenIdx, 'ev-follow');
    else if (e.type === 'repeat') put(e.tokenIdx, e.cross ? 'ev-repx' : 'ev-repeat', e.cross);
  }

  // last token whose start time is <= t (tokens are sorted by start time)
  const indexAt = (t) => {
    let lo = 0, hi = toks.length - 1, r = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (toks[m].t0 <= t) { r = m; lo = m + 1; } else hi = m - 1; }
    return r;
  };

  function build() {
    built = true;
    const rows = model.turns.map((tr) => {
      const idx = turnOf.get(tr.id) || [];
      let prevZh = false;
      const words = idx.map((i) => {
        const t = toks[i], zh = t.lang === (model.meta.secondaryLanguage || 'zh'), sp = i === idx[0] || (zh && prevZh) ? '' : ' ';
        prevZh = zh;
        return `${sp}<span class="xw ${zh ? 'zh' : 'en'}${t.filler ? ' fl' : ''} ${mark.get(i) || ''}" data-i="${i}">${esc(t.text)}</span>`;
      }).join('');
      return `<div class="xt" data-spk="${esc(tr.spk)}" data-first="${idx[0] ?? ''}"><button type="button" class="xs" data-first="${idx[0] ?? ''}"><b>${esc(tr.spk)}</b><em>${fmt(tr.t0)}</em></button><p>${words}</p></div>`;
    }).join('');
    el.innerHTML = `<div class="xhead"><span>Transcript</span><span class="xhr"><span class="muted-s">${model.turns.length} turns</span><button type="button" class="xclose" aria-label="Close transcript"></button></span></div>
      <p class="xkey"><span class="xw zh">${esc(l2name)}</span> underlined · English plain<br><span class="xmk sw">↔</span> switch <span class="xmk fo">→</span> follow <span class="xmk rx">↺</span> repeat across languages</p>
      <div class="xlist" id="xlist">${rows}</div>`;
    el.querySelector('.xclose').addEventListener('click', () => onClose && onClose());
    list = el.querySelector('.xlist');
    spans = list.querySelectorAll('.xw');
    list.addEventListener('click', (e) => {
      const w = e.target.closest('.xw'), s = e.target.closest('.xs');
      const i = w ? +w.dataset.i : s && s.dataset.first !== '' ? +s.dataset.first : -1;
      if (i >= 0) onPick(toks[i]);
    });
    ['wheel', 'touchmove', 'pointerdown'].forEach((ev) => list.addEventListener(ev, () => { userScrollAt = performance.now(); }, { passive: true }));
    const c = cur; cur = -1; paint(c);
    if (selIdx >= 0) { const s = selIdx; selIdx = -1; setFocus(toks[s]); }
  }

  const span = (i) => spans[i];
  // move the "reached" state (and the current-word mark) from the old index to the new one, touching only the words in between
  function paint(n) {
    if (!built) { cur = n; return; }
    const a = cur, b = n;
    if (a === b) return;
    if (a >= 0 && span(a)) span(a).classList.remove('cur');
    if (b > a) for (let i = a + 1; i <= b; i++) span(i) && span(i).classList.add('on');
    else for (let i = a; i > b; i--) span(i) && span(i).classList.remove('on');
    cur = b;
    if (b >= 0 && span(b)) span(b).classList.add('cur');
  }
  function reveal(i, force) {
    const s = span(i); if (!s || !list) return;
    if (!force && performance.now() - userScrollAt < 2500) return;   // do not fight the reader
    const r = s.getBoundingClientRect(), lr = list.getBoundingClientRect();
    if (force || r.top < lr.top + 24 || r.bottom > lr.bottom - 24) list.scrollTop += r.top - lr.top - lr.height * 0.35;
  }

  function setTime(t) {
    T = t;
    const n = indexAt(t);
    if (n === cur) return;
    paint(n);
    if (built && n >= 0) reveal(n, false);
  }
  function setFocus(tk) {
    if (built && selIdx >= 0 && span(selIdx)) span(selIdx).classList.remove('sel');
    selIdx = tk ? tk.i : -1;
    if (built && tk && span(tk.i)) { span(tk.i).classList.add('sel'); reveal(tk.i, true); }
  }
  return {
    open() { if (!built) build(); else { reveal(Math.max(cur, 0), true); } },
    setTime, setFocus,
    dispose() { el.innerHTML = ''; built = false; },
  };
}
