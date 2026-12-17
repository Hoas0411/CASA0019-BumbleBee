// BumbleBee - the sketch that runs on the finished device
// It listens to the foraging score on the CE MQTT broker and shows it.
// Copy arduino_secrets.example.h to arduino_secrets.h and fill in the WiFi first.
// Board: Arduino MKR WiFi 1010
//
// Libraries (Arduino IDE > Tools > Manage Libraries):
//   WiFiNINA, ArduinoMqttClient, Servo, Adafruit NeoPixel
//
// What it does
//   1. joins the WiFi (name and password are in arduino_secrets.h)
//   2. connects to mqtt.cetools.org on port 1883 (read only, no account needed)
//   3. subscribes to   student/CASA0019/bumblebee/qeop/pollinator/state
//   4. every packet carries  foraging.score (0-100)  and  foraging.factors.<temp|uv|wind|rain>.led
//      -> the servo moves the bee and the pointer to the score
//      -> the four LEDs show the four factors:  ok = green,  warn = amber,  block = red
//
// The box never calculates the score itself: it shows the number the website shows.
//
// Wiring:  servo orange -> pin 9,  LED strip Din -> pin 7,  both powered from the 5V rail.

#include <WiFiNINA.h>
#include <ArduinoMqttClient.h>
#include <Servo.h>
#include <Adafruit_NeoPixel.h>
#include "arduino_secrets.h"

// ---------------- settings ----------------
const char MQTT_HOST[]  = "mqtt.cetools.org";
const int  MQTT_PORT    = 1883;                                              // unencrypted, read only
const char TOPIC_STATE[] = "student/CASA0019/bumblebee/qeop/pollinator/state";

const int SERVO_PIN  = 9;
const int LED_PIN    = 7;
const int LED_COUNT  = 4;
const int BRIGHTNESS = 20;                  // 0-255

// LED order on the strip as fitted in the box: number 0 is at the top of the front panel
const int LED_TEMP = 0, LED_UV = 1, LED_WIND = 2, LED_RAIN = 3;

// score 0..100 -> servo angle (48-tooth pinion, 100 mm travel)
const float ANGLE_AT_0   = 10.4;
const float ANGLE_AT_100 = 169.6;
const int   PULSE_MIN_US = 500;
const int   PULSE_MAX_US = 2400;
const float DEG_PER_STEP = 1.0;             // servo speed: 1 degree every 20 ms
const unsigned long STEP_MS = 20;

const unsigned long DATA_TIMEOUT_MS = 600000UL;        // 10 min without a packet -> show "waiting"
const unsigned long SILENCE_RECONNECT_MS = 150000UL;   // 2.5 min without a message -> reset the WiFi module and connect again
const unsigned long SILENCE_RESTART_MS   = 420000UL;   // 7 min without a message   -> restart the whole board
const unsigned long WATCHDOG_MS          = 45000UL;    // loop() stuck for 45 s      -> restart the whole board
// -------------------------------------------

WiFiClient wifi;
MqttClient mqtt(wifi);
Servo servo;
Adafruit_NeoPixel strip(LED_COUNT, LED_PIN, NEO_GRB + NEO_KHZ800);

float currentAngle = 90.0;
float targetAngle  = 90.0;
int   lastScore    = -1;
unsigned long lastStepMs = 0, lastPacketMs = 0, lastReconnectMs = 0;
unsigned long lastHeardMs = 0;        // last message, or the last time we (re)connected
unsigned long lastMessageMs = 0;      // last message only
unsigned long lastStatusMs = 0;
uint8_t resetCause = 0;

// ---- watchdog ----
// The WiFi library waits for the WiFi module with no time limit. If the module stops answering (for example
// after a dip in the supply voltage when the servo starts), loop() stops inside the library for ever: the box
// freezes and only unplugging it helps. This counter is raised every millisecond by the system tick, which keeps
// running while loop() is stuck, and loop() sets it back to 0. If it reaches WATCHDOG_MS the board restarts
// itself, which also resets the WiFi module - the same as unplugging and plugging in again.
volatile uint32_t watchdogCount = 0;
extern "C" int sysTickHook(void) {
  if (++watchdogCount > WATCHDOG_MS) NVIC_SystemReset();
  return 0;                            // 0 = carry on with the normal system tick
}
inline void feedWatchdog() { watchdogCount = 0; }

const char* resetCauseText(uint8_t c) {
  if (c & PM_RCAUSE_BOD33) return "brown-out: the 3.3 V supply dropped";
  if (c & PM_RCAUSE_BOD12) return "brown-out: the core supply dropped";
  if (c & PM_RCAUSE_POR)   return "power on";
  if (c & PM_RCAUSE_EXT)   return "reset button or upload";
  if (c & PM_RCAUSE_WDT)   return "hardware watchdog";
  if (c & PM_RCAUSE_SYST)  return "software restart (after an upload, or the box restarted itself)";
  return "unknown";
}
bool haveData = false;

float scoreToAngle(float score) {
  score = constrain(score, 0.0f, 100.0f);
  return ANGLE_AT_0 + (ANGLE_AT_100 - ANGLE_AT_0) * score / 100.0f;
}

void writeAngle(float deg) {
  deg = constrain(deg, 0.0f, 180.0f);
  servo.writeMicroseconds(PULSE_MIN_US + (int)((PULSE_MAX_US - PULSE_MIN_US) * deg / 180.0f + 0.5f));
}

uint32_t ledColour(const char* state) {
  if (state == nullptr)             return strip.Color(0, 0, 0);
  if (strcmp(state, "ok") == 0)     return strip.Color(0, 255, 60);     // green
  if (strcmp(state, "warn") == 0)   return strip.Color(255, 140, 0);    // amber
  if (strcmp(state, "block") == 0)  return strip.Color(255, 0, 0);      // red
  return strip.Color(0, 0, 0);
}

void showNoData() {                         // all four dim blue: waiting for WiFi / broker / first packet
  for (int i = 0; i < LED_COUNT; i++) strip.setPixelColor(i, strip.Color(0, 0, 255));
  strip.show();
}

// ---- tiny JSON helpers: enough for the fixed packet the scoring service sends ----
// position just after  "key" :   searching from `from`; -1 when the key is not there
int afterKey(const String& s, const char* key, int from) {
  String k = String("\"") + key + "\"";
  int i = s.indexOf(k, from);
  if (i < 0) return -1;
  i += k.length();
  while (i < (int)s.length() && (s[i] == ' ' || s[i] == '\n' || s[i] == '\r' || s[i] == '\t')) i++;
  if (i >= (int)s.length() || s[i] != ':') return -1;
  i++;
  while (i < (int)s.length() && (s[i] == ' ' || s[i] == '\n' || s[i] == '\r' || s[i] == '\t')) i++;
  return i;
}

// the "led" text of one factor ("ok" / "warn" / "block"); "" when missing
String factorLed(const String& s, int factorsAt, const char* name) {
  int i = afterKey(s, name, factorsAt);
  if (i < 0) return "";
  i = afterKey(s, "led", i);
  if (i < 0 || s[i] != '"') return "";
  int j = s.indexOf('"', i + 1);
  if (j < 0) return "";
  return s.substring(i + 1, j);
}

// called by the MQTT library when a packet arrives
void onMqttMessage(int messageSize) {
  lastHeardMs = lastMessageMs = millis();
  if (messageSize > 12000) {                       // far bigger than any real packet: skip it
    while (mqtt.available()) mqtt.read();
    Serial.println("packet too large - ignored");
    return;
  }
  String body;
  body.reserve(messageSize + 1);
  unsigned long t0 = millis();
  while ((int)body.length() < messageSize && millis() - t0 < 3000) {
    int c = mqtt.read();               // -1 while the rest of the packet is still on its way
    if (c >= 0) body += (char)c;
  }
  if ((int)body.length() < messageSize) {
    Serial.println("packet arrived incomplete - ignored");
    return;
  }

  int fAt = afterKey(body, "foraging", 0);
  int sAt = fAt < 0 ? -1 : afterKey(body, "score", fAt);
  if (sAt < 0) {
    Serial.println("packet without foraging.score - ignored");
    return;
  }
  int score = constrain((int)(body.substring(sAt, sAt + 8).toFloat() + 0.5f), 0, 100);

  int facAt = afterKey(body, "factors", fAt);
  String temp = facAt < 0 ? "" : factorLed(body, facAt, "temp");
  String uv   = facAt < 0 ? "" : factorLed(body, facAt, "uv");
  String wind = facAt < 0 ? "" : factorLed(body, facAt, "wind");
  String rain = facAt < 0 ? "" : factorLed(body, facAt, "rain");

  targetAngle = scoreToAngle(score);
  strip.setPixelColor(LED_TEMP, ledColour(temp.c_str()));
  strip.setPixelColor(LED_UV,   ledColour(uv.c_str()));
  strip.setPixelColor(LED_WIND, ledColour(wind.c_str()));
  strip.setPixelColor(LED_RAIN, ledColour(rain.c_str()));
  strip.show();

  haveData = true;
  lastPacketMs = millis();
  if (score != lastScore) {
    Serial.print("score ");
    Serial.print(score);
    Serial.print("  temp=");  Serial.print(temp.length() ? temp : "?");
    Serial.print(" uv=");     Serial.print(uv.length() ? uv : "?");
    Serial.print(" wind=");   Serial.print(wind.length() ? wind : "?");
    Serial.print(" rain=");   Serial.println(rain.length() ? rain : "?");
    lastScore = score;
  }
}

bool connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return true;
  Serial.print("WiFi: connecting to ");
  Serial.println(SECRET_WIFI_SSID);
  feedWatchdog();
  WiFi.begin(SECRET_WIFI_SSID, SECRET_WIFI_PASS);
  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 15000) { feedWatchdog(); delay(250); }
  feedWatchdog();
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("WiFi: failed");
    return false;
  }
  Serial.print("WiFi: connected, IP ");
  Serial.print(WiFi.localIP());
  Serial.print(", signal ");
  Serial.print(WiFi.RSSI());
  Serial.println(" dBm");
  return true;
}

bool connectMqtt() {
  if (mqtt.connected()) return true;
  String id = "bumblebee-box-" + String(random(0xffff), HEX);
  mqtt.setId(id);
  Serial.print("MQTT: connecting to ");
  Serial.println(MQTT_HOST);
  feedWatchdog();
  bool ok = mqtt.connect(MQTT_HOST, MQTT_PORT);
  feedWatchdog();
  if (!ok) {
    Serial.print("MQTT: failed, error ");
    Serial.println(mqtt.connectError());
    return false;
  }
  mqtt.subscribe(TOPIC_STATE);
  lastHeardMs = millis();
  Serial.print("MQTT: subscribed to ");
  Serial.println(TOPIC_STATE);
  return true;
}

void setup() {
  resetCause = PM->RCAUSE.reg;
  Serial.begin(115200);
  unsigned long t0 = millis();
  while (!Serial && millis() - t0 < 3000) {}
  Serial.print("BumbleBee box starting. Reason for this start: ");
  Serial.println(resetCauseText(resetCause));

  strip.begin();
  strip.setBrightness(BRIGHTNESS);
  showNoData();

  servo.attach(SERVO_PIN, PULSE_MIN_US, PULSE_MAX_US);
  writeAngle(currentAngle);

  randomSeed(analogRead(A0) + millis());
  mqtt.onMessage(onMqttMessage);
  mqtt.setKeepAliveInterval(20 * 1000L);     // ping every 20 s; the library drops a link that is silent for 40 s
  mqtt.setConnectionTimeout(8 * 1000L);
  WiFi.setTimeout(10000);

  feedWatchdog();
  Serial.print("WiFi module firmware ");
  Serial.print(WiFi.firmwareVersion());
  Serial.print(" (latest for this library: ");
  Serial.print(WIFI_FIRMWARE_LATEST_VERSION);
  Serial.println(")");
  lastHeardMs = lastMessageMs = millis();

  connectWifi();
  connectMqtt();
}

void loop() {
  feedWatchdog();
  unsigned long now = millis();

  // once a minute: one line that says how the box is doing
  if (now - lastStatusMs >= 60000) {
    lastStatusMs = now;
    Serial.print("status: up ");
    Serial.print(now / 1000);
    Serial.print(" s, WiFi ");
    Serial.print(WiFi.status() == WL_CONNECTED ? "ok" : "DOWN");
    Serial.print(" ");
    Serial.print(WiFi.RSSI());
    Serial.print(" dBm, MQTT ");
    Serial.print(mqtt.connected() ? "ok" : "DOWN");
    Serial.print(", last message ");
    Serial.print((now - lastMessageMs) / 1000);
    Serial.print(" s ago, this start: ");
    Serial.println(resetCauseText(resetCause));
  }

  // keep the connections alive; try again every 5 s when something is down
  if (WiFi.status() != WL_CONNECTED || !mqtt.connected()) {
    if (now - lastReconnectMs > 5000) {
      lastReconnectMs = now;
      if (connectWifi()) connectMqtt();
    }
  } else {
    mqtt.poll();
    // The scoring service publishes every minute. A long silence means the connection is dead even though
    // it still looks open: reset the WiFi module and connect again.
    if (millis() - lastHeardMs > SILENCE_RECONNECT_MS) {
      Serial.println("no message for 2.5 minutes - resetting the WiFi module and reconnecting");
      mqtt.stop();
      WiFi.end();                              // switches the module off; the next WiFi call resets and restarts it
      lastHeardMs = millis();
    }
  }

  // last resort: nothing at all for 7 minutes -> start again from zero, like unplugging the box
  if (millis() - lastMessageMs > SILENCE_RESTART_MS) {
    Serial.println("no message for 7 minutes - restarting the board");
    delay(200);
    NVIC_SystemReset();
  }

  // no fresh data: say so on the LEDs, leave the bee where it is
  now = millis();                             // read the clock again: a packet may just have arrived in poll()
  if (haveData && now - lastPacketMs > DATA_TIMEOUT_MS) {
    haveData = false;
    lastScore = -1;
    Serial.println("no packet for a while - waiting");
    showNoData();
  }

  // move the servo smoothly towards the target
  if (now - lastStepMs >= STEP_MS) {
    lastStepMs = now;
    float diff = targetAngle - currentAngle;
    if (fabs(diff) > 0.05f) {
      currentAngle += constrain(diff, -DEG_PER_STEP, DEG_PER_STEP);
      writeAngle(currentAngle);
    }
  }
}
