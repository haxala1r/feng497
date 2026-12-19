#include <SPI.h>
#include <WiFiNINA.h>
#include <Arduino_LSM6DS3.h>
#include <Adafruit_AMG88xx.h>

#define BUFFER_SIZE 512
#define READ_TIMEOUT_MS 200
#define AP_SSID "RescueRobot"
#define AP_PASS "12345678"
#define DEFAULT_SPEED 180
// left/right drive forward in an arc: the inner side runs at this
// percentage of the outer side's speed (0 = pivot on the inner side).
#define TURN_INNER_PCT 50

// Failsafe: stop if no valid request arrives within this time.
#define WATCHDOG_MS 500

// Motor pins. One DRV8833 per side; on each driver AIN1/BIN1 and
// AIN2/BIN2 are tied together so both motors of a side get the same signal.
// The nSLEEP pins of both drivers are tied to NSLEEP_PIN.
#define LEFT_IN1 5
#define LEFT_IN2 6
#define RIGHT_IN1 9
#define RIGHT_IN2 10
#define NSLEEP_PIN 4

// Tilt beyond this (pitch or roll, degrees) sets rollover_warning.
#define ROLLOVER_DEG 45
// Low-pass factor for the accelerometer (0..1, lower = smoother).
#define ACCEL_ALPHA 0.2
// The AMG8833 produces 10 frames per second.
#define THERMAL_INTERVAL_MS 100

enum state {
  STOPPED,
  MOVING
};

enum direction {
  LEFT, RIGHT, FORWARD, BACKWARD
};

enum state currentState = STOPPED;
enum direction currentDirection;
int currentSpeed = DEFAULT_SPEED;

// millis() of the last valid request. Every known endpoint feeds it.
unsigned long lastFeed = 0;

// Filtered acceleration in g. Starts out level.
bool imuOk = false;
float ax = 0, ay = 0, az = 1;

// Latest AMG8833 frame in Celsius, row by row.
Adafruit_AMG88xx amg;
bool amgOk = false;
float pixels[AMG88xx_PIXEL_ARRAY_SIZE];
float maxTemp = 0;
unsigned long lastThermal = 0;

// web server
WiFiServer server(80);
int status = WL_IDLE_STATUS;

// Holds the HTTP request line ("GET /path?query HTTP/1.1").
// Anything longer is truncated.
char buffer[BUFFER_SIZE];

// Drives one side. speed: -255 (full backward) .. 255 (full forward).
// Only analogWrite is used on the IN pins: on SAMD, digitalWrite does not
// work on a pin that has been switched to PWM.
void setSide(int in1, int in2, int speed) {
  if (speed >= 0) {
    analogWrite(in1, speed);
    analogWrite(in2, 0);
  } else {
    analogWrite(in1, 0);
    analogWrite(in2, -speed);
  }
}

// Emergency stop: zero all inputs and put both drivers to sleep
// (outputs go high-impedance, motors coast).
void stop() {
  setSide(LEFT_IN1, LEFT_IN2, 0);
  setSide(RIGHT_IN1, RIGHT_IN2, 0);
  digitalWrite(NSLEEP_PIN, LOW);
  currentState = STOPPED;
}

void drive(enum direction dir, int speed) {
  int left = 0, right = 0;
  switch (dir) {
  case FORWARD:  left =  speed; right =  speed; break;
  case BACKWARD: left = -speed; right = -speed; break;
  case LEFT:     left = speed * TURN_INNER_PCT / 100; right = speed; break;
  case RIGHT:    left = speed; right = speed * TURN_INNER_PCT / 100; break;
  }
  digitalWrite(NSLEEP_PIN, HIGH);
  setSide(LEFT_IN1, LEFT_IN2, left);
  setSide(RIGHT_IN1, RIGHT_IN2, right);
  currentState = MOVING;
  currentDirection = dir;
  currentSpeed = speed;
}

// Low-pass filters the accelerometer to smooth out drive vibration.
void updateImu() {
  float x, y, z;
  if (!imuOk || !IMU.accelerationAvailable() || !IMU.readAcceleration(x, y, z))
    return;
  ax += ACCEL_ALPHA * (x - ax);
  ay += ACCEL_ALPHA * (y - ay);
  az += ACCEL_ALPHA * (z - az);
}

// Angles in degrees, assuming the board is mounted flat. Swap axes here
// if it is mounted differently.
float pitch() { return atan2(-ax, sqrt(ay * ay + az * az)) * RAD_TO_DEG; }
float roll() { return atan2(ay, az) * RAD_TO_DEG; }

void updateThermal() {
  if (!amgOk || millis() - lastThermal < THERMAL_INTERVAL_MS)
    return;
  lastThermal = millis();
  amg.readPixels(pixels);
  maxTemp = pixels[0];
  for (int i = 1; i < AMG88xx_PIXEL_ARRAY_SIZE; i++)
    maxTemp = max(maxTemp, pixels[i]);
}

void setup() {
  pinMode(LEFT_IN1, OUTPUT);
  pinMode(LEFT_IN2, OUTPUT);
  pinMode(RIGHT_IN1, OUTPUT);
  pinMode(RIGHT_IN2, OUTPUT);
  pinMode(NSLEEP_PIN, OUTPUT);
  stop();

  // Sensors are optional: the robot still drives if they fail, and
  // /status reports null for their values.
  imuOk = IMU.begin();
  amgOk = amg.begin();
  updateThermal();

  if (WiFi.status() == WL_NO_MODULE) {
    // no wifi module. do not continue
    while(true);
  }
  
  status = WiFi.beginAP(AP_SSID, AP_PASS);
  if (status != WL_AP_LISTENING) {
    // can't listen, do not continue
    while(true);
  }

  server.begin();
}

// Sends a complete response in a single write. Every client.print is a
// separate transfer to the WiFi module, so we avoid many small prints.
// An empty body means no Content-Type (used for 204).
void respond(WiFiClient& client, int code, const char* reason, const String& body) {
  String r = String("HTTP/1.1 ") + code + ' ' + reason + "\r\n"
             "Access-Control-Allow-Origin: *\r\n"
             "Connection: close\r\n";
  if (body.length() > 0)
    r += "Content-Type: application/json\r\n";
  r += "\r\n";
  r += body;
  client.print(r);
}

void sendError(WiFiClient& client, int code, const char* reason) {
  respond(client, code, reason, "{ \"ok\": false }");
}

// Indexed by enum direction.
const char* DIR_NAMES[] = { "left", "right", "forward", "backward" };

void sendState(WiFiClient& client) {
  String s = "{ \"ok\": true, \"state\": ";
  if (currentState == STOPPED) {
    s += "\"stopped\"";
  } else {
    s += String("\"moving\", \"dir\": \"") + DIR_NAMES[currentDirection] +
         "\", \"speed\": " + currentSpeed;
  }
  if (imuOk) {
    float p = pitch(), r = roll();
    bool warn = fabs(p) > ROLLOVER_DEG || fabs(r) > ROLLOVER_DEG;
    s += String(", \"pitch\": ") + String(p, 1) + ", \"roll\": " + String(r, 1) +
         ", \"rollover_warning\": " + (warn ? "true" : "false");
  } else {
    s += ", \"pitch\": null, \"roll\": null, \"rollover_warning\": null";
  }
  s += ", \"max_temp\": ";
  s += amgOk ? String(maxTemp, 1) : String("null");
  s += " }";
  respond(client, 200, "OK", s);
}

void sendThermal(WiFiClient& client) {
  if (!amgOk) {
    sendError(client, 503, "Service Unavailable");
    return;
  }
  String s = "{ \"unit\": \"C\", \"width\": 8, \"height\": 8, \"pixels\": [";
  s.reserve(512);
  for (int i = 0; i < AMG88xx_PIXEL_ARRAY_SIZE; i++) {
    if (i > 0)
      s += ", ";
    s += String(pixels[i], 2);
  }
  s += "] }";
  respond(client, 200, "OK", s);
}

// Reads the first line of the request into buffer (null-terminated,
// without the line ending). Returns false on timeout or empty line.
bool readRequestLine(WiFiClient& client) {
  size_t len = 0;
  unsigned long start = millis();
  while (client.connected() && millis() - start < READ_TIMEOUT_MS) {
    if (!client.available())
      continue;
    char c = client.read();
    if (c == '\n')
      break;
    if (c != '\r' && len < BUFFER_SIZE - 1)
      buffer[len++] = c;
  }
  buffer[len] = '\0';
  return len > 0;
}

// Copies the value of `key` from a query like "a=1&b=2" into out
// (truncated to outLen - 1 chars). Returns false if the key is absent.
bool getParam(const char* query, const char* key, char* out, size_t outLen) {
  size_t keyLen = strlen(key);
  const char* p = query;
  while (p != NULL && *p != '\0') {
    if (strncmp(p, key, keyLen) == 0 && p[keyLen] == '=') {
      p += keyLen + 1;
      size_t i = 0;
      while (*p != '\0' && *p != '&' && i < outLen - 1)
        out[i++] = *p++;
      out[i] = '\0';
      return true;
    }
    p = strchr(p, '&');
    if (p != NULL)
      p++;
  }
  return false;
}

// GET /move?dir=<forward|backward|left|right>&speed=<0-255>
void handleMove(WiFiClient& client, const char* query) {
  char value[16];
  int dir = 0;

  if (!getParam(query, "dir", value, sizeof(value))) {
    sendError(client, 400, "Bad Request");
    return;
  }
  while (dir < 4 && strcmp(value, DIR_NAMES[dir]) != 0)
    dir++;
  if (dir == 4) {
    sendError(client, 400, "Bad Request");
    return;
  }

  int speed = DEFAULT_SPEED;
  if (getParam(query, "speed", value, sizeof(value)))
    speed = constrain(atoi(value), 0, 255);

  drive((enum direction)dir, speed);
  sendState(client);
}

void handleClient(WiFiClient& client) {
  if (!readRequestLine(client))
    return;

  // Request line: METHOD SP TARGET SP VERSION
  char* target = strchr(buffer, ' ');
  if (target == NULL)
    return;
  target++;
  char* end = strchr(target, ' ');
  if (end != NULL)
    *end = '\0';

  // Split "/path?query" into path and query.
  const char* path = target;
  const char* query = "";
  char* q = strchr(target, '?');
  if (q != NULL) {
    *q = '\0';
    query = q + 1;
  }

  if (strcmp(path, "/ping") == 0) {
    lastFeed = millis();
    respond(client, 204, "No Content", "");
  } else if (strcmp(path, "/move") == 0) {
    lastFeed = millis();
    handleMove(client, query);
  } else if (strcmp(path, "/stop") == 0) {
    lastFeed = millis();
    stop();
    sendState(client);
  } else if (strcmp(path, "/status") == 0) {
    lastFeed = millis();
    sendState(client);
  } else if (strcmp(path, "/thermal") == 0) {
    lastFeed = millis();
    sendThermal(client);
  } else {
    sendError(client, 404, "Not Found");
  }
}


void loop() {
  // Unsigned subtraction keeps this correct across millis() overflow.
  if (currentState == MOVING && millis() - lastFeed > WATCHDOG_MS)
    stop();
  updateImu();
  updateThermal();
  WiFiClient client = server.available();
  if (client) {
    handleClient(client);
    client.stop();
  }
}
