#include <SPI.h>
#include <WiFiNINA.h>

#define BUFFER_SIZE 512
#define READ_TIMEOUT_MS 200
#define AP_SSID "RescueRobot"
#define AP_PASS "12345678"
#define DEFAULT_SPEED 180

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
  case LEFT:     left = -speed; right =  speed; break;
  case RIGHT:    left =  speed; right = -speed; break;
  }
  digitalWrite(NSLEEP_PIN, HIGH);
  setSide(LEFT_IN1, LEFT_IN2, left);
  setSide(RIGHT_IN1, RIGHT_IN2, right);
  currentState = MOVING;
  currentDirection = dir;
  currentSpeed = speed;
}

void setup() {
  pinMode(LEFT_IN1, OUTPUT);
  pinMode(LEFT_IN2, OUTPUT);
  pinMode(RIGHT_IN1, OUTPUT);
  pinMode(RIGHT_IN2, OUTPUT);
  pinMode(NSLEEP_PIN, OUTPUT);
  stop();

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
  s += " }";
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
  } else {
    sendError(client, 404, "Not Found");
  }
}


void loop() {
  // Unsigned subtraction keeps this correct across millis() overflow.
  if (currentState == MOVING && millis() - lastFeed > WATCHDOG_MS)
    stop();
  WiFiClient client = server.available();
  if (client) {
    handleClient(client);
    client.stop();
  }
}
