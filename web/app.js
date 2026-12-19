// Operator interface. It talks to the robot exactly as described in the
// "API Contract" section of README.md and in firmware/main/main.ino.
"use strict";
{
// ---- Settings ----
const LOCAL_BASE = "http://localhost:8080"; // node web/mock-server.js
const TICK_MS = 150;          // Watchdog is 500 ms; README asks for a request at least every 250 ms.
const THERMAL_EVERY = 4;      // /thermal every 4th tick (about 0.6 s).
const TIMEOUT_MS = 400;
const HUMAN_MIN = 28, HUMAN_MAX = 42; // Possible human body heat (lower under rubble or clothes).
const FIRE_MIN = 50;                  // Above this is dangerous heat.
const SCALE_MIN = 20, SCALE_MAX = 40; // Heat map colour range (°C).
const T_LO = 18, T_HI = 48;           // Vertical range of the temperature chart.

const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const $ = (id) => document.getElementById(id);
const ui = {
  mode: store.get("mode", "demo"),
  held: null,           // Direction being held.
  stopPending: false,   // Send /stop on the next request.
  connected: null,
  rollover: false,
  heat: null,           // null | "human" | "fire"
  tick: 0,
  px: null,             // Latest thermal frame (64 values).
  last: null,           // Latest state response.
  marks: 0,
};
const mock = createMockRobot();

// ---- Talking to the robot ----
function base() {
  if (ui.mode === "local") return LOCAL_BASE;
  return ($("robot-url").value.trim() || "http://192.168.4.1").replace(/\/+$/, "");
}

// The Arduino answers one request at a time, so requests are sent in sequence.
async function api(target) {
  if (ui.mode === "demo") {
    await new Promise((r) => setTimeout(r, 15 + Math.random() * 25));
    return mock.handle(target);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(base() + target, { signal: ctrl.signal });
    const body = res.status === 204 ? null : await res.json();
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

async function tick() {
  const t0 = performance.now();
  try {
    let r;
    if (ui.stopPending) {
      // Keep sending /stop until the robot confirms it. On failure
      // stopPending stays true; otherwise /status requests would feed the
      // watchdog and the robot could keep driving.
      r = await api("/stop");
      if (r.status === 200) ui.stopPending = false;
    } else if (ui.held) {
      r = await api(`/move?dir=${ui.held}&speed=${$("speed").value}`);
    } else {
      r = await api("/status");
    }
    if (r.status === 200) showState(r.body);
    if (ui.tick++ % THERMAL_EVERY === 0) {
      const th = await api("/thermal");
      ui.px = th.status === 200 ? th.body.pixels : null;
      drawThermal();
    }
    setConnected(true, performance.now() - t0);
  } catch {
    setConnected(false);
  }
  setTimeout(tick, Math.max(0, TICK_MS - (performance.now() - t0)));
}

// ---- Driving ----
const DIR_TR = { forward: "Forward", backward: "Backward", left: "Turning left", right: "Turning right" };
const KEYS = {
  ArrowUp: "forward", KeyW: "forward", ArrowDown: "backward", KeyS: "backward",
  ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
};
function paintDirs() {
  document.querySelectorAll(".wedge").forEach((b) => b.classList.toggle("active", b.dataset.dir === ui.held));
}
function startDrive(dir) {
  if (ui.held === dir) return;
  ui.held = dir;
  ui.stopPending = false;
  paintDirs();
}
function endDrive(dir) {
  if (dir && ui.held !== dir) return;
  if (ui.held) ui.stopPending = true;
  ui.held = null;
  paintDirs();
}
function emergencyStop() {
  ui.held = null;
  ui.stopPending = true;
  paintDirs();
  for (const id of ["stop", "stop-top"]) {
    $(id).classList.add("hit");
    setTimeout(() => $(id).classList.remove("hit"), 150);
  }
  log("Emergency stop", "danger");
}
function setSpeed(v) {
  $("speed").value = v;
  $("speed-val").textContent = v;
  $("speed").style.setProperty("--p", `${(v / 255) * 100}%`);
  document.querySelectorAll("#presets button").forEach((b) => b.classList.toggle("on", +b.dataset.v === +v));
}

document.querySelectorAll(".wedge").forEach((b) => {
  b.addEventListener("pointerdown", (e) => { b.setPointerCapture(e.pointerId); startDrive(b.dataset.dir); });
  b.addEventListener("pointerup", () => endDrive(b.dataset.dir));
  b.addEventListener("pointercancel", () => endDrive(b.dataset.dir));
});
$("stop").addEventListener("click", emergencyStop);
$("stop-top").addEventListener("click", emergencyStop);
$("speed").addEventListener("input", () => setSpeed($("speed").value));
document.querySelectorAll("#presets button").forEach((b) => b.addEventListener("click", () => setSpeed(b.dataset.v)));
document.addEventListener("keydown", (e) => {
  if (e.target.matches("input[type=text], select")) return;
  if (e.code === "Space") { e.preventDefault(); emergencyStop(); return; }
  if (e.code === "KeyK") { markDetection(); return; }
  if (e.code === "Digit1") setSpeed(110);
  if (e.code === "Digit2") setSpeed(180);
  if (e.code === "Digit3") setSpeed(255);
  if (KEYS[e.code]) { e.preventDefault(); startDrive(KEYS[e.code]); }
});
document.addEventListener("keyup", (e) => { if (KEYS[e.code]) endDrive(KEYS[e.code]); });
// Leaving the window does not count as releasing a key; stop to be safe.
window.addEventListener("blur", () => endDrive());

// ---- State display ----
const isNum = (v) => typeof v === "number";
const deg = (v) => (isNum(v) ? `${v > 0 ? "+" : ""}${v.toFixed(1)}°` : "no sensor");

function showState(s) {
  ui.last = s;
  const moving = s.state === "moving";
  $("st-chip").textContent = moving ? DIR_TR[s.dir] : "Stopped";
  $("st-chip").className = "chip" + (moving ? " moving" : "");
  // In the side view the C legs spin with the drive direction.
  const hero = document.querySelector(".hero");
  hero.classList.toggle("fwd", moving && s.dir === "forward");
  hero.classList.toggle("rev", moving && s.dir === "backward");
  hero.classList.toggle("turn", moving && (s.dir === "left" || s.dir === "right"));
  if (moving) hero.style.setProperty("--dur", `${(1.6 - (s.speed / 255) * 1.2).toFixed(2)}s`);

  $("pitch").textContent = deg(s.pitch);
  $("roll").textContent = deg(s.roll);
  // Nose up = positive pitch; the front is drawn on the right and pivots where it touches the ground.
  $("rb").setAttribute("transform", `rotate(${-(s.pitch || 0)} 0 66)`);
  $("roll-g").setAttribute("transform", `rotate(${s.roll || 0})`);
  document.querySelector(".stats").classList.toggle("danger", !!s.rollover_warning);
  hero.classList.toggle("danger", !!s.rollover_warning);
  if (!!s.rollover_warning !== ui.rollover) {
    ui.rollover = !!s.rollover_warning;
    log(ui.rollover ? `Rollover risk (${deg(s.pitch)} / ${deg(s.roll)})` : "Tilt back to normal", ui.rollover ? "danger" : "ok");
  }

  const t = s.max_temp;
  const txt = isNum(t) ? `${t.toFixed(1)} °C` : "—";
  $("max-temp").textContent = txt;
  pushTemp(t);
  let heat = null;
  if (isNum(t) && t >= FIRE_MIN) heat = "fire";
  else if (isNum(t) && t >= HUMAN_MIN && t <= HUMAN_MAX) heat = "human";
  $("temp-note").textContent = !isNum(t) ? "No thermal camera"
    : heat === "human" ? "Possible survivor"
    : heat === "fire" ? "Dangerous heat"
    : "Hottest spot";
  document.querySelector(".temp-card").className = "card temp-card " + (heat || "");
  if (heat !== ui.heat) {
    ui.heat = heat;
    if (heat === "human") log(`Possible survivor: ${t.toFixed(1)} °C`, "warn");
    if (heat === "fire") log(`Dangerous heat: ${t.toFixed(1)} °C`, "danger");
  }
  renderBanner();
}

// Where the hot spot is in the image: column 0-7 (left to right).
function hotspot() {
  if (!ui.px) return null;
  let i = 0;
  for (let k = 1; k < 64; k++) if (ui.px[k] > ui.px[i]) i = k;
  let c = i % 8;
  if ($("mirror").checked) c = 7 - c;
  return { r: Math.floor(i / 8), c, t: ui.px[i] };
}
const side = (c) => (c <= 2 ? "on the left" : c >= 5 ? "on the right" : "straight ahead");

function renderBanner() {
  const b = $("banner");
  let text = "", cls = "";
  if (ui.connected === false) { text = "No connection. The robot stops on its own."; cls = "danger"; }
  else if (ui.rollover) { text = "Rollover risk: tilt above 45°. Back off."; cls = "danger"; }
  else if (ui.heat === "fire") { text = "Very high temperature. Keep away."; cls = "danger"; }
  else if (ui.heat === "human") {
    const h = hotspot();
    text = `Possible survivor${h ? ", " + side(h.c) : ""}`; cls = "human";
  }
  b.textContent = text;
  b.className = "banner " + cls + (text ? "" : " hidden");
}

function setConnected(on, ms) {
  $("latency").textContent = on ? `${Math.round(ms)} ms` : "";
  if (on === ui.connected) return;
  ui.connected = on;
  $("link").className = "pill " + (on ? "on" : "off");
  $("link-text").textContent = on ? "Connected" : "No connection";
  document.body.classList.toggle("offline", !on);
  log(on ? "Connected" : "Connection lost", on ? "ok" : "danger");
  if (!on) endDrive();
  renderBanner();
  viewMessage();
}

// ---- Thermal image ----
const STOPS = [
  [0, [12, 10, 40]], [0.25, [84, 24, 124]], [0.5, [200, 44, 84]],
  [0.75, [246, 142, 22]], [1, [255, 248, 196]],
];
function color(v) {
  const x = Math.max(0, Math.min(1, (v - SCALE_MIN) / (SCALE_MAX - SCALE_MIN)));
  for (let i = 1; i < STOPS.length; i++) {
    if (x <= STOPS[i][0]) {
      const [p0, c0] = STOPS[i - 1], [p1, c1] = STOPS[i], k = (x - p0) / (p1 - p0);
      return c0.map((c, j) => Math.round(c + (c1[j] - c) * k));
    }
  }
  return STOPS[STOPS.length - 1][1];
}
$("legend-bar").style.background =
  `linear-gradient(to right, ${STOPS.map(([p, c]) => `rgb(${c}) ${p * 100}%`).join(", ")})`;
$("leg-min").textContent = `${SCALE_MIN}°`;
$("leg-max").textContent = `${SCALE_MAX}°`;

const small = document.createElement("canvas");
small.width = small.height = 64;
// The thermal camera sees 60°, the video camera about 70°. This ratio puts
// the hot spot in the right place on the camera image.
const THERMAL_FOV = 60, CAM_FOV = 70;
function drawThermal() {
  const cv = $("thermal"), box = $("pip"), dpr = window.devicePixelRatio || 1;
  const W = Math.round(box.clientWidth * dpr), H = Math.round(box.clientHeight * dpr);
  if (!W || !H) return;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, W, H);
  const px = ui.px;
  $("pip-msg").classList.toggle("hidden", !!px || ui.connected === false);
  viewMessage();
  if (!px) { $("spot").classList.add("hidden"); return; }

  const mirror = $("mirror").checked;
  const at = (r, c) => px[Math.min(7, r) * 8 + (mirror ? 7 - Math.min(7, c) : Math.min(7, c))];
  // Scale 8x8 up to 64x64 bilinearly, then draw it smoothed.
  const img = small.getContext("2d").createImageData(64, 64);
  for (let y = 0; y < 64; y++) {
    const fy = (y / 63) * 7, r = Math.floor(fy), dy = fy - r;
    for (let x = 0; x < 64; x++) {
      const fx = (x / 63) * 7, c = Math.floor(fx), dx = fx - c;
      const v = at(r, c) * (1 - dx) * (1 - dy) + at(r, c + 1) * dx * (1 - dy)
              + at(r + 1, c) * (1 - dx) * dy + at(r + 1, c + 1) * dx * dy;
      const [R, G, B] = color(v), i = (y * 64 + x) * 4;
      img.data[i] = R; img.data[i + 1] = G; img.data[i + 2] = B; img.data[i + 3] = 255;
    }
  }
  small.getContext("2d").putImageData(img, 0, 0);
  // In overlay mode the thermal image covers the matching area of the camera.
  const overlay = $("view").dataset.pip === "overlay" && !noCamera();
  const k = overlay ? THERMAL_FOV / CAM_FOV : 1;
  const SW = W * k, SH = overlay ? H * k * (4 / 3) * (3 / 4) : H;
  const x0 = (W - SW) / 2, y0 = (H - SH) / 2;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(small, x0, y0, SW, SH);

  if ($("show-values").checked) {
    const cw = SW / 8, ch = SH / 8;
    ctx.font = `600 ${Math.max(9, Math.round(Math.min(cw, ch) * 0.26))}px -apple-system, system-ui, sans-serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const v = at(r, c).toFixed(1), x = x0 + (c + 0.5) * cw, y = y0 + (r + 0.5) * ch;
      ctx.fillStyle = "rgba(0,0,0,.6)"; ctx.fillText(v, x + 1, y + 1);
      ctx.fillStyle = "#fff"; ctx.fillText(v, x, y);
    }
  }

  // Mark the hot spot on the main camera image.
  const h = hotspot(), spot = $("spot");
  const show = h && h.t >= HUMAN_MIN;
  spot.classList.toggle("hidden", !show);
  if (show) {
    const kk = noCamera() ? 1 : THERMAL_FOV / CAM_FOV;
    spot.style.left = `${50 + ((h.c + 0.5) / 8 - 0.5) * kk * 100}%`;
    spot.style.top = `${50 + ((h.r + 0.5) / 8 - 0.5) * kk * 100}%`;
    $("spot-t").textContent = `${h.t.toFixed(1)} °C`;
  }
}
new ResizeObserver(drawThermal).observe($("pip"));
$("show-values").addEventListener("change", drawThermal);
$("mirror").addEventListener("change", () => { store.set("mirror", $("mirror").checked ? "1" : "0"); drawThermal(); });

// Without a camera address the thermal image fills the main view (style.css: .nocam).
const noCamera = () => ui.mode !== "demo" && !$("cam-url").value.trim();

// No connection: a message covers the view. No camera: a small note at the bottom.
function viewMessage() {
  const m = $("view-msg");
  let text = "";
  if (ui.connected === false) text = "No connection. The robot stops on its own.";
  else if (noCamera()) text = "No camera address, add one in Settings";
  m.textContent = text;
  m.classList.toggle("note", ui.connected !== false);
  m.classList.toggle("hidden", !text);
}

// ---- Thermal window mode ----
function setPip(v) {
  if (!["corner", "overlay", "off"].includes(v)) v = "corner";
  $("view").dataset.pip = v;
  document.querySelectorAll("#pipmode button").forEach((b) => b.classList.toggle("on", b.dataset.pip === v));
  store.set("pip", v);
  requestAnimationFrame(drawThermal);
}
document.querySelectorAll("#pipmode button").forEach((b) => b.addEventListener("click", () => setPip(b.dataset.pip)));

// ---- Camera ----
// On the real robot the picture comes from the camera module's MJPEG stream
// through <img> (not from the Arduino). In demo mode a simulated rubble view
// is drawn from the robot's position.
function setCam() {
  const url = $("cam-url").value.trim();
  store.set("cam", url);
  const real = ui.mode !== "demo";
  $("camsim").classList.toggle("hidden", real);
  $("cam").classList.toggle("hidden", !real || !url);
  $("view").classList.toggle("nocam", noCamera());
  $("cam-state").textContent = !real ? "DEMO" : url ? "LIVE" : "THERMAL";
  if (real && url) $("cam").src = url; else $("cam").removeAttribute("src");
  viewMessage();
}
$("cam-url").addEventListener("change", setCam);
$("robot-url").addEventListener("change", () => store.set("robot", $("robot-url").value.trim()));

// Simple repeatable random number generator (same rubble on every load).
function rng(seed) { return () => ((seed = (seed * 16807) % 2147483647) / 2147483647); }
const DEBRIS = (() => {
  const R = rng(42), list = [];
  // Keep the corridor between the start and the victim clear.
  const tx = 3.5, ty = 1;
  const nearPath = (x, y) => {
    const t = Math.max(0, Math.min(1, (x * tx + y * ty) / (tx * tx + ty * ty)));
    return Math.hypot(x - t * tx, y - t * ty) < 0.9 || Math.hypot(x, y) < 1.6;
  };
  while (list.length < 150) {
    const px = -4 + R() * 16, py = -7 + R() * 14;
    if (nearPath(px, py)) continue;
    const kind = R() < 0.55 ? "slab" : R() < 0.75 ? "brick" : "rebar";
    const n = 5 + Math.floor(R() * 3), pts = [];
    for (let j = 0; j < n; j++) {
      const a = (j / n) * Math.PI, rr = 0.6 + R() * 0.4;
      pts.push([Math.cos(a) * rr, -Math.sin(a) * rr * (0.4 + R() * 0.7)]);
    }
    const g = 70 + Math.floor(R() * 70);
    list.push({
      x: px, y: py, size: kind === "rebar" ? 0.6 + R() : 0.25 + R() * 0.9, kind, pts,
      col: kind === "brick" ? [130 + g / 3, 70 + g / 4, 55] : [g + 20, g + 14, g + 6], tilt: (R() - 0.5) * 1.2,
    });
  }
  return list;
})();

function drawCamSim() {
  requestAnimationFrame(drawCamSim);
  if (ui.mode !== "demo") return;
  const cv = $("camsim"), dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (!W || !H) return;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const ctx = cv.getContext("2d"), p = mock.pose();
  const focal = W / 2 / Math.tan((CAM_FOV / 2) * Math.PI / 180);
  const camH = 0.35;
  const shake = p.moving ? Math.sin(performance.now() / 45) * 2 * dpr : 0;
  const horizon = H * 0.42 + p.pitch * (H / 90) + shake;

  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate((-p.roll * Math.PI) / 180);
  ctx.translate(-W / 2, -H / 2);
  // Dust cloud (sky) and ground.
  let g = ctx.createLinearGradient(0, -H, 0, horizon);
  g.addColorStop(0, "#3d3833"); g.addColorStop(1, "#a59886");
  ctx.fillStyle = g; ctx.fillRect(-W, -H, W * 3, horizon + H);
  g = ctx.createLinearGradient(0, horizon, 0, H * 2);
  g.addColorStop(0, "#8a7f71"); g.addColorStop(0.3, "#5a5148"); g.addColorStop(1, "#231f1b");
  ctx.fillStyle = g; ctx.fillRect(-W, horizon, W * 3, H * 2);

  const cosH = Math.cos(-p.heading), sinH = Math.sin(-p.heading);
  const project = (wx, wy) => {
    const dx = wx - p.x, dy = wy - p.y;
    return { f: dx * cosH - dy * sinH, l: dx * sinH + dy * cosH };
  };
  const haze = [165, 152, 134];
  const fog = (c, f) => { const k = Math.min(1, f / 9); return `rgb(${c.map((v, i) => Math.round(v + (haze[i] - v) * k)).join(",")})`; };

  const items = DEBRIS.map((d) => ({ d, ...project(d.x, d.y) }));
  const victim = project(p.target.x, p.target.y);
  items.push({ victim: true, ...victim });
  items.sort((a, b) => b.f - a.f);
  for (const it of items) {
    if (it.f < (it.victim ? 0.3 : 0.7) || it.f > 14) continue;
    const sx = W / 2 - (it.l / it.f) * focal;
    const sy = horizon + (camH / it.f) * focal;
    if (sx < -W || sx > W * 2) continue;
    if (it.victim) { drawVictim(ctx, sx, sy, focal / it.f, it.f, fog); continue; }
    const d = it.d, s = (d.size / it.f) * focal;
    ctx.fillStyle = fog(d.col, it.f);
    if (d.kind === "rebar") {
      ctx.strokeStyle = fog([60, 45, 38], it.f); ctx.lineWidth = Math.max(1, s * 0.04);
      ctx.beginPath(); ctx.moveTo(sx - s * 0.5, sy); ctx.lineTo(sx + s * 0.5 * Math.cos(d.tilt), sy - s * Math.abs(Math.sin(d.tilt)) - s * 0.3); ctx.stroke();
      continue;
    }
    ctx.beginPath();
    d.pts.forEach(([px, py], j) => {
      const xx = sx + px * s * Math.cos(d.tilt * 0.3) - py * s * 0.2, yy = sy + py * s;
      j ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy);
    });
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,.18)"; ctx.lineWidth = 1; ctx.stroke();
  }
  ctx.restore();

  // Light grain, to feel like a real camera.
  ctx.fillStyle = "rgba(255,255,255,.025)";
  for (let i = 0; i < 120; i++) ctx.fillRect(Math.random() * W, Math.random() * H, 2, 2);
}

// A victim partly visible under rubble: head, shoulder and a reaching arm.
function drawVictim(ctx, x, y, s, f, fog) {
  const u = s * 0.1; // 10 cm
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = fog([60, 82, 120], f);          // clothes
  ctx.beginPath(); ctx.ellipse(0, -u * 1.2, u * 3.2, u * 1.4, -0.1, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = fog([196, 150, 120], f);        // skin
  ctx.beginPath(); ctx.arc(-u * 3.6, -u * 1.8, u * 1.15, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = fog([196, 150, 120], f); ctx.lineWidth = u * 0.8; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(-u * 2.2, -u * 0.6); ctx.lineTo(-u * 4.2, u * 0.6); ctx.lineTo(-u * 5.6, u * 0.4); ctx.stroke();
  ctx.fillStyle = fog([118, 112, 104], f);        // concrete slab on top
  ctx.beginPath(); ctx.moveTo(-u * 1.5, -u * 3.4); ctx.lineTo(u * 4.8, -u * 2.6); ctx.lineTo(u * 5.4, u * 0.4); ctx.lineTo(-u * 1.2, u * 0.6); ctx.closePath(); ctx.fill();
  ctx.restore();
}
requestAnimationFrame(drawCamSim);

// ---- Saving detections ----
function markDetection() {
  const s = ui.last, h = hotspot();
  ui.marks++;
  const parts = [`Detection #${ui.marks}`];
  if (s && isNum(s.max_temp)) parts.push(`${s.max_temp.toFixed(1)} °C`);
  if (h) parts.push(side(h.c));
  if (s && isNum(s.pitch)) parts.push(`tilt ${deg(s.pitch)} / ${deg(s.roll)}`);
  log(parts.join(", "), "warn");
}
$("mark").addEventListener("click", markDetection);

// ---- Event log ----
function log(text, kind = "") {
  const li = document.createElement("li");
  const time = document.createElement("time");
  time.textContent = new Date().toLocaleTimeString("en-GB");
  const span = document.createElement("span");
  span.className = kind;
  span.textContent = text;
  li.append(time, span);
  $("log").prepend(li);
  while ($("log").children.length > 100) $("log").lastChild.remove();
}

// ---- Connection mode ----
function setMode(m) {
  ui.mode = m;
  store.set("mode", m);
  $("mode").value = m;
  $("demo-tools").classList.toggle("hidden", m !== "demo");
  ui.connected = null;
  ui.px = null;
  log(`Mode: ${$("mode").selectedOptions[0].textContent}`);
  setCam();
}
$("mode").addEventListener("change", () => { endDrive(); setMode($("mode").value); });
const syncFail = () => mock.setSensors(!$("fail-imu").checked, !$("fail-amg").checked);
$("fail-imu").addEventListener("change", syncFail);
$("fail-amg").addEventListener("change", syncFail);

// ---- Temperature chart (last 60 s) ----
const hist = [];
const HIST_MS = 60000;
function pushTemp(t) {
  const now = Date.now();
  if (isNum(t)) hist.push([now, t]);
  while (hist.length && now - hist[0][0] > HIST_MS) hist.shift();
  const y = (v) => 90 - ((Math.max(T_LO, Math.min(T_HI, v)) - T_LO) / (T_HI - T_LO)) * 90;
  $("band").setAttribute("y", y(HUMAN_MAX));
  $("band").setAttribute("height", y(HUMAN_MIN) - y(HUMAN_MAX));
  if (hist.length < 2) { $("spark-line").removeAttribute("d"); return; }
  const pts = hist.map(([ts, v]) => `${(300 - ((now - ts) / HIST_MS) * 300).toFixed(1)},${y(v).toFixed(1)}`);
  $("spark-line").setAttribute("d", "M" + pts.join(" L"));
}

// ---- Settings ----
$("gear").addEventListener("click", (e) => {
  e.stopPropagation();
  const open = $("settings").classList.toggle("hidden") === false;
  $("gear").setAttribute("aria-expanded", open);
});
document.addEventListener("click", (e) => {
  if (!$("settings").contains(e.target)) { $("settings").classList.add("hidden"); $("gear").setAttribute("aria-expanded", false); }
});

// ---- Appearance (style) choice ----
const STYLES = ["acik", "menu", "koyu"];
function setStyle(v) {
  if (!STYLES.includes(v)) v = "acik";
  document.documentElement.dataset.style = v;
  $("style").value = v;
  store.set("style", v);
}
$("style").addEventListener("change", () => setStyle($("style").value));
document.querySelectorAll(".side a").forEach((a) => a.addEventListener("click", (e) => {
  e.preventDefault();
  document.querySelectorAll(".side a").forEach((x) => x.classList.toggle("on", x === a));
  document.querySelector("." + a.dataset.go).scrollIntoView({ behavior: "smooth", block: "start" });
}));
// For screenshots: index.html#acik, #menu or #koyu
setStyle(STYLES.includes(location.hash.slice(1)) ? location.hash.slice(1) : store.get("style", "acik"));

// ---- Start ----
$("robot-url").value = store.get("robot", "http://192.168.4.1");
$("cam-url").value = store.get("cam", "");
$("mirror").checked = store.get("mirror", "0") === "1";
setCam();
setSpeed(180);
setPip(store.get("pip", "corner"));
setMode(ui.mode);
tick();
}
