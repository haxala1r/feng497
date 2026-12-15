#include <SPI.h>
#include <WiFiNINA.h>

#define BUFFER_SIZE 512
#define READ_TIMEOUT_MS 200
#define AP_SSID "RescueRobot"
#define AP_PASS "12345678"

enum state {
  STOPPED,
  MOVING
};

enum direction {
  LEFT, RIGHT, FORWARD, BACKWARD
};

enum state currentState = STOPPED;
enum direction currentDirection;
int currentSpeed = 180;

// web server
WiFiServer server(80);
int status = WL_IDLE_STATUS;

// Holds the HTTP request line ("GET /path?query HTTP/1.1").
// Anything longer is truncated.
char buffer[BUFFER_SIZE];

void setup() {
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

// Emergency stop.
void stop() {

}

// Writes the status line and common headers. The body (if any) follows.
void sendHeaders(WiFiClient& client, int code, const char* reason) {
  client.print("HTTP/1.1 ");
  client.print(code);
  client.print(' ');
  client.println(reason);
  client.println("Access-Control-Allow-Origin: *");
  client.println("Connection: close");
}

void sendError(WiFiClient& client, int code, const char* reason) {
  sendHeaders(client, code, reason);
  client.println("Content-type: application/json");
  client.println();
  client.println("{ \"ok\": false }");
}

void sendState(WiFiClient& client) {
  sendHeaders(client, 200, "OK");
  client.println("Content-type: application/json");
  client.println();
  client.print("{ \"ok\": true, ");
  if (currentState == STOPPED) {
    client.println("\"state\": \"stopped\" }");
  } else {
    client.print("\"state\": \"moving\", \"dir\": ");
    switch (currentDirection) {
    case LEFT: client.print("\"left\""); break;
    case RIGHT: client.print("\"right\""); break;
    case FORWARD: client.print("\"forward\""); break;
    case BACKWARD: client.print("\"backward\""); break;
    }
    client.print(", \"speed\": ");
    client.print(currentSpeed);
    client.println(" }");
  }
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
    sendHeaders(client, 204, "No Content");
    client.println();
  } else if (strcmp(path, "/stop") == 0) {
    stop();
    sendState(client);
  } else if (strcmp(path, "/status") == 0) {
    sendState(client);
  } else {
    sendError(client, 404, "Not Found");
  }
}


void loop() {
  WiFiClient client = server.available();
  if (client) {
    handleClient(client);
    client.stop();
  }
}
