// 2D renderer (Canvas). The same model as the 3D view, projected flat.
//   "side"   : oblique side view (time left to right, language height up/down)
//   "radial" : time wraps around a circle, language position is the radius
import { STYLE, KIND_ORDER, DIM, LP_Y } from './build.js';
import { PALETTES, KIND_COLOR, hexToRgb, ramp, rgba } from './colors.js';

export function createRenderer2D(canvas, model) {
  const ctx = canvas.getContext('2d');
  let theme = 'paper', mode = 'side', T = 0, cssW = 1, cssH = 1, dirty = true, visible = false;
  let hoverCb = () => {};
  let visibleSpeakers = new Set(['A', 'B']);
  const { W, H } = DIM;

  const project = {
    side: (p) => [p[0] + p[2] * 0.42, -(p[1] + p[2] * 0.22)],
    radial: (p) => {
      const u = (p[0] + W / 2) / W;
      const ang = u * Math.PI * 2 * 0.94 - Math.PI / 2;
      const r = 1.7 + (p[1] + H / 2) / H * 2.1 + p[2] * 0.28;
      return [Math.cos(ang) * r, Math.sin(ang) * r];
    },
  };

  let fit = { s: 1, ox: 0, oy: 0 };
  function computeFit() {
    const proj = project[mode];
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    const consider = (p) => { const q = proj(p); x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); };
    model.tokens.forEach((t) => consider(t.pos));
    model.lines.forEach((l) => { if (l.kind === 'frame' || l.kind === 'layer') l.pts.forEach(consider); });
    if (mode === 'radial') { x0 = -4.2; x1 = 4.2; y0 = -4.2; y1 = 4.2; }
    const pad = 0.1;
    const s = Math.min(cssW * (1 - 2 * pad) / (x1 - x0), cssH * (1 - 2 * pad) / (y1 - y0));
    fit = { s, ox: cssW / 2 - ((x0 + x1) / 2) * s, oy: cssH / 2 - ((y0 + y1) / 2) * s };
  }
  const toScreen = (p) => { const q = project[mode](p); return [fit.ox + q[0] * fit.s, fit.oy + q[1] * fit.s]; };

  function draw(scale = 1, target = ctx, w = cssW, h = cssH) {
    const pal = PALETTES[theme];
    target.save();
    target.setTransform(scale, 0, 0, scale, 0, 0);
    target.fillStyle = pal.bg;
    target.fillRect(0, 0, w, h);
    target.lineCap = 'round'; target.lineJoin = 'round';

    const colOf = (y) => ramp(pal, y / LP_Y);
    const fixed = (key) => hexToRgb(pal[key]);

    if (mode === 'radial') {
      const f = fixed('line');
      [[1.7, 0.2], [2.75, 0.1], [3.8, 0.2]].forEach(([rad, a]) => {
        target.strokeStyle = rgba(f, a * 0.8); target.lineWidth = 0.8;
        target.beginPath(); target.arc(fit.ox, fit.oy, rad * fit.s, 0, Math.PI * 2); target.stroke();
      });
    }

    const byKind = {};
    for (const l of model.lines) {
      if (!(l.owners || []).every(s => visibleSpeakers.has(s))) continue;
      (byKind[l.kind] ||= []).push(l);
    }

    for (const kind of KIND_ORDER) {
      const group = byKind[kind];
      if (!group) continue;
      if (mode === 'radial' && (kind === 'frame' || kind === 'layer' || kind === 'grid' || kind === 'pillar')) continue;
      const st = STYLE[kind];
      const slot = KIND_COLOR[kind];
      target.lineWidth = st.w2d;
      if (slot === 'byY') {
        // thread colour follows language position, so draw segment by segment
        for (const l of group) {
          const arr = Array.isArray(l.t);
          if (!arr && l.t > T) continue;
          for (let i = 0; i < l.pts.length - 1; i++) {
            if (arr && l.t[i + 1] > T) break;
            const a = l.pts[i], b = l.pts[i + 1];
            target.strokeStyle = rgba(ramp(pal, (a[1] + b[1]) / 2 / LP_Y), st.alpha);
            const [x0, y0] = toScreen(a), [x1, y1] = toScreen(b);
            target.beginPath(); target.moveTo(x0, y0); target.lineTo(x1, y1); target.stroke();
          }
        }
      } else {
        target.strokeStyle = rgba(fixed(slot), st.alpha);
        target.beginPath();
        for (const l of group) {
          const arr = Array.isArray(l.t);
          if (!arr && l.t > T) continue;
          let pen = false;
          for (let i = 0; i < l.pts.length; i++) {
            if (arr && l.t[i] > T) break;
            const [x, y] = toScreen(l.pts[i]);
            if (!pen) { target.moveTo(x, y); pen = true; } else target.lineTo(x, y);
          }
        }
        target.stroke();
      }
    }

    // tiny specks (about one per syllable), coloured by height
    for (const m of model.micro) {
      if (!visibleSpeakers.has(m.spk) || m.t > T) continue;
      const [x, y] = toScreen(m.pos);
      target.fillStyle = rgba(ramp(pal, m.pos[1] / LP_Y), 0.6);
      target.beginPath(); target.arc(x, y, 0.9, 0, Math.PI * 2); target.fill();
    }

    // words: filled dot = Chinese, ring = English; colour = language position
    target.lineWidth = 1.3;
    for (const t of model.tokens) {
      if (!visibleSpeakers.has(t.spk) || t.t0 > T) continue;
      const [x, y] = toScreen(t.pos);
      const c = ramp(pal, t.lp);
      const rad = t.filler ? 1.7 : 3;
      target.beginPath(); target.arc(x, y, rad, 0, Math.PI * 2);
      if (t.ring) { target.strokeStyle = rgba(c, 1); target.stroke(); }
      else { target.fillStyle = rgba(c, 1); target.fill(); }
    }
    target.restore();
  }

  let frameId = 0;

  function redraw() {
    if (!visible) return;
    draw(Math.min(window.devicePixelRatio || 1, 2));
    dirty = false;
  }

  function render() {
    frameId = 0;
    if (!visible) return;
    if (dirty) redraw();
    frameId = requestAnimationFrame(render);
  }

  function resize() {
    const p = canvas.parentElement;
    cssW = Math.max(p.clientWidth, 1); cssH = Math.max(p.clientHeight, 1);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
    canvas.style.width = cssW + 'px'; canvas.style.height = cssH + 'px';
    computeFit();
    dirty = true;
    if (visible) redraw();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas.parentElement);

  function pick(clientX, clientY) {
    const rc = canvas.getBoundingClientRect();
    const mx = clientX - rc.left, my = clientY - rc.top;
    let best = null, bd = 14 * 14;
    for (const t of model.tokens) {
      if (!visibleSpeakers.has(t.spk) || t.t0 > T || t.filler) continue;
      const [sx, sy] = toScreen(t.pos);
      const d = (sx - mx) ** 2 + (sy - my) ** 2;
      if (d < bd) { bd = d; best = { token: t, x: sx + rc.left, y: sy + rc.top }; }
    }
    hoverCb(best);
  }
  canvas.addEventListener('pointermove', (e) => pick(e.clientX, e.clientY));
  canvas.addEventListener('pointerleave', () => hoverCb(null));

  return {
    setVisible(v) {
      visible = v;
      canvas.parentElement.style.display = v ? 'block' : 'none';
      canvas.style.display = 'block';
      if (frameId) {
        cancelAnimationFrame(frameId);
        frameId = 0;
      }

      if (v) {
        resize();
        redraw();
        frameId = requestAnimationFrame(render);
      }
    },
    setSpeakers(speakers) {
      visibleSpeakers = new Set(speakers);
      dirty = true;
    },
    setTime(t) { T = t; dirty = true; },
    setTheme(n) { theme = PALETTES[n] ? n : 'paper'; dirty = true; },
    setMode(m) {
      mode = project[m] ? m : 'side';
      resize();
      if (visible) redraw();
    },
    onHover(cb) { hoverCb = cb; },
    focus() {},
    project(pos) { const rc = canvas.getBoundingClientRect(), [x, y] = toScreen(pos); return { x: x + rc.left, y: y + rc.top, behind: false }; },
    resize,
    exportCanvas(maxWidth = 4800) {
      const scale = Math.max(1, Math.min(4, maxWidth / cssW));
      const out = document.createElement('canvas');
      out.width = Math.round(cssW * scale); out.height = Math.round(cssH * scale);
      draw(scale, out.getContext('2d'), cssW, cssH);
      return out;
    },
    dispose() {
      visible = false;
      if (frameId) cancelAnimationFrame(frameId);
      frameId = 0;
      ro.disconnect();
    },
  };
}
