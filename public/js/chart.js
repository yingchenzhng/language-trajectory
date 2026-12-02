// Chart strip: each speaker's share of Chinese words over time, language switches, and total word share.
// Same time cursor as the picture, so the line grows while the conversation replays.
import { PALETTES, ramp, rgba, hexToRgb } from './colors.js';

export function createChart(canvas, model) {
  const secondary = model.meta.secondaryLanguage || 'zh';

  const languageNames = {
    zh: ['Mandarin', 'CN'],
    ja: ['Japanese', 'JA'],
    ko: ['Korean', 'KO'],
    es: ['Spanish', 'ES'],
    ar: ['Arabic', 'AR']
  };

  const [languageName, languageCode] =
    languageNames[secondary] || languageNames.zh;

  function updateLanguageLabels() {
    document.querySelectorAll('[data-secondary-name]')
      .forEach(el => {
        el.textContent = languageName;
      });

    document.querySelectorAll('[data-secondary-code]')
      .forEach(el => {
        el.textContent = languageCode;
      });

    const wrap = document.querySelector('#chartWrap');

    if (wrap) {
      wrap.setAttribute(
        'aria-label',
        languageName + ' share over time'
      );
    }

    document.body.dataset.secondaryLanguage = secondary;
  }

  updateLanguageLabels();

  const ctx = canvas.getContext('2d');
  const [A, B] = model.meta.speakers;
  let visibleSpeakers = new Set([A, B]);
  const series = model.series;
  const dur = model.duration;
  let theme = 'paper', T = 0, w = 1, h = 1, dirty = true;

  const valAt = (key, t) => {
    let v = null;
    for (const r of series) { if (r.t > t) break; if (r[key] != null) v = r[key]; }
    return v;
  };

  function draw() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pal = PALETTES[theme];
    const ink = hexToRgb(pal.ink);
    const showBars = w > 640;
    const L = 40, R = showBars ? 200 : 8, top = 16, bot = h - 46;
    const pw = w - L - R, ph = bot - top;
    const X = (t) => L + (t / dur) * pw;
    const Y = (v) => top + (1 - v) * ph;     // 1 = all Chinese (top), 0 = all English (bottom)

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.font = '500 9px "Hanken Grotesk", -apple-system, "Helvetica Neue", Arial, sans-serif';
    ctx.textBaseline = 'middle';

    // grid + axis labels
    ctx.lineWidth = 1;
    [[1, languageCode], [0.5, ''], [0, 'EN']].forEach(([v, lab]) => {
      ctx.strokeStyle = rgba(ink, v === 0.5 ? 0.08 : 0.16);
      ctx.beginPath(); ctx.moveTo(L, Math.round(Y(v)) + 0.5); ctx.lineTo(L + pw, Math.round(Y(v)) + 0.5); ctx.stroke();
      if (lab) { ctx.fillStyle = rgba(ink, 0.5); ctx.textAlign = 'right'; ctx.fillText(lab, L - 8, Y(v)); }
    });
    ctx.textAlign = 'center'; ctx.fillStyle = rgba(ink, 0.45);
    const ts = dur > 3000 ? 600 : dur > 1500 ? 300 : dur > 600 ? 120 : 60;
    for (let s = 0; s <= dur; s += ts) ctx.fillText(`${Math.floor(s / 60)}:00`, X(s), bot + 38);

    // band between the two speakers: wide = far apart in language
    const rows = series.filter((r) => r.t <= T && r.zhA != null && r.zhB != null);
    if (visibleSpeakers.has(A) && visibleSpeakers.has(B) && rows.length > 1) {
      ctx.beginPath();
      rows.forEach((r, i) => (i ? ctx.lineTo(X(r.t), Y(r.zhA)) : ctx.moveTo(X(r.t), Y(r.zhA))));
      for (let i = rows.length - 1; i >= 0; i--) ctx.lineTo(X(rows[i].t), Y(rows[i].zhB));
      ctx.closePath();
      ctx.fillStyle = rgba(ink, 0.06);
      ctx.fill();
    }

    // speaker lines: colour follows language position, A solid, B dashed
    [[A, 'zhA', []], [B, 'zhB', [3, 3]]].forEach(([name, key, dash]) => {
      if (!visibleSpeakers.has(name)) return;
      const pts = series.filter((r) => r.t <= T && r[key] != null);
      ctx.setLineDash(dash); ctx.lineWidth = 1.6; ctx.lineCap = 'round';
      for (let i = 1; i < pts.length; i++) {
        const v = (pts[i][key] + pts[i - 1][key]) / 2;
        ctx.strokeStyle = rgba(ramp(pal, v * 2 - 1), 0.95);
        ctx.beginPath(); ctx.moveTo(X(pts[i - 1].t), Y(pts[i - 1][key])); ctx.lineTo(X(pts[i].t), Y(pts[i][key])); ctx.stroke();
      }
      ctx.setLineDash([]);
      const last = pts[pts.length - 1];
      if (last) {
        ctx.fillStyle = rgba(ramp(pal, last[key] * 2 - 1), 1);
        ctx.beginPath(); ctx.arc(X(last.t), Y(last[key]), 2.6, 0, Math.PI * 2); ctx.fill();
        ctx.textAlign = 'left'; ctx.fillStyle = rgba(ink, 0.8);
        ctx.fillText(name, X(last.t) + 7, Y(last[key]));
      }
    });

    // switch ticks, one row per speaker under the plot
    [[A, 12], [B, 22]].forEach(([name, dy]) => {
      if (!visibleSpeakers.has(name)) return;
      ctx.fillStyle = rgba(ink, 0.5); ctx.textAlign = 'right';
      ctx.fillText(name, L - 8, bot + dy + 2);
      ctx.strokeStyle = rgba(ink, 0.6); ctx.lineWidth = 1;
      ctx.beginPath();
      for (const s of model.switches) {
        if (s.spk !== name || s.t > T) continue;
        const x = Math.round(X(s.t)) + 0.5;
        ctx.moveTo(x, bot + dy - 2); ctx.lineTo(x, bot + dy + 6);
      }
      ctx.stroke();
    });

    // cursor and readout
    const cx = X(T);
    ctx.strokeStyle = rgba(ink, 0.35); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(Math.round(cx) + 0.5, top - 4); ctx.lineTo(Math.round(cx) + 0.5, bot + 28); ctx.stroke();
    const a = valAt('zhA', T), b = valAt('zhB', T);
    const labels = [];
    if (visibleSpeakers.has(A) && a != null)
      labels.push(`${A} ${Math.round(a * 100)}% ${languageCode}`);
    if (visibleSpeakers.has(B) && b != null)
      labels.push(`${B} ${Math.round(b * 100)}% ${languageCode}`);

    if (labels.length) {
      const txt = labels.join('   ');
      const tw = ctx.measureText(txt).width;
      const flip = cx + tw + 14 > L + pw;
      ctx.textAlign = flip ? 'right' : 'left'; ctx.fillStyle = rgba(ink, 0.75);
      ctx.fillText(txt, cx + (flip ? -7 : 7), top - 6);
    }

    // totals: share of Chinese / English words per speaker over the whole conversation
    if (showBars) {
      const hx = L + pw + 22;                          // hairline between the plot and this block
      ctx.strokeStyle = rgba(ink, 0.14); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(hx + 0.5, top - 4); ctx.lineTo(hx + 0.5, bot + 2); ctx.stroke();
      const x0 = hx + 34, bw = 84, tx = x0 + bw + 12;
      const cn = ramp(pal, 0.75), en = ramp(pal, -0.8);
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left'; ctx.fillStyle = rgba(ink, 0.5);
      ctx.fillText('WORD SHARE', hx + 14, top - 6);
      ctx.font = '500 8px "Hanken Grotesk", -apple-system, "Helvetica Neue", Arial, sans-serif';
      ctx.fillStyle = rgba(cn, 1); ctx.fillText(languageCode, x0, top + 8);
      ctx.fillStyle = rgba(en, 1); ctx.textAlign = 'right'; ctx.fillText('EN', x0 + bw, top + 8);
      ctx.font = '500 9px "Hanken Grotesk", -apple-system, "Helvetica Neue", Arial, sans-serif';
      [[A, 0], [B, 1]].forEach(([name, k]) => {
        if (!visibleSpeakers.has(name)) return;
        const y = top + 22 + k * 18, z = model.stats.zhShare[name] ?? 0, split = Math.round(bw * z);
        ctx.textAlign = 'right'; ctx.fillStyle = rgba(ink, 0.8); ctx.fillText(name, x0 - 10, y);

        const hasSpeech = (model.tokens || [])
          .some(token => token.spk === name);

        if (!hasSpeech) {
          ctx.textAlign = 'left';
          ctx.fillStyle = rgba(ink, 0.35);
          ctx.fillRect(x0, y - 1, bw, 2);
          ctx.fillText('— / —', tx, y);
          return;
        }
        ctx.fillStyle = rgba(cn, 0.95); ctx.fillRect(x0, y - 2, Math.max(split - 1, 0), 4);
        ctx.fillStyle = rgba(en, 0.95); ctx.fillRect(x0 + split + 1, y - 2, Math.max(bw - split - 1, 0), 4);
        ctx.textAlign = 'left'; ctx.fillStyle = rgba(ink, 0.6);
        ctx.fillText(`${Math.round(z * 100)} / ${Math.round((1 - z) * 100)}`, tx, y);
      });
    }
    dirty = false;
  }

  function resize() {
    const p = canvas.parentElement;
    w = Math.max(p.clientWidth, 1);
    h = w > 640 ? 114 : 100;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    dirty = true; draw();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas.parentElement);
  resize();

  return {
    setSpeakers(speakers) {
      visibleSpeakers = new Set(speakers);
      draw();
    },
    setTime(t) { T = t; draw(); },
    setTheme(n) { theme = PALETTES[n] ? n : 'paper'; draw(); },
    resize,
    dispose() { ro.disconnect(); },
  };
}
