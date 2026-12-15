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

To account for signal loss in rubble, the firmware uses a watchdog failsafe. If no movement or heartbeat request is received for 500 ms, the Arduino automatically cuts power to both motor drivers and enters the `stopped` state.

## API Contract

Base URL: `http://192.168.4.1`

### 1. Drive Control
`GET /move?dir=<direction>&speed=<0-255>`

Controls the four wheels via the two motor drivers. Valid values for `dir` are `forward`, `backward`, `left`, and `right`. The `speed` parameter is optional and defaults to `180`.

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

### 3. Robot Status
`GET /status`

Returns lightweight telemetry for frequent polling, including the current drive state, IMU tilt readings (in degrees), and the highest temperature currently seen by the AMG8833 (in Celsius) for quick heat alerts.

Response (200 OK):
```json
{
  "state": "stopped",
  "pitch": 4.2,
  "roll": -1.8,
  "rollover_warning": false,
  "max_temp": 36.5
}
```

### 4. Thermal Array Data
`GET /thermal`

Returns the full 8x8 temperature grid from the AMG8833 as a flat array of 64 values in Celsius (row by row, top-left to bottom-right). We keep this separate from `/status` to avoid unnecessary bandwidth overhead.

Response (200 OK):
```json
{
  "unit": "C",
  "width": 8,
  "height": 8,
  "pixels": [22.5, 22.7, 23.0, ...]
}
```
