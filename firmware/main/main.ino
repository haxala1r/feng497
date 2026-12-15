#include <SPI.h>
#include <WiFiNINA.h>

#define BUFFER_SIZE 512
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

// We use this buffer to handle client communication.
// No request should exceed the size of this buffer.
char buffer[BUFFER_SIZE];

void setup() {
  if (WiFi.status() == WL_NO_MODULE) {
    // no wifi module. do not continue
    while(true);
  }
  
  status = WiFi.beginAP("RescueRobot", "12345678");
  if (status != WL_AP_LISTENING) {
    // can't listen, do not continue
    while(true);
  }

  server.begin();
}

// Emergency stop.
void stop() {

}

void sendState(WiFiClient& client) {
  client.println("HTTP/1.1 200 OK");
  client.println("Content-type: application/json");
  client.println("Connection: close");
  client.println("Access-Control-Allow-Origin: *");
  client.println();
  client.println("{ \"ok\": true,");
  if (currentState == STOPPED) {
    client.println("\"state\": \"stopped\" }");
  } else {
    client.println("\"state\": \"moving\",");
    client.println("\"dir\": ");
    switch (currentDirection) {
    case LEFT: client.print("\"left\","); break;
    case RIGHT: client.print("\"right\","); break;
    case FORWARD: client.print("\"forward\","); break;
    case BACKWARD: client.print("\"backward\","); break;
    default: // this should not happen
      break;
    }
    client.println("\"speed\": ");
    client.println(currentSpeed);
    client.println("}");
  }
}

void handleClient(WiFiClient& client) {
  if (client.read((uint8_t*)buffer, BUFFER_SIZE) == -1)
    return;

  String s(buffer);

  int firstSpace = s.indexOf(' ');
  int secondSpace = s.indexOf(' ', firstSpace);

  if (firstSpace == -1 || secondSpace == -1)
    return;

  String path = s.substring(firstSpace + 1, secondSpace);
  if (path == "/stop") {
    stop();
    sendState(client);
  } else if (path == "/state") {
    sendState(client);
  }
}


void loop() {
  WiFiClient client = server.available();
  if (client && client.connected()) {
    handleClient(client);
    client.stop();
  }
}
