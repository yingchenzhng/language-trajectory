// Colour system, from the contour-map reference: periwinkle blue, navy, teal-grey, lime, gold, orange, pink on white.
//   Colour = the speaker's language position (smoothed): navy/blue/teal = English side, lime in the middle,
//   gold/orange/pink = Chinese side.  Shape = the word's own language: filled dot = Chinese, ring = English.
export const PALETTES = {
  paper: {
    bg: '#ffffff', ink: '#2b2926',
    // navy, periwinkle, teal-grey, lime, gold, orange, pink  (English side -> Chinese side)
    stops: ['#424e84', '#818fb2', '#5c7e7e', '#8ea156', '#c1a657', '#c17e53', '#cf90a7'],
    line: '#2b2926', switch: '#8d867c', repeat: '#4a443d', repeatX: '#c17e53', follow: '#748743',
  },
  ink: {
    bg: '#121110', ink: '#ece6da',
    stops: ['#94a1d3', '#acb9d7', '#7ea8a9', '#adbe74', '#d1ba76', '#d39e74', '#e0acc3'],
    line: '#ece6da', switch: '#a59c8e', repeat: '#d8d0c2', repeatX: '#d39e74', follow: '#adbe74',
  },
};

// which colour slot each line kind uses ('byY' = the thread's colour follows its language position)
export const KIND_COLOR = {
  grid: 'line', frame: 'line', layer: 'line', pillar: 'line', plate: 'line',
  weave: 'line', strand: 'byY', loop: 'byY', trajA: 'byY', trajB: 'byY', pause: 'byY',
  switch: 'switch', follow: 'follow', repeat: 'repeat', repeatX: 'repeatX',
};

export const hexToRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
export const rgba = (c, a) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
export const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

// lp in -1 (English) .. +1 (Chinese) -> [r,g,b]
export function ramp(pal, lp) {
  const t = Math.max(0, Math.min(1, lp * 0.5 + 0.5)) * (pal.stops.length - 1);
  const i = Math.min(pal.stops.length - 2, Math.floor(t)), u = t - i;
  const a = hexToRgb(pal.stops[i]), b = hexToRgb(pal.stops[i + 1]);
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}
