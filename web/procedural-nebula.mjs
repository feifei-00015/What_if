const canvas = document.querySelector('#sky');
const starCanvas = document.querySelector('#stars');
const status = document.querySelector('#status');
const pauseButton = document.querySelector('#pause');
const quality = document.querySelector('#quality');
const rate = document.querySelector('#rate');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const mobile = matchMedia('(max-width: 700px)').matches;
quality.value = mobile ? 'low' : 'balanced';
rate.value = mobile ? '15' : '24';
if (mobile || matchMedia('(max-height: 620px)').matches) document.querySelector('#controls').open = false;

const vertexSource = `
  attribute vec2 a_position;
  varying vec2 v_uv;
  void main() {
    v_uv = a_position * .5 + .5;
    gl_Position = vec4(a_position, 0.0, 1.0);
  }
`;
const fragmentSource = `
  precision highp float;
  varying vec2 v_uv;
  uniform vec2 u_view;
  uniform vec2 u_pan;
  uniform float u_zoom;
  uniform float u_time;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 w = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), w.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0)), w.x), w.y);
  }
  float clouds(vec2 p) {
    float sum = 0.0;
    float weight = .52;
    for (int i = 0; i < 4; i++) {
      sum += noise(p) * weight;
      p = p * 2.04 + vec2(14.7, 8.3);
      weight *= .5;
    }
    return sum;
  }
  void main() {
    vec2 p = ((v_uv - .5) * u_view - vec2(u_pan.x, -u_pan.y)) / (180.0 * u_zoom);
    float t = u_time * .035;
    vec2 flow = vec2(noise(p * .71 + vec2(t * .06, -t * .025)),
      noise(p * .71 + vec2(9.8 - t * .04, 4.6 + t * .05))) - .5;
    vec2 q = p + flow * .44;
    float body = clouds(q * 1.27 + vec2(t * .06, -t * .03));
    float detail = clouds(q * 2.66 + vec2(14.2 - t * .35, 7.3 + t * .20));
    float thread = 1.0 - abs(noise(q * 5.1 + vec2(t * .21, -t * .08)) * 2.0 - 1.0);
    float path = q.y + .43 + .28 * sin(q.x * .79 + .25) + .13 * sin(q.x * 1.59 + 1.1);
    float lowerPath = q.y + 1.12 - .21 * sin(q.x * .61 + 1.9);
    float left = exp(-pow((q.x + 1.40) / 1.74, 2.0));
    float right = exp(-pow((q.x - 2.30) / 1.82, 2.0));
    float arm = exp(-pow(path / (.48 + .15 * body), 2.0)) * (.19 + .92 * left + .50 * right);
    float lowerArm = exp(-pow(lowerPath / .49, 2.0)) * (.08 + .50 * left + .33 * right);
    float shape = max(arm, lowerArm) * smoothstep(.29, .64,
      body * .62 + detail * .43 + .035 * sin(u_time * .21 + q.x * 1.3 + q.y * .7));
    float filaments = max(arm, lowerArm) * pow(thread, 6.0) * smoothstep(.35, .70, detail) * .24;
    float core = exp(-pow((q.x + 1.38) / 1.04, 2.0) - pow((path + .09) / .50, 2.0));
    float breath = .92 + .08 * sin(u_time * .18 + q.x * .6);
    float dust = exp(-pow((path + .12 * sin(q.x * 2.75 + detail * 3.0)) / .13, 2.0))
      * smoothstep(.42, .65, body) * (.3 + .7 * left);
    float glow = core * (.08 + .22 * shape) * breath;
    float farHaze = max(0.0, body - .43) * .11;
    float distant = smoothstep(.35, .62, noise(q * .18 + vec2(7.3, 12.1)))
      * smoothstep(.29, .58, body) * (.18 + .22 * detail);
    float opacity = clamp(shape * .68 + filaments * .36 + glow * .17 + dust * .28 + farHaze + distant, 0.0, .82);
    vec3 color = mix(vec3(.12, .26, .28), vec3(.47, .56, .52), clamp(shape + filaments * .5, 0.0, 1.0));
    color += vec3(.26, .22, .14) * glow + vec3(.09, .15, .19) * filaments;
    color += vec3(.04, .08, .13) * right * shape + vec3(.16, .19, .14) * distant;
    color = mix(color, vec3(.012, .032, .039), clamp(dust * .48, 0.0, .65));
    gl_FragColor = vec4(color, opacity);
  }
`;

let gl;
let uniforms;
let ready = false;
let playing = !reducedMotion.matches;
let frame = 0;
let previous = 0;
let lastDraw = 0;
let elapsed = 0;
let sampleStart = 0;
let sampleFrames = 0;
let sampleCost = 0;
let adaptiveScale = 1;
let slowSamples = 0;
let healthySamples = 0;
const camera = { x: 0, y: 0, zoom: 1 };
const tileSize = 320;
const tileCache = new Map();
const glints = Array.from({ length: 5 }, () => {
  const glint = document.createElement('span');
  glint.className = 'glint';
  document.querySelector('#glints').append(glint);
  return glint;
});
let cameraDirty = true;
let cameraFrame = 0;
let drag;

function getStarTile(tx, ty) {
  const key = `${tx},${ty}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const tile = document.createElement('canvas');
  tile.width = tile.height = (tileSize + 16) * 1.5;
  const context = tile.getContext('2d');
  context.scale(1.5, 1.5);
  context.translate(8, 8);
  const brightStars = [];
  let seed = (281021 ^ Math.imul(tx, 73856093) ^ Math.imul(ty, 19349663)) >>> 0;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  context.fillStyle = 'rgba(183,212,205,.13)';
  for (let i = 0; i < Math.round(tileSize * tileSize / 90); i++) {
    const x = random() * tileSize, y = random() * tileSize;
    const worldX = tx * tileSize + x, worldY = ty * tileSize + y;
    const path = 77 + 50 * Math.sin(worldX / 180 * .79 + .25) + 23 * Math.sin(worldX / 180 * 1.59 + 1.1);
    const distance = (worldY - path) / 130;
    if (random() > Math.exp(-distance * distance) * .42) continue;
    const size = .25 + random() * .5;
    context.fillRect(x, y, size, size);
  }
  for (let i = 0; i < Math.round(tileSize * tileSize / 750); i++) {
    const x = random() * tileSize, y = random() * tileSize;
    const worldX = tx * tileSize + x, worldY = ty * tileSize + y;
    const band = Math.exp(-Math.pow((worldY - 75 - 47 * Math.sin(worldX / 180 * .9)) / 140, 2));
    if (random() > .36 + .64 * band) continue;
    const bright = random() > .985;
    const size = bright ? .85 + random() * .52 : .25 + random() * .46;
    const alpha = bright ? .78 : .22 + random() * .52;
    if (bright) {
      const halo = context.createRadialGradient(x, y, 0, x, y, 8);
      halo.addColorStop(0, 'rgba(234,225,193,.18)');
      halo.addColorStop(1, 'rgba(234,225,193,0)');
      context.fillStyle = halo;
      context.fillRect(x - 8, y - 8, 16, 16);
      brightStars.push({ x, y, duration: 8 + random() * 7, delay: -random() * 12 });
    }
    context.fillStyle = `rgba(${random() < .16 ? '245,211,161' : '220,238,235'},${alpha})`;
    context.beginPath(); context.arc(x, y, size, 0, Math.PI * 2); context.fill();
  }
  const result = { tile, brightStars };
  tileCache.set(key, result);
  if (tileCache.size > (mobile ? 24 : 64)) tileCache.delete(tileCache.keys().next().value);
  return result;
}

function drawStars() {
  const width = innerWidth, height = innerHeight;
  const scale = Math.min(devicePixelRatio || 1, 1.5, 2048 / Math.max(width, height));
  const pixelWidth = Math.round(width * scale), pixelHeight = Math.round(height * scale);
  if (starCanvas.width !== pixelWidth || starCanvas.height !== pixelHeight) {
    starCanvas.width = pixelWidth;
    starCanvas.height = pixelHeight;
  }
  const context = starCanvas.getContext('2d');
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, pixelWidth, pixelHeight);
  context.setTransform(scale * camera.zoom, 0, 0, scale * camera.zoom,
    scale * (width / 2 + camera.x), scale * (height / 2 + camera.y));
  const left = (-width / 2 - camera.x) / camera.zoom;
  const right = (width / 2 - camera.x) / camera.zoom;
  const top = (-height / 2 - camera.y) / camera.zoom;
  const bottom = (height / 2 - camera.y) / camera.zoom;
  let visibleGlints = 0;
  for (let ty = Math.floor(top / tileSize); ty <= Math.floor(bottom / tileSize); ty++) {
    for (let tx = Math.floor(left / tileSize); tx <= Math.floor(right / tileSize); tx++) {
      const { tile, brightStars } = getStarTile(tx, ty);
      context.drawImage(tile, tx * tileSize - 8, ty * tileSize - 8, tileSize + 16, tileSize + 16);
      for (const star of brightStars) {
        if (visibleGlints === glints.length) break;
        const x = width / 2 + camera.x + (tx * tileSize + star.x) * camera.zoom;
        const y = height / 2 + camera.y + (ty * tileSize + star.y) * camera.zoom;
        if (x < 0 || x > width || y < 0 || y > height) continue;
        const glint = glints[visibleGlints++];
        glint.style.left = `${x}px`;
        glint.style.top = `${y}px`;
        glint.style.setProperty('--duration', `${star.duration}s`);
        glint.style.setProperty('--delay', `${star.delay}s`);
        glint.hidden = false;
      }
    }
  }
  for (let i = visibleGlints; i < glints.length; i++) glints[i].hidden = true;
  cameraDirty = false;
}

function targetRate() {
  if (drag) return mobile ? 30 : 60;
  return document.querySelector('#reading-card').hidden ? Number(rate.value) : Math.min(15, Number(rate.value));
}

function updateLabels() {
  document.querySelector('#target').textContent = ` / 目标 ${targetRate()}`;
  pauseButton.textContent = playing ? '暂停流动' : '播放流动';
  document.body.classList.toggle('paused', !playing);
  if (ready) status.textContent = playing ? '实时生成中 · 云层缓慢流动' : '已暂停 · 当前画面保持不动';
}

function resize() {
  const preset = { low: [.55, 880], balanced: [.68, 1280], high: [.9, 1920] }[quality.value];
  const scale = Math.min(preset[0] * adaptiveScale * (drag ? .7 : 1), preset[1] / Math.max(innerWidth, innerHeight));
  const width = Math.max(1, Math.round(innerWidth * scale));
  const height = Math.max(1, Math.round(innerHeight * scale));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width; canvas.height = height;
    gl.viewport(0, 0, width, height);
  }
  document.querySelector('#resolution').textContent = `${width} × ${height}${adaptiveScale < 1 ? ' · 自动降画质' : ''}`;
}

function draw() {
  if (!ready || document.hidden) return;
  resize();
  if (cameraDirty) drawStars();
  gl.uniform2f(uniforms.u_view, innerWidth, innerHeight);
  gl.uniform2f(uniforms.u_pan, camera.x, camera.y);
  gl.uniform1f(uniforms.u_zoom, camera.zoom);
  gl.uniform1f(uniforms.u_time, elapsed);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
}

function tick(now) {
  frame = 0;
  if (!ready || !playing || document.hidden) return;
  elapsed += Math.min((now - previous) / 1000, .25);
  previous = now;
  const interval = 1000 / targetRate();
  if (now - lastDraw >= interval) {
    lastDraw = now - (now - lastDraw) % interval;
    const started = performance.now();
    draw();
    sampleCost += performance.now() - started;
    sampleFrames++;
    if (now - sampleStart >= 1000) {
      const fps = Math.round(sampleFrames * 1000 / (now - sampleStart));
      document.querySelector('#fps').textContent = fps;
      document.querySelector('#cpu').textContent = `${(sampleCost / sampleFrames).toFixed(2)} ms`;
      if (fps < targetRate() * .72) { slowSamples++; healthySamples = 0; }
      else if (fps >= targetRate() * .92) { healthySamples++; slowSamples = 0; }
      else { slowSamples = 0; healthySamples = 0; }
      if (slowSamples >= 3 && adaptiveScale > .72) {
        adaptiveScale = Math.max(.72, adaptiveScale * .82);
        slowSamples = 0;
      } else if (healthySamples >= 20 && adaptiveScale < 1) {
        adaptiveScale = Math.min(1, adaptiveScale / .82);
        healthySamples = 0;
      }
      sampleStart = now; sampleFrames = 0; sampleCost = 0;
    }
  }
  frame = requestAnimationFrame(tick);
}

function schedule() {
  cancelAnimationFrame(frame); frame = 0;
  document.body.classList.toggle('paused', !playing || document.hidden);
  previous = lastDraw = sampleStart = performance.now();
  sampleFrames = 0; sampleCost = 0;
  slowSamples = healthySamples = 0;
  document.querySelector('#fps').textContent = '—';
  document.querySelector('#cpu').textContent = '—';
  if (ready && playing && !document.hidden) frame = requestAnimationFrame(tick);
  else if (ready) draw();
}

function fallback(message) {
  ready = false;
  cancelAnimationFrame(frame); frame = 0;
  pauseButton.disabled = true;
  pauseButton.textContent = '动态效果不可用';
  status.textContent = message;
  document.querySelector('#fps').textContent = '—';
  document.querySelector('#cpu').textContent = '—';
}

function start() {
  drawStars();
  gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl) { fallback('当前设备不支持实时星空，已显示简化背景。'); return; }
  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader');
    return shader;
  }
  const vertex = compile(gl.VERTEX_SHADER, vertexSource), fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'program');
  gl.deleteShader(vertex); gl.deleteShader(fragment); gl.useProgram(program);
  const buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'a_position');
  gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  uniforms = {
    u_view: gl.getUniformLocation(program, 'u_view'),
    u_pan: gl.getUniformLocation(program, 'u_pan'),
    u_zoom: gl.getUniformLocation(program, 'u_zoom'),
    u_time: gl.getUniformLocation(program, 'u_time')
  };
  ready = true; pauseButton.disabled = false;
  updateLabels(); draw(); schedule();
}

pauseButton.addEventListener('click', () => { playing = !playing; updateLabels(); schedule(); });
quality.addEventListener('change', () => { adaptiveScale = 1; slowSamples = healthySamples = 0; draw(); });
rate.addEventListener('change', () => { updateLabels(); schedule(); });
const readingButton = document.querySelector('#reading');
function setReading(show) {
  document.body.classList.toggle('reading-mode', show);
  document.querySelector('#reading-card').hidden = !show;
  readingButton.setAttribute('aria-pressed', String(show));
  updateLabels(); schedule();
}
readingButton.addEventListener('click', () => setReading(document.querySelector('#reading-card').hidden));
document.querySelector('#close-reading').addEventListener('click', () => setReading(false));
const quietButton = document.querySelector('#quiet');
quietButton.addEventListener('click', () => {
  const quiet = document.body.classList.toggle('quiet-mode');
  quietButton.textContent = quiet ? '显示控制面板' : '纯净观看';
  quietButton.setAttribute('aria-pressed', String(quiet));
  if (quiet) setReading(false);
});
const interfaceElement = document.querySelector('.interface');
function cameraChanged() {
  cameraDirty = true;
  if (!ready) { drawStars(); return; }
  if (!playing && !cameraFrame) cameraFrame = requestAnimationFrame(() => {
    cameraFrame = 0;
    draw();
  });
}
interfaceElement.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary || event.target.closest('button, a, select, details')) return;
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  interfaceElement.setPointerCapture(event.pointerId);
  document.body.classList.add('dragging');
  updateLabels();
});
interfaceElement.addEventListener('pointermove', event => {
  if (!drag || event.pointerId !== drag.id) return;
  camera.x += event.clientX - drag.x;
  camera.y += event.clientY - drag.y;
  drag.x = event.clientX;
  drag.y = event.clientY;
  cameraChanged();
  event.preventDefault();
});
function stopDrag(event) {
  if (drag?.id !== event.pointerId) return;
  drag = null;
  document.body.classList.remove('dragging');
  updateLabels();
  if (!playing) cameraChanged();
}
interfaceElement.addEventListener('pointerup', stopDrag);
interfaceElement.addEventListener('pointercancel', stopDrag);
interfaceElement.addEventListener('lostpointercapture', stopDrag);
interfaceElement.addEventListener('wheel', event => {
  if (event.target.closest('button, a, select, details')) return;
  event.preventDefault();
  if (event.ctrlKey || event.metaKey) {
    const zoom = Math.max(.65, Math.min(1.8, camera.zoom * Math.exp(-event.deltaY * .002)));
    camera.x = event.clientX - innerWidth / 2 - (event.clientX - innerWidth / 2 - camera.x) * zoom / camera.zoom;
    camera.y = event.clientY - innerHeight / 2 - (event.clientY - innerHeight / 2 - camera.y) * zoom / camera.zoom;
    camera.zoom = zoom;
  } else {
    camera.x -= event.deltaX;
    camera.y -= event.deltaY;
  }
  cameraChanged();
}, { passive: false });
let starResizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(starResizeTimer);
  starResizeTimer = setTimeout(() => { cameraDirty = true; if (ready) draw(); else drawStars(); }, 140);
});
document.addEventListener('visibilitychange', schedule);
reducedMotion.addEventListener('change', () => { playing = !reducedMotion.matches; updateLabels(); schedule(); });
canvas.addEventListener('webglcontextlost', () => fallback('实时渲染已中断；刷新页面可重试。'));
updateLabels();
try { start(); } catch (error) { console.error(error); fallback('实时星空加载失败；请通过本地服务打开此页。'); }
