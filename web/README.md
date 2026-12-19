# Operator interface

A single-page HTML/CSS/JS interface for the operator who drives the robot under rubble.
It needs no libraries and no internet connection (there is no internet while connected to the robot's WiFi).

| File | Purpose |
|---|---|
| `index.html`, `style.css`, `app.js` | The interface itself |
| `mock-robot.js` | Imitates the robot (same API as the firmware). Used by the interface's "Demo" mode. |
| `mock-server.js` | Runs the same mock robot as a real HTTP server. |

## Running on a Mac

**Easiest (nothing to install):** double-click `index.html` in the `web` folder. It opens in the browser and runs against the mock robot in "Demo" mode.

**Testing with real HTTP requests (needs Node.js):**
1. Download and install the LTS version from https://nodejs.org (once).
2. Open Terminal and go to the project folder: `cd ~/Downloads/feng497` (wherever the folder is).
3. Type `node web/mock-server.js`. When you see "Mock robot ready", open `http://localhost:8080` in the browser.
4. Choose "Local server" from the connection menu at the top right. Press `Ctrl + C` in Terminal to stop it.

**With the real robot:** connect the Mac to the `RescueRobot` WiFi network (password is in the firmware), open the page and choose "Real robot".
The page must not be opened from an `https` site, otherwise the browser blocks requests to `http://192.168.4.1`.
If the browser asks for permission to access devices on the local network, allow it.

## How it talks to the robot

1. The Arduino opens its own WiFi network (like a phone hotspot). The computer joins it, and the robot's address is `192.168.4.1`.
2. The interface sends requests as if opening a normal web address: `http://192.168.4.1/move?dir=forward&speed=180`.
3. The Arduino reads the request, drives the motors and replies with a short JSON text: `{ "ok": true, "state": "moving", ... }`.
4. The interface repeats this every 150 ms: `/move` while a key is held, `/stop` when it is released, `/status` otherwise. About every 0.6 seconds it also fetches the 8x8 temperature grid with `/thermal`.
5. Safety: if the Arduino gets no request for half a second (the connection is lost), it stops the motors itself. The interface also shows a red alert when the connection drops.

The addresses and responses match the "API Contract" section of the main `README.md` exactly.

## Shortcuts and alerts

- W A S D or the arrow keys drive (hold), Space is the emergency stop, 1/2/3 set the speed, K saves a detection.
- Alerts: lost connection, tilt above 45°, 28-42 °C (possible survivor) and above 50 °C. The thresholds are at the top of `app.js`.
- The main view is the live camera. The thermal image can be a small window in the corner, an overlay on the camera, or off. If no camera address is set, the thermal image fills the main view. In demo mode a simulated rubble view is drawn that changes as the robot moves.
- Settings: appearance, robot address, camera stream address (the camera runs separately from the Arduino, MJPEG), mirroring the thermal image.
