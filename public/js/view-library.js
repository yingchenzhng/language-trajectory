// Library: one sheet of icons. Each icon is one conversation (the 100 CS-Dialogue recordings and any you add);
// details appear on hover, actions on click.
import { $, esc, fmt, toast, downloadJSON, slug } from './ui.js';
import { listConversations, deleteConversation, storageMode } from './store.js';
import { runPipeline, loadMapping, featuresJSON } from './pipeline.js';
import { setCurrent, go, currentId } from './app.js';
import { mountMapping } from './view-mapping.js';
import { currentConversation } from './app.js';
import { requestEdit } from './view-collect.js';
import { LANGS } from './lang.js';
import { placeConversation, drawIcon, corpusItems, iconHex, speakerLine, ownSpeakers } from './space-icon.js';

let openMappingNext = false;
export const requestMapping = () => { openMappingNext = true; };

export async function show(root) {
  root.innerHTML = `
    <div class="wrap">
      <div class="actions"><button class="plus" id="lib-add" type="button" aria-label="Add a conversation" title="Add a conversation">+</button><button class="filterbtn" id="fbtn" type="button" aria-haspopup="dialog">Filters</button></div>
      <div id="lib-mapping" class="map-drawer" hidden></div>
      <div class="tiles" id="corpus-cards"><p class="meta">Loading…</p></div>
      <p class="meta corpus-note">Each icon is one conversation, the same point as in Space. Hover an icon for details and actions; click it to open its trajectory. Your own recordings come first${storageMode() === 'memory' ? ' (this window cannot keep them after it closes)' : ''}. CS-Dialogue: 100 two-person Mandarin–English conversations by BAAI, CC BY-NC-SA 4.0, non-commercial use with credit · <a class="link" href="https://huggingface.co/datasets/BAAI/CS-Dialogue" target="_blank" rel="noopener">Source</a></p>
    </div>`;
  $('#lib-add', root).addEventListener('click', (e) => window.dispatchEvent(new CustomEvent('lt-add-menu', { detail: { anchor: e.currentTarget } })));
  const box = $('#corpus-cards', root);

  // Mapping drawer: how a conversation is drawn, with a live preview of the current conversation
  const drawer = $('#lib-mapping', root);
  let mapCleanup = null;
  const closeMapping = () => { mapCleanup && mapCleanup(); mapCleanup = null; drawer.hidden = true; };
  const openMapping = async () => {
    mapCleanup && mapCleanup();
    const conv = await currentConversation();
    drawer.hidden = false;
    mapCleanup = mountMapping(drawer, conv);
    drawer.insertAdjacentHTML('afterbegin', '<button class="link map-close" type="button">Close</button>');
    $('.map-close', drawer).addEventListener('click', closeMapping);
  };
  if (location.hash === '#mapping' || openMappingNext) { openMappingNext = false; openMapping(); }

  // the person's own conversations (the built-in demo is not listed)
  const mine = [];
  const stored = (await listConversations()).filter((c) => c.id !== 'demo' && !c.builtin);
  for (const c of stored) {
    let p = null, res = null;
    try { res = runPipeline(c, loadMapping()); } catch { /* not enough words yet */ }
    try { p = { ...(await placeConversation(c)), solo: true, tile: true }; } catch { p = { solo: true, tile: true, size: 0.2, halo: 0.2, ring: 0.2, cluster: -1, near: [] }; }
    mine.push({ own: true, c, p, res });
  }
  let items = [];
  try { items = (await corpusItems()).map((x) => ({ own: false, c: x.conv, p: x.p })); }
  catch { if (!mine.length) { box.innerHTML = '<p class="meta">The CS-Dialogue map file was not found next to the page.</p>'; return; } }

  const topics = [...new Set([...items, ...mine].map((x) => x.c.topic))].filter(Boolean);
  let pinned = null;
  const langOf = (x) => (x.own ? (x.c.secondaryLanguage || x.c.lang2) || 'zh' : 'zh');
  const langs = Object.keys(LANGS);
  const lenOf = (x) => (x.own ? (x.res ? x.res.analysis.meta.duration / 60 : 0) : x.c.duration / 60);
  const maxLen = Math.max(1, Math.ceil(Math.max(...[...mine, ...items].map(lenOf))));
  const F = { src: new Set(), topic: new Set(), lang: new Set(), lo: 0, hi: maxLen };
  const matches = (x) => (!F.src.size || F.src.has(x.own ? 'mine' : 'corpus'))
    && (!F.topic.size || F.topic.has(x.c.topic))
    && (!F.lang.size || F.lang.has(langOf(x)))
    && (lenOf(x) === 0 || (lenOf(x) >= F.lo && lenOf(x) <= F.hi));
  const active = () => (F.src.size ? 1 : 0) + (F.topic.size ? 1 : 0) + (F.lang.size ? 1 : 0) + (F.lo > 0 || F.hi < maxLen ? 1 : 0);
  const tip = document.createElement('div'); tip.className = 'tile-tip'; document.body.appendChild(tip);
  const spk = (x) => { const t = speakerLine(x.own ? ownSpeakers(x.c) : x.c.speakers); return t ? `<span>${esc(t)}</span>` : ''; };
  const label = (x) => x.own
    ? `<b>${esc(x.c.title || 'Untitled')}</b><span>your recording · ${esc((LANGS[(x.c.secondaryLanguage || x.c.lang2)] || LANGS.zh).name)}–English${x.c.topic ? ' · ' + esc(x.c.topic) : ''}${x.res ? ` · ${fmt(x.res.analysis.meta.duration)} · ${x.res.analysis.stats.turns} turns` : ' · not enough words yet'}</span>${spk(x)}`
    : `<b>${esc(x.c.title.replace('CS-Dialogue ', 'Dialogue '))}</b><span>${esc(x.c.topic)} · Mandarin–English · ${Math.round(x.c.duration / 60)} min · ${x.c.words.toLocaleString()} words</span>${spk(x)}`;
  const actions = (x) => x.own
    ? `${canHover ? '' : `<button class="link" data-a="open" ${x.res ? '' : 'disabled'}>Trajectory</button>`}<button class="link" data-a="edit">Transcript</button><button class="link" data-a="preview">Mapping</button><button class="link" data-a="space" ${x.res ? '' : 'disabled'}>Space</button><button class="link" data-a="export" ${x.res ? '' : 'disabled'}>Data</button><button class="link" data-a="del">Delete</button>`
    : (canHover ? '' : '<button class="link" data-a="open">Trajectory</button>') + '<button class="link" data-a="edit">Transcript</button><button class="link" data-a="preview">Mapping</button><button class="link" data-a="space">Space</button>';
  const place = (el) => { const r = el.getBoundingClientRect(), w = tip.offsetWidth; tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px'; tip.style.top = (r.bottom + 8 + tip.offsetHeight > innerHeight ? r.top - tip.offsetHeight - 8 : r.bottom + 8) + 'px'; };
  const canHover = matchMedia('(hover: hover)').matches;
  let cur = null, hideT = 0;
  const hide = () => { clearTimeout(hideT); pinned = null; cur = null; tip.classList.remove('on', 'pin'); document.querySelectorAll('.tile.pinned').forEach((t) => t.classList.remove('pinned')); };
  const lateHide = () => { clearTimeout(hideT); hideT = setTimeout(hide, 220); };   // leaves time to move from the icon onto its card
  const openTraj = (x) => { setCurrent(x.c.id); hide(); go('trajectory'); };
  const showTip = (x, el, pin) => {
    clearTimeout(hideT); cur = x; pinned = pin ? x.c.id : null;
    document.querySelectorAll('.tile.pinned').forEach((t) => t.classList.remove('pinned')); if (pin) el.classList.add('pinned');
    tip.innerHTML = label(x) + `<div class="tip-actions">${actions(x)}</div>`;
    tip.classList.add('on', 'pin'); place(el);
  };
  tip.addEventListener('mouseenter', () => clearTimeout(hideT));
  tip.addEventListener('mouseleave', () => { if (canHover) lateHide(); });
  tip.onclick = async (ev) => {
    const b = ev.target.closest('[data-a]'); if (!b || b.disabled || !cur) return;
    const a = b.dataset.a, x = cur;
    if (a === 'del') {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Sure?'; return; }
      await deleteConversation(x.c.id); if (currentId() === x.c.id) setCurrent('demo'); hide(); show(root); return;
    }
    if (a === 'export') { downloadJSON(`${slug(x.c.title)}-features.json`, featuresJSON(x.c, x.res.analysis, loadMapping())); toast('Features file saved'); return; }
    if (a === 'preview') { setCurrent(x.c.id); hide(); await openMapping(); drawer.scrollIntoView({ block: 'nearest' }); return; }
    if (a === 'open') { openTraj(x); return; }
    if (a === 'space') (await import('./view-space.js')).selectConversation(x.c.id);
    setCurrent(x.c.id);
    hide();

    if (a === 'edit') {
      window.dispatchEvent(new Event('lt-open-editor'));
      return;
    }

    if (a === 'space') {
      (await import('./view-space.js')).selectConversation(x.c.id);
      go('space');
    }
  };

  const draw = () => {
    hide(); box.innerHTML = '';
    for (const x of [...mine, ...items]) {
      if (!matches(x)) continue;
      const el = document.createElement('button');
      el.className = 'tile' + (x.c.id === currentId() ? ' current' : '') + (x.own ? ' own' : ''); el.setAttribute('aria-label', x.c.title || 'Conversation');
      el.style.setProperty('--glow', iconHex(x.p)); el.innerHTML = '<canvas></canvas>';
      box.appendChild(el);
      requestAnimationFrame(() => drawIcon($('canvas', el), x.p));
      el.addEventListener('mouseenter', () => { if (canHover) showTip(x, el); });
      el.addEventListener('mouseleave', () => { if (canHover) lateHide(); });
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!canHover) showTip(x, el, true);   // on touch: tap shows the card, whose actions include Trajectory
      });
      el.addEventListener('dblclick', () => { if (canHover && !(x.own && !x.res)) openTraj(x); });   // with a mouse: double-click opens the trajectory
    }
  };
  document.addEventListener('click', onDoc); function onDoc(e) { if (pinned && !tip.contains(e.target)) hide(); }
  root.addEventListener('scroll', hide, true);
  // Filters drawer
  const fbtn = $('#fbtn', root);
  const dr = document.createElement('aside'); dr.className = 'fdrawer'; dr.setAttribute('role', 'dialog'); dr.setAttribute('aria-label', 'Filters'); dr.hidden = true;
  const chk = (grp, v, t) => `<label class="fchk"><input type="checkbox" data-g="${grp}" value="${esc(v)}"><span class="box"></span><span>${esc(t)}</span></label>`;
  const sec = (id, title, body, open) => `<section class="fsec${open ? ' open' : ''}" data-s="${id}"><button type="button" class="fhead" aria-expanded="${!!open}"><span>${title}</span><i></i></button><div class="fbody">${body}</div></section>`;
  dr.innerHTML = `<button class="fclose" type="button" aria-label="Close filters"></button><div class="finner">
    ${sec('src', 'Source', chk('src', 'mine', 'My recordings') + chk('src', 'corpus', 'CS-Dialogue (bundled)'), true)}
    ${sec('len', 'Length', `<div class="frange"><input type="range" id="f-lo" min="0" max="${maxLen}" step="1" value="0" aria-label="Minimum minutes"><input type="range" id="f-hi" min="0" max="${maxLen}" step="1" value="${maxLen}" aria-label="Maximum minutes"></div><div class="fvals"><span id="f-lov">0 min</span><span id="f-hiv">${maxLen} min</span></div>`, true)}
    ${sec('topic', 'Topics', topics.map((t) => chk('topic', t, t.replace(' topics', ''))).join(''), false)}
    ${sec('lang', 'Languages', langs.map((k) => chk('lang', k, (LANGS[k] || LANGS.zh).name + ' – English')).join(''), false)}
    <div class="ffoot"><span id="f-count" class="meta"></span><button type="button" class="link" id="f-clear">Clear all</button></div></div>`;
  document.body.appendChild(dr);
  const refresh = () => {
    const n = [...mine, ...items].filter(matches).length, a = active();
    $('#f-count', dr).textContent = n + ' conversation' + (n === 1 ? '' : 's');
    fbtn.textContent = a ? `Filters (${a})` : 'Filters';
    dr.querySelectorAll('.fsec').forEach((el) => {
      const k = el.dataset.s; const on = k === 'len' ? (F.lo > 0 || F.hi < maxLen) : F[k].size > 0;
      el.classList.toggle('used', on);
    });
    draw();
  };
  const setOpen = (v) => { dr.hidden = false; requestAnimationFrame(() => dr.classList.toggle('on', v)); if (!v) setTimeout(() => { if (!dr.classList.contains('on')) dr.hidden = true; }, 260); fbtn.setAttribute('aria-expanded', v); };
  fbtn.addEventListener('click', () => setOpen(!dr.classList.contains('on')));
  $('.fclose', dr).addEventListener('click', () => setOpen(false));
  const onKey = (e) => { if (e.key === 'Escape' && dr.classList.contains('on')) setOpen(false); };
  document.addEventListener('keydown', onKey);
  dr.addEventListener('click', (e) => { const h = e.target.closest('.fhead'); if (h) { const s2 = h.parentElement; h.setAttribute('aria-expanded', s2.classList.toggle('open')); } });
  dr.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.g) { t.checked ? F[t.dataset.g].add(t.value) : F[t.dataset.g].delete(t.value); }
    refresh();
  });
  const lo = $('#f-lo', dr), hi = $('#f-hi', dr);
  const range = (e) => {
    let a = +lo.value, b = +hi.value;
    if (a > b) { if (e.target === lo) lo.value = a = b; else hi.value = b = a; }
    F.lo = a; F.hi = b; $('#f-lov', dr).textContent = a + ' min'; $('#f-hiv', dr).textContent = b + ' min';
    dr.style.setProperty('--a', (a / maxLen * 100) + '%'); dr.style.setProperty('--b', (b / maxLen * 100) + '%');
    refresh();
  };
  lo.addEventListener('input', range); hi.addEventListener('input', range);
  dr.style.setProperty('--a', '0%'); dr.style.setProperty('--b', '100%');
  $('#f-clear', dr).addEventListener('click', () => {
    F.src.clear(); F.topic.clear(); F.lang.clear(); F.lo = 0; F.hi = maxLen; lo.value = 0; hi.value = maxLen;
    dr.querySelectorAll('input[type=checkbox]').forEach((c) => { c.checked = false; });
    dr.style.setProperty('--a', '0%'); dr.style.setProperty('--b', '100%');
    $('#f-lov', dr).textContent = '0 min'; $('#f-hiv', dr).textContent = maxLen + ' min'; refresh();
  });
  const mark = () => {};
  mark(); refresh();
  show.cleanup = () => { tip.remove(); dr.remove(); document.removeEventListener('keydown', onKey); document.removeEventListener('click', onDoc); mapCleanup && mapCleanup(); };
}
