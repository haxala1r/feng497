// Sahte robot: firmware/main/main.ino ile aynı API'yi taklit eder.
// Hem tarayıcıda (arayüzün "Demo" modu) hem de Node'da (mock-server.js)
// kullanılır. Robot fiziksel olarak olmadığı için sunumda bu kullanılır.
//
// Basit bir dünya simülasyonu var: robot bir enkaz alanında ilerliyor,
// zeminin eğimi konuma göre değişiyor ve alanda bir "kazazede" (sıcak
// nokta) var. Robot ona doğru döndükçe termal kamerada belirginleşir.
(function (root) {
  "use strict";

  var DIR_NAMES = ["left", "right", "forward", "backward"];
  var DEFAULT_SPEED = 180;
  var WATCHDOG_MS = 500;
  var ROLLOVER_DEG = 45;

  function createMockRobot(options) {
    options = options || {};
    var now = options.now || function () { return Date.now(); };

    var s = {
      state: "stopped",
      dir: null,
      speed: DEFAULT_SPEED,
      lastFeed: now(),
      lastUpdate: now(),
      // Konum (metre) ve yön (radyan, 0 = +x yönü).
      x: 0, y: 0, heading: 0,
      imuOk: options.imuOk !== false,
      amgOk: options.amgOk !== false,
      // Kazazedenin konumu.
      target: options.target || { x: 3.5, y: 1 },
    };

    // Zemin eğimi: konuma bağlı yumuşak tepeler. Yer yer 45°'yi aşar.
    function slopeAt(x, y) {
      return {
        pitch: 52 * Math.sin(x * 0.55) * Math.cos(y * 0.3),
        roll: 28 * Math.sin(y * 0.7 + 1) * Math.cos(x * 0.25),
      };
    }

    function update() {
      var t = now();
      var dt = Math.min((t - s.lastUpdate) / 1000, 1);
      s.lastUpdate = t;

      // Firmware'deki watchdog: 500 ms istek yoksa dur.
      if (s.state === "moving" && t - s.lastFeed > WATCHDOG_MS) stop();

      if (s.state === "moving") {
        var v = (s.speed / 255) * 0.5;      // en hızlı 0.5 m/s
        var w = (s.speed / 255) * 1.6;      // en hızlı 1.6 rad/s dönüş
        if (s.dir === "forward" || s.dir === "backward") {
          var sign = s.dir === "forward" ? 1 : -1;
          s.x += Math.cos(s.heading) * v * dt * sign;
          s.y += Math.sin(s.heading) * v * dt * sign;
        } else if (s.dir === "left") {
          s.heading += w * dt;
        } else if (s.dir === "right") {
          s.heading -= w * dt;
        }
      }
    }

    function stop() {
      s.state = "stopped";
      s.dir = null;
    }

    function tilt() {
      var g = slopeAt(s.x, s.y);
      // Zeminin eğimini robotun yönüne göre pitch/roll'a çevir.
      var c = Math.cos(s.heading), si = Math.sin(s.heading);
      var vib = s.state === "moving" ? 1.5 : 0.3;
      return {
        pitch: g.pitch * c + g.roll * si + (Math.random() - 0.5) * vib,
        roll: -g.pitch * si + g.roll * c + (Math.random() - 0.5) * vib,
      };
    }

    // AMG8833: 8x8, yaklaşık 60° görüş açısı. Satır satır, sol üstten.
    function thermalPixels() {
      var px = [];
      var dx = s.target.x - s.x, dy = s.target.y - s.y;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var bearing = Math.atan2(dy, dx) - s.heading;
      bearing = Math.atan2(Math.sin(bearing), Math.cos(bearing));
      var fov = Math.PI / 3;
      // Kazazedenin görüntüdeki sütunu (0..7). Sola doğru = küçük sütun.
      var col = 3.5 - (bearing / (fov / 2)) * 4;
      var size = Math.max(0.6, Math.min(3.5, 3 / Math.max(dist, 0.4)));
      var peak = 35.5 - Math.min(dist, 8) * 1.1;
      var visible = Math.abs(bearing) < fov / 2 + 0.3 && dist < 9;
      var t = now() / 1000;
      for (var r = 0; r < 8; r++) {
        for (var c = 0; c < 8; c++) {
          // Enkaz zemini: 21-25 °C arası, hafif dalgalı.
          var base = 22.5 + 1.2 * Math.sin(c * 0.9 + s.x) * Math.cos(r * 0.7 + s.y)
                   + (r / 7) * 0.8 + (Math.random() - 0.5) * 0.4
                   + 0.2 * Math.sin(t + r + c);
          var v = base;
          if (visible) {
            var dc = c - col, dr = r - 4.5;
            var k = Math.exp(-(dc * dc + dr * dr * 0.6) / (2 * size * size));
            v = base + (peak - base) * k;
          }
          px.push(Math.round(v * 100) / 100);
        }
      }
      return px;
    }

    function stateBody() {
      var b = { ok: true, state: s.state };
      if (s.state === "moving") { b.dir = s.dir; b.speed = s.speed; }
      if (s.imuOk) {
        var a = tilt();
        b.pitch = Math.round(a.pitch * 10) / 10;
        b.roll = Math.round(a.roll * 10) / 10;
        b.rollover_warning = Math.abs(a.pitch) > ROLLOVER_DEG || Math.abs(a.roll) > ROLLOVER_DEG;
      } else {
        b.pitch = null; b.roll = null; b.rollover_warning = null;
      }
      if (s.amgOk) {
        b.max_temp = Math.round(Math.max.apply(null, thermalPixels()) * 10) / 10;
      } else {
        b.max_temp = null;
      }
      return b;
    }

    function parseQuery(q) {
      var out = {};
      (q || "").split("&").forEach(function (part) {
        if (!part) return;
        var i = part.indexOf("=");
        if (i < 0) return;
        out[part.slice(0, i)] = decodeURIComponent(part.slice(i + 1));
      });
      return out;
    }

    // "/move?dir=forward&speed=200" -> { status, body }
    // body null ise cevap gövdesizdir (204).
    function handle(target) {
      update();
      var i = target.indexOf("?");
      var path = i < 0 ? target : target.slice(0, i);
      var query = parseQuery(i < 0 ? "" : target.slice(i + 1));

      if (path === "/ping") {
        s.lastFeed = now();
        return { status: 204, body: null };
      }
      if (path === "/move") {
        s.lastFeed = now();
        if (DIR_NAMES.indexOf(query.dir) < 0) return { status: 400, body: { ok: false } };
        var speed = DEFAULT_SPEED;
        if (query.speed !== undefined) {
          speed = parseInt(query.speed, 10) || 0;
          speed = Math.max(0, Math.min(255, speed));
        }
        s.state = "moving"; s.dir = query.dir; s.speed = speed;
        return { status: 200, body: stateBody() };
      }
      if (path === "/stop") {
        s.lastFeed = now();
        stop();
        return { status: 200, body: stateBody() };
      }
      if (path === "/status") {
        s.lastFeed = now();
        return { status: 200, body: stateBody() };
      }
      if (path === "/thermal") {
        s.lastFeed = now();
        if (!s.amgOk) return { status: 503, body: { ok: false } };
        return { status: 200, body: { unit: "C", width: 8, height: 8, pixels: thermalPixels() } };
      }
      return { status: 404, body: { ok: false } };
    }

    return {
      handle: handle,
      // Demo kamera görüntüsü için robotun konumu (gerçek robotta yok).
      pose: function () {
        update();
        var a = s.imuOk ? tilt() : { pitch: 0, roll: 0 };
        return { x: s.x, y: s.y, heading: s.heading, target: s.target, pitch: a.pitch, roll: a.roll, moving: s.state === "moving" };
      },
      // Sunumda sensör arızası göstermek için.
      setSensors: function (imuOk, amgOk) { s.imuOk = imuOk; s.amgOk = amgOk; },
    };
  }

  root.createMockRobot = createMockRobot;
  if (typeof module !== "undefined" && module.exports) module.exports = { createMockRobot: createMockRobot };
})(typeof window !== "undefined" ? window : globalThis);
