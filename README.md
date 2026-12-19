# Earthquake Search & Rescue Robot (Feasibility Study)

This repository contains the firmware architecture and web control interface for an Arduino Nano 33 IoT search and rescue rover. The robot uses two motor drivers for four-wheel drive, a built-in 6-axis IMU for tilt monitoring, and an AMG8833 8x8 thermal array for heat detection. Video streaming is handled on an independent channel, leaving the Arduino dedicated to control and sensor telemetry.

## Repository Structure

```text
firmware/   # Arduino Nano 33 IoT sketch (WiFiNINA AP server, motors, IMU, AMG8833)
web/        # Standalone HTML/CSS/JS operator interface and local mock server
README.md   # Project overview, workflow, and API contract
```

## Network & Failsafe Notes

The Arduino Nano 33 IoT runs in Wi-Fi Access Point (AP) mode and hosts a lightweight HTTP server at `http://192.168.4.1`. Because the web page is opened separately from the Arduino, every response from the Arduino must include the header `Access-Control-Allow-Origin: *` so browsers do not block the requests.

To account for signal loss in rubble, the firmware uses a watchdog failsafe. Every valid request (any endpoint below) feeds the watchdog. If no valid request is received for 500 ms, the Arduino automatically cuts power to both motor drivers and enters the `stopped` state. While the robot is in use, the web interface should send `/ping` (or any other request) at least every 250 ms.

## Motor Wiring

Two DRV8833 drivers, one per side. On each driver AIN1/BIN1 and AIN2/BIN2 are tied together, so both motors of a side receive the same signal. The nSLEEP pins of both drivers are tied together.

| Signal | Nano 33 IoT pin |
|---|---|
| Left IN1 (AIN1+BIN1) | D5 |
| Left IN2 (AIN2+BIN2) | D6 |
| Right IN1 (AIN1+BIN1) | D9 |
| Right IN2 (AIN2+BIN2) | D10 |
| nSLEEP (both drivers) | D4 |

If a side turns the wrong way, swap that side's motor leads (or IN1/IN2).

The AMG8833 connects to the I2C pins (A4 = SDA, A5 = SCL) alongside the built-in IMU; their addresses (0x69 and 0x6A) do not clash. Pitch and roll assume the board is mounted flat; adjust `pitch()`/`roll()` in the sketch otherwise.

## Building

```sh
arduino-cli lib install WiFiNINA Arduino_LSM6DS3 "Adafruit AMG88xx Library"
arduino-cli compile -b arduino:samd:nano_33_iot firmware/main
```

## API Contract

Base URL: `http://192.168.4.1`

`/move`, `/stop` and `/status` all return the same state object (see [Robot Status](#4-robot-status)); the examples below are shortened.

### 1. Drive Control
`GET /move?dir=<direction>&speed=<0-255>`

Controls the four wheels via the two motor drivers. Valid values for `dir` are `forward`, `backward`, `left`, and `right`. The `speed` parameter is optional and defaults to `180`; values outside 0-255 are clamped. `left` and `right` drive forward in an arc: the inner side runs at `TURN_INNER_PCT` (default 50%) of `speed`. A missing or invalid `dir` returns `400` with `{ "ok": false }`. Unknown paths return `404`.

Response (200 OK):
```json
{
  "ok": true,
  "state": "moving",
  "dir": "forward",
  "speed": 180
}
```

### 2. Emergency Stop
`GET /stop`

Immediately halts all four motors.

Response (200 OK):
```json
{
  "ok": true,
  "state": "stopped"
}
```

### 3. Heartbeat
`GET /ping`

Feeds the watchdog without changing anything. Returns `204 No Content` with no body, so it is as cheap as possible to call frequently.

### 4. Robot Status
`GET /status`

Returns lightweight telemetry for frequent polling, including the current drive state, IMU tilt readings (in degrees), and the highest temperature currently seen by the AMG8833 (in Celsius) for quick heat alerts.

Response (200 OK):
```json
{
  "ok": true,
  "state": "moving",
  "dir": "forward",
  "speed": 180,
  "pitch": 4.2,
  "roll": -1.8,
  "rollover_warning": false,
  "max_temp": 36.5
}
```

`dir` and `speed` are only present while `state` is `moving`. `rollover_warning` is `true` when pitch or roll exceeds 45°. If the IMU or AMG8833 failed to initialise, their fields are `null`; the robot still drives.

### 5. Thermal Array Data
`GET /thermal`

Returns the full 8x8 temperature grid from the AMG8833 as a flat array of 64 values in Celsius (row by row, top-left to bottom-right). We keep this separate from `/status` to avoid unnecessary bandwidth overhead. Returns `503` with `{ "ok": false }` if the sensor is not available.

Response (200 OK):
```json
{
  "unit": "C",
  "width": 8,
  "height": 8,
  "pixels": [22.5, 22.7, 23.0, ...]
}
```
