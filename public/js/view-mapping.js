// Mapping: how measured features become marks, plus controls that reshape the picture live. Lives in a drawer on the Library page.
import { $, esc } from './ui.js';
import { DEFAULT_MAPPING, loadMapping, saveMapping, runPipeline } from './pipeline.js';
import { createRenderer2D } from './renderer2d.js';

const TABLE = [
  ['Time', 'Left to right', 'The conversation grows along the horizontal axis; ticks every 30 s.'],
  ['Word language', 'Filled dot or ring', 'Words in the other language are filled, English words are rings. Fillers are smaller.'],
  ['Language position', 'Height and colour', 'A running blend of the speaker’s recent words: top and warm for the other language, bottom and cool for English.'],
  ['Speaker', 'Two threads', 'A runs at the back, B in front.'],
  ['Distance in language', 'Depth between threads, weave', 'When the two speakers are far apart in language the threads separate; thin weave lines join them.'],
  ['Speaking rate', 'Slight depth shift', 'Faster speech drifts a little further from the centre.'],
  ['Language switch', 'Thin line', 'From the first word in the new language to the other speaker’s last word.'],
  ['Pause', 'Short tick', 'Vertical mark on the thread; longer silence, longer tick.'],
  ['Reply latency', 'Arc between turns', 'The wait before a reply lifts the arc higher.'],
  ['Repetition', 'Line to the earlier word', 'Same word repeated, or its translation (orange when it crosses languages).'],
  ['Follow', 'Green line', 'A turn that opens in the language the other speaker just used.'],
];
const SLIDERS = [
  ['smoothing', 'Thread memory', 0.04, 0.5, 0.01, 'Low = slow, smooth drift. High = the thread jumps with each word.'],
  ['windowSec', 'Chart window (s)', 2, 15, 1, 'Seconds either side used for the share-over-time chart.'],
  ['pauseMin', 'Shortest pause (s)', 0.15, 1.2, 0.05, 'Gaps inside a turn shorter than this are not counted.'],
  ['depth', 'Depth between threads', 0.4, 2.2, 0.05, 'How far apart the two speakers sit in depth.'],
  ['weaveEvery', 'Weave spacing (s)', 0.4, 3, 0.1, 'Time between the lines joining the threads. Larger = fewer.'],
  ['strands', 'Filaments per thread', 0, 6, 1, 'Fine strands wound around each thread.'],
];
const LAYERS = [['plate', 'Turn plates'], ['weave', 'Weave'], ['strand', 'Filaments'], ['loop', 'Reply arcs'], ['switch', 'Switch lines'], ['repeat', 'Repetition'], ['follow', 'Follow'], ['pause', 'Pauses']];

export function mountMapping(root, conv) {
  let m = loadMapping(), r2 = null, raf = 0;
  root.innerHTML = `
    <div class="map-panel">
      <h3 class="map-h">Mapping · from speech to picture</h3>
      <p class="hint">Every mark is computed from the transcript by fixed rules. Change the controls and the preview redraws; the Trajectory page uses the same settings.</p>
      <div class="map-grid">
        <div class="map-left">
          <div class="preview-wrap"><div class="preview" id="m-prev"><canvas></canvas></div><p class="hint" id="m-name"></p><p class="hint" id="m-err"></p></div>
          <div class="actions"><button class="link" id="m-reset" type="button">Reset to defaults</button></div>
          <h3>Controls</h3>
          <div id="m-sliders"></div>
          <h3>Layers</h3>
          <div id="m-layers" class="layers"></div>
        </div>
        <div class="map-right">
          <h3>What each mark means</h3>
          <table class="map-table"><thead><tr><th>Measured</th><th>Drawn as</th><th>Detail</th></tr></thead><tbody>
            ${TABLE.map(([a, b, c]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td><td>${esc(c)}</td></tr>`).join('')}
          </tbody></table>
        </div>
      </div>
    </div>`;
  $('#m-name', root).textContent = 'Preview: ' + (conv.title || '');
  const sl = $('#m-sliders', root), ly = $('#m-layers', root);
  sl.innerHTML = SLIDERS.map(([k, label, a, b, st, tip]) => `
    <div class="ctl"><div class="ctl-h"><label for="m-${k}">${label}</label><output id="o-${k}">${m[k]}</output></div>
    <input id="m-${k}" type="range" min="${a}" max="${b}" step="${st}" value="${m[k]}"><p class="hint">${esc(tip)}</p></div>`).join('');
  ly.innerHTML = LAYERS.map(([k, label]) => `<label class="check s"><input type="checkbox" data-l="${k}" ${m.layers[k] !== false ? 'checked' : ''}><span>${label}</span></label>`).join('');

  const draw = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      try {
        const { model } = runPipeline(conv, m);
        $('#m-err', root).textContent = '';
        r2 && r2.dispose();
        const canvas = $('#m-prev canvas', root);
        r2 = createRenderer2D(canvas, model);
        r2.setVisible(true); r2.setTime(model.duration);
      } catch (e) { $('#m-err', root).textContent = e.message; }
    });
  };
  const apply = () => { saveMapping(m); draw(); };
  sl.addEventListener('input', (e) => {
    const k = e.target.id.slice(2); m[k] = parseFloat(e.target.value); $('#o-' + k, root).textContent = m[k]; apply();
  });
  ly.addEventListener('change', (e) => { m.layers[e.target.dataset.l] = e.target.checked; apply(); });
  $('#m-reset', root).addEventListener('click', () => { m = structuredClone(DEFAULT_MAPPING); saveMapping(m); cleanup(); mountMapping(root, conv); });
  draw();
  const cleanup = () => { cancelAnimationFrame(raf); r2 && r2.dispose(); r2 = null; };
  return cleanup;
}


export async function show(root) {
  const { currentConversation } = await import('./app.js');
  if (show.cleanup) show.cleanup();
  show.cleanup = mountMapping(root, await currentConversation());
}
