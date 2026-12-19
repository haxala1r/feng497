// Mock robot: imitates the same API as firmware/main/main.ino.
// Used both in the browser (the interface's "Demo" mode) and in Node
// (mock-server.js), so the interface can be shown without the robot.
//
// It has a simple world simulation: the robot moves through a rubble field,
// the ground slope changes with position, and there is a "victim" (a hot
// spot). It shows up more clearly on the thermal camera as the robot turns
// towards it.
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
      // Position (metres) and heading (radians, 0 = +x).
      x: 0, y: 0, heading: 0,
      imuOk: options.imuOk !== false,
      amgOk: options.amgOk !== false,
      // Position of the victim.
      target: options.target || { x: 3.5, y: 1 },
    };

    // Ground slope: smooth hills that depend on position. Goes above 45° in places.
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

      // Same watchdog as the firmware: stop after 500 ms without a request.
      if (s.state === "moving" && t - s.lastFeed > WATCHDOG_MS) stop();

      if (s.state === "moving") {
        var v = (s.speed / 255) * 0.5;      // at most 0.5 m/s
        var w = (s.speed / 255) * 1.6;      // at most 1.6 rad/s turning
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
      // Turn the ground slope into pitch/roll for the robot's heading.
      var c = Math.cos(s.heading), si = Math.sin(s.heading);
      var vib = s.state === "moving" ? 1.5 : 0.3;
      return {
        pitch: g.pitch * c + g.roll * si + (Math.random() - 0.5) * vib,
        roll: -g.pitch * si + g.roll * c + (Math.random() - 0.5) * vib,
      };
    }

    // AMG8833: 8x8, about 60° field of view. Row by row, from the top left.
    function thermalPixels() {
      var px = [];
      var dx = s.target.x - s.x, dy = s.target.y - s.y;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var bearing = Math.atan2(dy, dx) - s.heading;
      bearing = Math.atan2(Math.sin(bearing), Math.cos(bearing));
      var fov = Math.PI / 3;
      // Column of the victim in the image (0..7). Further left = smaller column.
      var col = 3.5 - (bearing / (fov / 2)) * 4;
      var size = Math.max(0.6, Math.min(3.5, 3 / Math.max(dist, 0.4)));
      var peak = 35.5 - Math.min(dist, 8) * 1.1;
      var visible = Math.abs(bearing) < fov / 2 + 0.3 && dist < 9;
      var t = now() / 1000;
      for (var r = 0; r < 8; r++) {
        for (var c = 0; c < 8; c++) {
          // Rubble floor: 21-25 °C, slightly uneven.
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
    // A null body means a response without a body (204).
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
      // Robot pose for the demo camera view (not on the real robot).
      pose: function () {
        update();
        var a = s.imuOk ? tilt() : { pitch: 0, roll: 0 };
        return { x: s.x, y: s.y, heading: s.heading, target: s.target, pitch: a.pitch, roll: a.roll, moving: s.state === "moving" };
      },
      // To show a sensor failure in a presentation.
      setSensors: function (imuOk, amgOk) { s.imuOk = imuOk; s.amgOk = amgOk; },
    };
  }

  root.createMockRobot = createMockRobot;
  if (typeof module !== "undefined" && module.exports) module.exports = { createMockRobot: createMockRobot };
})(typeof window !== "undefined" ? window : globalThis);
