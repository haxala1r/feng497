# How the interface connects to the Arduino code

In short: there is no cable or special library between the two programs. The Arduino is a small **web server**,
and the interface is a **web page** that sends requests to it. Their common language is HTTP addresses and JSON text.

```
 Browser (app.js)                        WiFi "RescueRobot"                Arduino (main.ino)
 ────────────────                        ──────────────────                ──────────────────
 fetch("http://192.168.4.1/move?dir=forward&speed=180")  ───────────►  handleClient() → handleMove() → drive()
 showState(response) ◄──────────  { "ok": true, "state": "moving", ... }  ◄──  sendState()
```

## 1. Where requests are sent (web/app.js)

`tick()` runs every 150 ms and requests a single address depending on the state:

```js
// web/app.js · tick()
if (ui.stopPending)   r = await api("/stop");                                    // key released / STOP (repeated until confirmed)
else if (ui.held)     r = await api(`/move?dir=${ui.held}&speed=${$("speed").value}`); // key held
else                  r = await api("/status");                                  // just watch
if (ui.tick++ % 4 === 0) th = await api("/thermal");                             // about every 0.6 s
```

`api()` makes the actual request. In real robot mode the address starts with `http://192.168.4.1`:

```js
// web/app.js · api()
const res = await fetch(base() + target, { signal: ctrl.signal });   // e.g. http://192.168.4.1/status
const body = res.status === 204 ? null : await res.json();          // turn the JSON text into an object
```

## 2. Where requests are handled (firmware/main/main.ino)

The Arduino reads the first line of the request (`GET /move?dir=forward&speed=180 HTTP/1.1`), splits off the path and matches it:

```cpp
// firmware/main/main.ino · handleClient()
if (strcmp(path, "/ping") == 0)         { lastFeed = millis(); respond(client, 204, ...); }
else if (strcmp(path, "/move") == 0)    { lastFeed = millis(); handleMove(client, query); }
else if (strcmp(path, "/stop") == 0)    { lastFeed = millis(); stop(); sendState(client); }
else if (strcmp(path, "/status") == 0)  { lastFeed = millis(); sendState(client); }
else if (strcmp(path, "/thermal") == 0) { lastFeed = millis(); sendThermal(client); }
```

`handleMove()` reads `dir` and `speed`, and `drive()` puts PWM on the motor pins.
Then `sendState()` sends the state back as JSON. Every response has the header `Access-Control-Allow-Origin: *`;
without it the browser would not hand the response to the page.

## 3. Which part of the interface uses which endpoint

| In the interface | Request | In the Arduino | Used from the response |
|---|---|---|---|
| Direction buttons / W A S D (while held) | `/move?dir=…&speed=…` | `handleMove()` → `drive()` | `state`, `dir`, `speed` |
| Key released, STOP, Space | `/stop` | `stop()` | `state` |
| Idle (no key held) | `/status` | `sendState()` | `pitch`, `roll`, `rollover_warning`, `max_temp` |
| Thermal image, hot spot ring | `/thermal` | `sendThermal()` | `pixels` (64 values) |
| Speed slider | `speed` inside `/move` | `constrain(atoi(value), 0, 255)` | — |
| Temperature chart, "possible survivor" alert | `/status` | `maxTemp` | `max_temp` |
| Tilt in the robot drawing, rollover alert | `/status` | `pitch()`, `roll()` | `pitch`, `roll`, `rollover_warning` |

## 4. Safety: watchdog

Every request updates `lastFeed` on the Arduino. In `loop()`:

```cpp
if (currentState == MOVING && millis() - lastFeed > WATCHDOG_MS) stop();   // 500 ms
```

The interface sends a request every 150 ms, so normally this never fires. If the WiFi drops, requests
stop arriving and the robot stops by itself within half a second. If a request gets no answer within 400 ms,
the interface shows "No connection" and locks the drive controls.

## 5. Trying it without the robot

`web/mock-robot.js` imitates the same addresses and JSON fields as the firmware. In demo mode
`api()` calls it instead of fetch; `node web/mock-server.js` runs the same thing as a real HTTP server
on `localhost:8080`, so the fetch path is tested without the robot too.
