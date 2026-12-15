// BumbleBee - hardware test 1: the 4-LED strip only (no WiFi, no MQTT, no servo)
// Board: Arduino MKR WiFi 1010
//
// Library (Arduino IDE > Library Manager):  "Adafruit NeoPixel" by Adafruit
//
// Wiring:
//   strip Din (green) -> pin 7      strip +5V (red) -> 5V rail      strip GND (white) -> GND rail
//   Do not use pin 6 for the strip: it also drives the on-board LED and the strip stays dark.
//
// What it does, over and over:
//   1. lights the four LEDs one at a time in red, green, blue, white
//      (so you can see which LED is number 0, 1, 2, 3)
//   2. shows the three colours the device uses: all green (ok), all amber (warn), all red (block)
// Open the Serial Monitor at 115200 to read what it is doing.

#include <Adafruit_NeoPixel.h>

const int LED_PIN    = 7;
const int LED_COUNT  = 4;
const int BRIGHTNESS = 20;          // 0-255

Adafruit_NeoPixel strip(LED_COUNT, LED_PIN, NEO_GRB + NEO_KHZ800);

void showAll(uint32_t colour, const char* name) {
  for (int i = 0; i < LED_COUNT; i++) strip.setPixelColor(i, colour);
  strip.show();
  Serial.print("all four: ");
  Serial.println(name);
  delay(1500);
}

void setup() {
  Serial.begin(115200);
  unsigned long t0 = millis();
  while (!Serial && millis() - t0 < 3000) {}          // wait up to 3 s for the Serial Monitor

  strip.begin();
  strip.setBrightness(BRIGHTNESS);
  strip.clear();
  strip.show();
  Serial.println("BumbleBee LED test");
}

void loop() {
  const uint32_t colours[4] = {
    strip.Color(255, 0, 0), strip.Color(0, 255, 0), strip.Color(0, 0, 255), strip.Color(255, 255, 255)
  };
  const char* names[4] = { "red", "green", "blue", "white" };

  for (int i = 0; i < LED_COUNT; i++) {
    for (int c = 0; c < 4; c++) {
      strip.clear();
      strip.setPixelColor(i, colours[c]);
      strip.show();
      Serial.print("LED ");
      Serial.print(i);
      Serial.print(" ");
      Serial.println(names[c]);
      delay(350);
    }
  }

  showAll(strip.Color(0, 255, 60),  "green (ok)");
  showAll(strip.Color(255, 140, 0), "amber (warn)");
  showAll(strip.Color(255, 0, 0),   "red (block)");

  strip.clear();
  strip.show();
  delay(1000);
}
