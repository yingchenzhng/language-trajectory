// 3D renderer (Three.js). Draws the model from build.js: coloured threads, dots and rings.
// Only data is rendered here, never anything AI-generated that gets executed.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STYLE, KIND_ORDER, LP_Y } from './build.js';
import { PALETTES, KIND_COLOR } from './colors.js';

// Piecewise-linear colour ramp through 7 stops (no array indexing: GLSL ES 1.00 friendly).
const RAMP = /* glsl */ `
  uniform vec3 uS0; uniform vec3 uS1; uniform vec3 uS2; uniform vec3 uS3; uniform vec3 uS4; uniform vec3 uS5; uniform vec3 uS6;
  vec3 ramp(float lp) {
    float t = clamp(lp * 0.5 + 0.5, 0.0, 1.0) * 6.0;
    vec3 c = uS0;
    c = mix(c, uS1, clamp(t, 0.0, 1.0));
    c = mix(c, uS2, clamp(t - 1.0, 0.0, 1.0));
    c = mix(c, uS3, clamp(t - 2.0, 0.0, 1.0));
    c = mix(c, uS4, clamp(t - 3.0, 0.0, 1.0));
    c = mix(c, uS5, clamp(t - 4.0, 0.0, 1.0));
    c = mix(c, uS6, clamp(t - 5.0, 0.0, 1.0));
    return c;
  }`;

// words and specks: filled = Chinese, hollow ring = English; colour from height (= language position)
const DOT_VS = /* glsl */ `
  attribute float aSize; attribute float aRing; attribute float aT;
  uniform float uTime; uniform float uStart; uniform float uScale; uniform float uMinPx; uniform float uLpY; uniform float uNear; uniform float uFar;
  varying float vRing; varying float vShow; varying float vLp; varying float vD;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = max(aSize * uScale / -mv.z, uMinPx);
    vRing = aRing; vLp = position.y / uLpY;
    vD = clamp((-mv.z - uNear) / (uFar - uNear), 0.0, 1.0);   // 0 near .. 1 far
    vShow = clamp((uTime - aT) / 0.7, 0.0, 1.0);
    if (uStart >= 0.0 && aT < uStart) vShow = 0.0;

  }`;
const DOT_FS = /* glsl */ `
  precision mediump float;
  ${RAMP}
  uniform float uAlpha;
  varying float vRing; varying float vShow; varying float vLp; varying float vD;
  void main() {
    if (vShow <= 0.0) discard;
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = 1.0 - smoothstep(0.8, 1.0, d);
    if (vRing > 0.5) a *= smoothstep(0.45, 0.65, d);   // hollow ring = English
    if (a < 0.02) discard;
    gl_FragColor = vec4(ramp(vLp), a * uAlpha * vShow * mix(1.0, 0.2, vD));
  }`;

const LINE_VS = /* glsl */ `
  attribute float aT; varying float vT; varying float vLp; varying float vD; uniform float uLpY; uniform float uNear; uniform float uFar;
  void main() {
    vT = aT; vLp = position.y / uLpY;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vD = clamp((-mv.z - uNear) / (uFar - uNear), 0.0, 1.0);
    gl_Position = projectionMatrix * mv;
  }`;
const LINE_FS = /* glsl */ `
  precision mediump float;
  ${RAMP}
  uniform vec3 uFixed; uniform float uByY; uniform float uAlpha; uniform float uTime; uniform float uStart; varying float vT; varying float vD; varying float vLp;
  void main() {
    float s = clamp((uTime - vT) / 0.5, 0.0, 1.0);
    if (s <= 0.0) discard;
    if (uStart >= 0.0 && vT >= 0.0 && vT < uStart) discard;
    gl_FragColor = vec4(uByY > 0.5 ? ramp(vLp) : uFixed, uAlpha * s * mix(1.0, 0.15, vD));
  }`;

export function createRenderer3D(container, model) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  const pr = () => Math.min(window.devicePixelRatio || 1, 1.5);   // 1.5 instead of 2: nearly half the pixels to fill, hardly visible on these thin lines
  renderer.setPixelRatio(pr());
  container.appendChild(renderer.domElement);
  renderer.domElement.style.display = 'block';

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);
  camera.position.set(12, 8.5, 16);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.minDistance = 7;
  controls.maxDistance = 45;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.35;
  controls.target.set(0, 0, 0);
  // render-loop state (declared early: resize() and setTheme() below mark a redraw)
  let raf = 0, running = false, fly = null, needs = true, lastDraw = 0, lastUT = -1, lastInput = performance.now();
  const IDLE_SPIN_MS = 30000, FRAME_MS = 32;

  const shared = { uTime: { value: 0 }, uStart: { value: -1 }, uScale: { value: 1 }, uLpY: { value: LP_Y }, uNear: { value: 8 }, uFar: { value: 30 } };
  for (let i = 0; i < 7; i++) shared['uS' + i] = { value: new THREE.Color() };
  const fixedMaterials = []; // [material, palette key]
  const sizedMaterials = []; // [material, minPx in CSS px]

  // --- hairlines: one LineSegments per kind ---
  const geometryGroup = new THREE.Group();
  scene.add(geometryGroup);

  const boxMeshes = [];
  let currentTheme = 'paper';
  let frameOn = true;
  let visibleSpeakers = new Set(['A', 'B']);

  function updateSpeakerMeshes() {
    for (const mesh of geometryGroup.children) {
      const owners = mesh.userData.owners || [];
      mesh.visible =
        owners.every(s => visibleSpeakers.has(s)) &&
        (!boxMeshes.includes(mesh) || frameOn);
    }
    needs = true;
  }

  function clearGeometry() {
    for (const child of [...geometryGroup.children]) {
      child.geometry?.dispose();
      child.material?.dispose();
      geometryGroup.remove(child);
    }
    fixedMaterials.length = 0;
    sizedMaterials.length = 0;
    boxMeshes.length = 0;
  }

  function buildGeometry() {
  const byKind = {};   // boxMeshes: the cube frame, floor ticks and level planes
  for (const l of model.lines) (byKind[l.kind] ||= []).push(l);
  KIND_ORDER.forEach((kind, order) => {
    const all = byKind[kind];
    if (!all) return;

    const batches = new Map();

    for (const line of all) {
      const key = [...new Set(line.owners || [])].sort().join(',');
      if (!batches.has(key)) batches.set(key, []);
      batches.get(key).push(line);
    }

    for (const [ownerKey, group] of batches) {
    const pos = [], tt = [];
    for (const l of group) {
      for (let i = 0; i < l.pts.length - 1; i++) {
        pos.push(...l.pts[i], ...l.pts[i + 1]);
        const a = Array.isArray(l.t) ? l.t[i] : l.t, b = Array.isArray(l.t) ? l.t[i + 1] : l.t;
        tt.push(a, b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aT', new THREE.Float32BufferAttribute(tt, 1));
    const m = new THREE.ShaderMaterial({
      vertexShader: LINE_VS, fragmentShader: LINE_FS, transparent: true, depthTest: false, depthWrite: false,
      uniforms: { ...shared, uAlpha: { value: STYLE[kind].alpha }, uFixed: { value: new THREE.Color() }, uByY: { value: KIND_COLOR[kind] === 'byY' ? 1 : 0 } },
    });
    if (KIND_COLOR[kind] !== 'byY') fixedMaterials.push([m, KIND_COLOR[kind]]);
    const mesh = new THREE.LineSegments(g, m);
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    if (['grid', 'frame', 'layer'].includes(kind)) boxMeshes.push(mesh);
    mesh.userData.owners = ownerKey ? ownerKey.split(',') : [];
    geometryGroup.add(mesh);
    }
  });

  // --- words and specks ---
  function makePoints(items, { vs, fs, minPx, alpha, order, ring }) {
    const pos = [], size = [], rg = [], tt = [];
    for (const it of items) { pos.push(...it.pos); size.push(it.size); rg.push(ring && it.ring ? 1 : 0); tt.push(it.t ?? it.t0); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
    g.setAttribute('aRing', new THREE.Float32BufferAttribute(rg, 1));
    g.setAttribute('aT', new THREE.Float32BufferAttribute(tt, 1));
    const m = new THREE.ShaderMaterial({
      vertexShader: vs, fragmentShader: fs, transparent: true, depthTest: false, depthWrite: false,
      uniforms: { ...shared, uMinPx: { value: minPx }, uAlpha: { value: alpha } },
    });
    sizedMaterials.push([m, minPx]);
    const p = new THREE.Points(g, m);
    p.renderOrder = order;
    p.frustumCulled = false;
    p.userData.owners = items.length ? [items[0].spk] : [];
    geometryGroup.add(p);
  }
  for (const spk of model.meta.speakers) {
    makePoints(model.micro.filter(t => t.spk === spk),
      { vs: DOT_VS, fs: DOT_FS, minPx: 1.3, alpha: 0.6, order: 40 });

    makePoints(model.tokens.filter(t => t.spk === spk),
      { vs: DOT_VS, fs: DOT_FS, minPx: 3.6, alpha: 1, order: 41, ring: true });
  }

  updateSpeakerMeshes();

  }

  buildGeometry();

  // --- the picked word glows: a soft halo with a small bright core, drawn over everything ---
  const markGeo = new THREE.BufferGeometry();
  markGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
  const markMat = new THREE.ShaderMaterial({
    vertexShader: 'uniform float uPx; void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = uPx; }',
    fragmentShader: 'precision mediump float; uniform vec3 uCol; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard; float halo = exp(-d * d * 5.0) * 0.8; float core = 1.0 - smoothstep(0.06, 0.16, d); gl_FragColor = vec4(mix(uCol, vec3(1.0), core), clamp(halo + core, 0.0, 1.0)); }',
    uniforms: { uPx: { value: 48 }, uCol: { value: new THREE.Color(1, 0.72, 0.3) } },
    transparent: true, depthTest: false, depthWrite: false,
  });
  const markPt = new THREE.Points(markGeo, markMat);
  markPt.renderOrder = 60; markPt.frustumCulled = false; markPt.visible = false;
  scene.add(markPt);

  // --- sizing / theme ---
  let cssW = 1, cssH = 1;
  function updateScale() {
    const hPx = renderer.domElement.height; // device pixels
    shared.uScale.value = hPx / (2 * Math.tan((camera.fov * Math.PI) / 360));
    for (const [m, px] of sizedMaterials) m.uniforms.uMinPx.value = px * renderer.getPixelRatio();
    markMat.uniforms.uPx.value = 48 * renderer.getPixelRatio();
  }
  function resize() {
    cssW = Math.max(container.clientWidth, 1);
    cssH = Math.max(container.clientHeight, 1);
    renderer.setPixelRatio(pr());
    renderer.setSize(cssW, cssH);
    camera.aspect = cssW / cssH;
    // keep the whole box in view on tall (phone) screens
    camera.fov = cssW / cssH < 1 ? 32 + (1 - cssW / cssH) * 38 : 32;
    camera.updateProjectionMatrix();
    updateScale();
    needs = true;
  }
  function setTheme(name) {
    currentTheme = name;
    const pal = PALETTES[name] || PALETTES.paper;
    renderer.setClearColor(new THREE.Color(pal.bg), 1);
    pal.stops.forEach((c, i) => shared['uS' + i].value.set(c));
    for (const [m, key] of fixedMaterials) m.uniforms.uFixed.value.set(pal[key]);
    markMat.uniforms.uCol.value.set(name === 'ink' ? '#cfd8ff' : '#ffb347');   // halo colour reads on the ground: amber on paper, pale blue-white on ink
    needs = true;
  }
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  setTheme('paper');
  resize();

  // --- idle auto-rotate: stop while the user interacts, resume after a pause ---
  let resumeTimer = null, spinOn = true;
  controls.addEventListener('start', () => { controls.autoRotate = false; clearTimeout(resumeTimer); fly = null; hoverClear(); });
  controls.addEventListener('end', () => { resumeTimer = setTimeout(() => (controls.autoRotate = spinOn), 5000); });

  // --- hover: nearest visible word in screen space ---
  let hoverCb = () => {};
  const v = new THREE.Vector3();
  function hoverClear() { hoverCb(null); }
  function pick(clientX, clientY) {
    const r = renderer.domElement.getBoundingClientRect();
    const mx = clientX - r.left, my = clientY - r.top;
    let best = null, bd = 14 * 14;
    for (const t of model.tokens) {
      if (!visibleSpeakers.has(t.spk) || t.t0 > shared.uTime.value || t.filler) continue;
      v.set(...t.pos).project(camera);
      if (v.z > 1) continue;
      const sx = (v.x * 0.5 + 0.5) * r.width, sy = (-v.y * 0.5 + 0.5) * r.height;
      const d = (sx - mx) ** 2 + (sy - my) ** 2;
      if (d < bd) { bd = d; best = { token: t, x: sx + r.left, y: sy + r.top }; }
    }
    hoverCb(best);
  }
  renderer.domElement.addEventListener('pointermove', (e) => { if (e.buttons === 0) pick(e.clientX, e.clientY); });
  renderer.domElement.addEventListener('pointerleave', hoverClear);

  // --- render loop (only runs while visible) ---
  // Performance: at most ~30 frames a second, a frame is only drawn when something changed (camera, time, theme,
  // size), and the idle spin stops after 30 s without input so a resting page costs almost nothing.
  const poke = () => { lastInput = performance.now(); needs = true; };
  ['pointerdown', 'pointermove', 'wheel'].forEach((ev) => renderer.domElement.addEventListener(ev, poke, { passive: true }));
  controls.addEventListener('change', () => { needs = true; });
  function frame(now = performance.now()) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    if (now - lastDraw < FRAME_MS) return;
    const spinning = controls.autoRotate && now - lastInput < IDLE_SPIN_MS;
    const ar = controls.autoRotate; controls.autoRotate = spinning;
    if (fly) {
      const u = Math.min(1, (now - fly.t0) / fly.ms), e = u < 0.5 ? 2 * u * u : 1 - ((-2 * u + 2) ** 2) / 2;
      controls.target.lerpVectors(fly.t, fly.t2, e); camera.position.lerpVectors(fly.p, fly.p2, e);
      if (u >= 1) fly = null;
      needs = true;
    }
    if (controls.update(lastDraw ? Math.min(now - lastDraw, 100) / 1000 : 1 / 30)) needs = true;
    controls.autoRotate = ar;
    if (shared.uTime.value !== lastUT) { lastUT = shared.uTime.value; needs = true; }
    if (!needs) return;
    needs = false; lastDraw = now;
    const dist = camera.position.distanceTo(controls.target);
    shared.uNear.value = dist - 7;   // depth cue: far parts fade, near parts stay crisp
    shared.uFar.value = dist + 9;
    renderer.render(scene, camera);
  }

  return {
    setVisible(vis) {
      container.style.display = vis ? 'block' : 'none';
      if (vis && !running) { running = true; resize(); frame(); }
      if (!vis) { running = false; cancelAnimationFrame(raf); }
    },
    setSpeakers(speakers) {
      visibleSpeakers = new Set(speakers);
      markPt.visible = false;
      updateSpeakerMeshes();
    },

    setFrame(on) {
      frameOn = on;
      boxMeshes.forEach((m) => { m.visible = on; });
      needs = true;
    },

    setModel(nextModel) {
      if (!nextModel) return;
      hoverClear();
      markPt.visible = false;
      clearGeometry();
      model = nextModel;
      buildGeometry();
      boxMeshes.forEach((m) => { m.visible = frameOn; });
      setTheme(currentTheme);
      updateScale();
      poke();
    },
    setTime(t) { shared.uTime.value = t; },
    setWindow(start, end) {
      shared.uStart.value = start;
      shared.uTime.value = end;
      needs = true;
    },
    clearWindow(t) {
      shared.uStart.value = -1;
      shared.uTime.value = t;
      needs = true;
    },

    setTheme,
    resize,
    resetView() {
      fly = null; camera.position.set(12, 8.5, 16);
      controls.target.set(0, 0, 0);
      controls.autoRotate = spinOn; poke();
    },
    // slow idle turn; faster on the landing example (0 = still)
    setSpin(s) { spinOn = s > 0; controls.autoRotateSpeed = s || 0.35; controls.autoRotate = spinOn; poke(); },
    onHover(cb) { hoverCb = cb; },
    // glowing mark on the picked point (null removes it)
    mark(pos) { if (!pos) markPt.visible = false; else { markGeo.attributes.position.setXYZ(0, pos[0], pos[1], pos[2]); markGeo.attributes.position.needsUpdate = true; markPt.visible = true; } needs = true; },
    // glide the camera to look at a point from a comfortable distance (keeps the current viewing direction)
    focus(pos, dist = 6.5) {
      controls.autoRotate = false; clearTimeout(resumeTimer);
      const t2 = new THREE.Vector3(...pos), dir = camera.position.clone().sub(controls.target).normalize();
      poke(); fly = { t0: performance.now(), ms: 900, t: controls.target.clone(), t2, p: camera.position.clone(), p2: t2.clone().addScaledVector(dir, dist) };
    },
    project(pos) {
      const r = renderer.domElement.getBoundingClientRect();
      v.set(...pos).project(camera);
      return { x: (v.x * 0.5 + 0.5) * r.width + r.left, y: (-v.y * 0.5 + 0.5) * r.height + r.top, behind: v.z > 1 };
    },
    // High-resolution still: temporarily render bigger, copy out, restore.
    exportCanvas(maxWidth = 4800) {
      const scale = Math.max(1, Math.min(4, maxWidth / cssW));
      renderer.setPixelRatio(pr() * scale);
      renderer.setSize(cssW, cssH, false);
      updateScale();
      renderer.render(scene, camera);
      const out = document.createElement('canvas');
      out.width = renderer.domElement.width; out.height = renderer.domElement.height;
      out.getContext('2d').drawImage(renderer.domElement, 0, 0);
      renderer.setPixelRatio(pr());
      renderer.setSize(cssW, cssH);
      updateScale();
      renderer.render(scene, camera);
      needs = true;
      return out;
    },
    dispose() { running = false; cancelAnimationFrame(raf); ro.disconnect(); clearTimeout(resumeTimer);
      clearGeometry();
      markGeo.dispose();
      markMat.dispose();
      controls.dispose(); renderer.dispose(); renderer.domElement.remove(); },
  };
}
