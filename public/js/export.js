import { PALETTES } from './colors.js';
// Export: adds a small exhibition-style caption under the picture and downloads a PNG.

const fmt = (s) => `${Math.floor(s / 60)}′${String(Math.round(s % 60)).padStart(2, '0')}″`;

export function downloadPNG(sourceCanvas, meta, theme = 'paper', withCaption = true) {
  const w = sourceCanvas.width, h = sourceCanvas.height;
  const cap = withCaption ? Math.round(w * 0.07) : 0;
  const out = document.createElement('canvas');
  out.width = w; out.height = h + cap;
  const c = out.getContext('2d');
  const pal = PALETTES[theme] || PALETTES.paper;
  const bg = pal.bg, ink = pal.ink;
  c.fillStyle = bg; c.fillRect(0, 0, out.width, out.height);
  c.drawImage(sourceCanvas, 0, 0);

  if (withCaption) {
    const u = w / 100; // 1% of width
    const pad = 4 * u, y = h + cap * 0.5;
    c.fillStyle = ink; c.textBaseline = 'middle';
    c.globalAlpha = 0.9;
    c.font = `${1.5 * u}px "Iowan Old Style", "Palatino Linotype", "Songti SC", "Noto Serif SC", serif`;
    c.fillText('Language Trajectory', pad, y - 0.9 * u);
    c.globalAlpha = 0.55;
    c.font = `${1.0 * u}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
    c.fillText(`${meta.id}  ·  ${fmt(meta.duration)}  ·  ${meta.speakers.join(' × ')}`, pad, y + 1.2 * u);
    c.textAlign = 'right';
    c.fillText('● Chinese   ○ English   colour = language position (English → Chinese)', w - pad, y);
    c.textAlign = 'left';
    c.globalAlpha = 1;
  }

  out.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `language-trajectory-${meta.id.replace(/\s+/g, '-').toLowerCase()}.png`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, 'image/png');
}
