// Transcript editor (opens as a sheet over the Trajectory page): correct who said what, when, and in which words. Edits save as you type.
import { $, esc, toast, downloadJSON, slug } from './ui.js';
import { quickStats, fmtTime, parseTime, fillTimes } from './transcript.js';
import { saveConversation, getAudio } from './store.js';
import { currentConversation, setCurrent, newId, go } from './app.js';
const TOPICS = [
      'personal topics', 'entertainment',
      'education', 'job', 'technology', 'sports'
    ];

export async function mountEditor(root, notes = [], { onNew } = {}) {
  const conv = await currentConversation();

  const languageCodes = {
    zh: 'CN',
    ja: 'JP',
    ko: 'KR',
    es: 'ES',
    ar: 'AR'
  };

  const secondary = conv.secondaryLanguage || conv.lang2 || 'zh';
  const L2 = {
    code: languageCodes[secondary] || secondary.toUpperCase()
  };


  const ro = !!conv.builtin;
  let audioURL = '', saveTimer = 0;
  const audioBlob = ro ? null : await getAudio(conv.id).catch(() => null);
  if (audioBlob) audioURL = URL.createObjectURL(audioBlob);

  root.innerHTML = `
    <div class="wrap">
      <p class="eyebrow">Transcript</p>
      <h2 id="r-title-h"></h2>
      ${ro ? `<p class="banner">This is a built-in conversation, so it is read-only. <button class="link" id="r-dup">Make an editable copy</button></p>` : ''}
      ${notes.map((n) => `<p class="banner">${esc(n)}</p>`).join('')}
      <div class="field"><label for="r-title">Title</label><input id="r-title" type="text" maxlength="80" ${ro ? 'disabled' : ''}></div>
      <div class="field"><label for="r-topic">Topic</label><select id="r-topic" class="sel" ${ro ? 'disabled' : ''}><option value="">Not set</option>${[...new Set([...TOPICS, conv.topic].filter(Boolean))].map((t) => `<option ${t === conv.topic ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
      ${ro ? '' : `<div class="field"><label>Speakers <span class="opt">optional</span></label><div class="spgrid">${['A', 'B'].map((k) => `<div class="sprow" data-s="${k}"><b>${k}</b><input data-f="name" type="text" maxlength="24" placeholder="Nickname or initials" aria-label="Speaker ${k} nickname"><select data-f="gender" aria-label="Speaker ${k} gender"><option value="">Gender</option><option>F</option><option>M</option><option>Other</option></select><select data-f="age" aria-label="Speaker ${k} age range"><option value="">Age</option>${['under 18', '18–24', '25–34', '35–44', '45–54', '55+'].map((x) => `<option>${x}</option>`).join('')}</select><input data-f="region" type="text" maxlength="40" placeholder="Region" aria-label="Speaker ${k} region"></div>`).join('')}</div></div>`}
      ${audioURL ? `<audio id="r-audio" controls src="${audioURL}"></audio><p class="hint">Play, pause where a turn starts, then press <b>Set start</b> on that row.</p>` : ''}
      <p class="hint">Mark pauses inside a turn with <code>~</code> (short) or <code>~~</code> (long). Clear an end time to let it follow the text. <span id="r-sum"></span></p>
      <div class="actions top">
        ${onNew ? '<button class="btn ghost" id="r-new" type="button">New conversation</button>' : ''}
        <button class="btn" id="r-open" type="button">View trajectory</button>${ro ? '' : '<button class="btn ghost" id="r-space" type="button">Show in Space</button>'}
        ${ro ? '' : '<button class="btn ghost" id="r-add" type="button">Add turn</button><button class="btn ghost" id="r-fill" type="button">Fill in times</button><button class="link" id="r-export" type="button">Export transcript</button>'}
        <span id="r-saved" class="hint"></span>
      </div>
      <div id="r-rows" class="rows"></div>
    </div>`;
  const rows = $('#r-rows', root), titleIn = $('#r-title', root), saved = $('#r-saved', root);
  const player = $('#r-audio', root);
  titleIn.value = conv.title || '';
  $('#r-title-h', root).textContent = conv.title || 'Untitled';
  conv.turns = conv.turns.map((t) => ({ ...t }));
  // who the speakers are (optional, like the speaker details that come with the CS-Dialogue conversations)
  conv.speakerInfo = conv.speakerInfo || { A: {}, B: {} };
  root.querySelectorAll('.sprow').forEach((row) => {
    const info = (conv.speakerInfo[row.dataset.s] ||= {});
    row.querySelectorAll('[data-f]').forEach((el) => {
      el.value = info[el.dataset.f] || '';
      el.addEventListener('input', () => { info[el.dataset.f] = el.value.trim(); save(); });
    });
  });

  const save = () => {
    if (ro) return;
    saved.textContent = 'Saving…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      conv.updated = Date.now();
      try { await saveConversation(conv); saved.textContent = 'Saved'; } catch (e) { saved.textContent = 'Could not save'; }
    }, 400);
  };
  const summary = () => {
    const s = conv.turns.reduce((a, t) => { const q = quickStats(t.text); a.zh += q.zh; a.en += q.en; a.sw += q.switches; return a; }, { zh: 0, en: 0, sw: 0 });
    $('#r-sum', root).textContent = `${conv.turns.length} turns · ${s.zh} non-English words · ${s.en} English words · ${s.sw} switches inside turns`;
  };
  const resize = (ta) => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };

  function render() {
    const est = fillTimes(conv.turns);
    rows.innerHTML = '';
    conv.turns.forEach((t, i) => {
      const q = quickStats(t.text);
      const row = document.createElement('div');
      row.className = 'trow spk' + t.spk;
      row.innerHTML = `
        <div class="tcol1"><span class="num">${i + 1}</span>
          <button class="spk" data-a="spk" title="Switch speaker" ${ro ? 'disabled' : ''}>${t.spk}</button></div>
        <div class="tcol2">
          <textarea rows="1" spellcheck="false" ${ro ? 'readonly' : ''}>${esc(t.text)}</textarea>
          <div class="tmeta"><span class="cnt">${q.zh} ${L2.code} · ${q.en} EN · ${q.switches} sw</span></div>
        </div>
        <div class="tcol3">
          <label>Start<input data-k="t0" value="${Number.isFinite(t.t0) ? fmtTime(t.t0) : ''}" placeholder="${fmtTime(est[i].t0)}" inputmode="decimal" ${ro ? 'disabled' : ''}></label>
          <label>End<input data-k="t1" value="${Number.isFinite(t.t1) ? fmtTime(t.t1) : ''}" placeholder="${fmtTime(est[i].t1)}" inputmode="decimal" ${ro ? 'disabled' : ''}></label>
          ${ro ? '' : `<div class="tact">${player ? '<button class="link" data-a="s0">Set start</button><button class="link" data-a="s1">Set end</button>' : ''}<button class="link" data-a="ins">Insert below</button><button class="link" data-a="del">Delete</button></div>`}
        </div>`;
      const ta = $('textarea', row);
      ta.addEventListener('input', () => {
        t.text = ta.value; resize(ta);
        const s = quickStats(t.text); $('.cnt', row).textContent = `${s.zh} ${L2.code} · ${s.en} EN · ${s.switches} sw`;
        summary(); save();
      });
      row.addEventListener('change', (e) => {
        const k = e.target.dataset.k; if (!k) return;
        const v = e.target.value.trim();
        t[k] = v === '' ? NaN : parseTime(v);
        if (v !== '' && !Number.isFinite(t[k])) { t[k] = NaN; toast('Times look like 1:23.5 or 83.5'); }
        save(); render();
      });
      row.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
        if (a === 'spk') { t.spk = t.spk === 'A' ? 'B' : 'A'; row.className = 'trow spk' + t.spk; e.target.textContent = t.spk; }
        else if (a === 'del') { if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'Sure?'; return; } conv.turns.splice(i, 1); render(); }
        else if (a === 'ins') { conv.turns.splice(i + 1, 0, { spk: t.spk === 'A' ? 'B' : 'A', t0: NaN, t1: NaN, text: '' }); render(); }
        else if (a === 's0' || a === 's1') { t[a === 's0' ? 't0' : 't1'] = Math.round(player.currentTime * 10) / 10; render(); }
        summary(); save();
      });
      rows.appendChild(row);
      resize(ta);
    });
    summary();
  }
  render();
  requestAnimationFrame(() => rows.querySelectorAll('textarea').forEach(resize));

  if (onNew) $('#r-new', root).addEventListener('click', () => { clearTimeout(saveTimer); onNew(); });
  $('#r-topic', root).addEventListener('change', (e) => { conv.topic = e.target.value; save(); });
  titleIn.addEventListener('input', () => { conv.title = titleIn.value; $('#r-title-h', root).textContent = conv.title || 'Untitled'; save(); });
  $('#r-open', root).addEventListener('click', async () => { clearTimeout(saveTimer); if (!ro) { conv.updated = Date.now(); await saveConversation(conv); } setCurrent(conv.id);
    window.dispatchEvent(new Event('lt-sheet-trajectory'));
  });
  if (!ro) {
    $('#r-space', root).addEventListener('click', async () => { clearTimeout(saveTimer); conv.updated = Date.now(); await saveConversation(conv); (await import('./view-space.js')).selectConversation(conv.id); window.dispatchEvent(new Event('lt-sheet-hide')); go('space'); });
    $('#r-add', root).addEventListener('click', () => { const last = conv.turns[conv.turns.length - 1]; conv.turns.push({ spk: last && last.spk === 'A' ? 'B' : 'A', t0: NaN, t1: NaN, text: '' }); render(); save(); rows.lastElementChild.querySelector('textarea').focus(); });
    $('#r-fill', root).addEventListener('click', () => { conv.turns = fillTimes(conv.turns).map((t) => ({ ...t, t0: Math.round(t.t0 * 10) / 10, t1: Math.round(t.t1 * 10) / 10 })); render(); save(); toast('Estimated times filled in'); });
    $('#r-export', root).addEventListener('click', () => downloadJSON(`${slug(conv.title)}-transcript.json`, { turns: conv.turns.map((t) => ({ spk: t.spk, t0: t.t0, t1: t.t1, text: t.text })) }));
  } else {
    $('#r-dup', root).addEventListener('click', async () => {
      const now = Date.now(), id = newId();
      // a copy keeps what the original knows: language, topic and, for a CS-Dialogue conversation, the speaker details
      let topic = conv.topic || '', speakerInfo = { A: {}, B: {} };
      if (conv.corpus) {
        try {
          const d = await (await fetch('corpus/cs-dialogue-embedding.json')).json(), c = d.convs.find((x) => x.id === conv.id);
          if (c) {
            topic = c.topic || topic;
            const range = (n) => (n < 18 ? 'under 18' : n < 25 ? '18–24' : n < 35 ? '25–34' : n < 45 ? '35–44' : n < 55 ? '45–54' : '55+');
            (c.speakers || []).slice(0, 2).forEach((p, k) => { speakerInfo['AB'[k]] = { gender: p.g === 'F' || p.g === 'M' ? p.g : '', age: p.age ? range(p.age) : '', region: p.region || '' }; });
          }
        } catch { /* the copy is still made, just without the details */ }
      }
      await saveConversation({ id, title: conv.title + ' (copy)', note: '', created: now, updated: now, consent: true, speakers: ['A', 'B'], lang2: conv.secondaryLanguage || conv.lang2 || 'zh',
    secondaryLanguage: conv.secondaryLanguage || conv.lang2 || 'zh', topic, speakerInfo, turns: conv.turns.map((t) => ({ ...t })) });
      setCurrent(id); mountEditor(root, [], { onNew });
    });
  }
  return () => { clearTimeout(saveTimer); if (audioURL) URL.revokeObjectURL(audioURL); };
}
