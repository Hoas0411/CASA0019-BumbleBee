// BumbleBee - hardware test 2: the servo only (no WiFi, no MQTT, no LEDs)
// Board: Arduino MKR WiFi 1010
//
// Library (Arduino IDE > Library Manager):  "Servo" by Michael Margolis, Arduino
//
// Wiring:
//   servo orange -> pin 9      servo red -> 5V rail      servo brown -> GND rail
//
// What it does, over and over:
//   moves the servo slowly to score 0, 50, 100, 50 and waits one second at each.
//   The bee and the pointer should stop at 0, the middle and 100 on the scale.
// Open the Serial Monitor at 115200 to read what it is doing.

#include <Servo.h>

const int SERVO_PIN = 9;

// score 0..100  ->  servo angle 10.4..169.6 degrees (48-tooth pinion, 100 mm travel)
const float ANGLE_AT_0   = 10.4;
const float ANGLE_AT_100 = 169.6;
const int   PULSE_MIN_US = 500;     // tune these two if the servo does not reach both ends
const int   PULSE_MAX_US = 2400;

Servo servo;
float currentAngle = 90.0;

void writeAngle(float deg) {
  deg = constrain(deg, 0.0f, 180.0f);
  int us = PULSE_MIN_US + (int)((PULSE_MAX_US - PULSE_MIN_US) * deg / 180.0f + 0.5f);
  servo.writeMicroseconds(us);
}

// move slowly: 1 degree every 20 ms
void moveToAngle(float target) {
  while (fabs(target - currentAngle) > 1.0f) {
    currentAngle += (target > currentAngle) ? 1.0f : -1.0f;
    writeAngle(currentAngle);
    delay(20);
  }
  currentAngle = target;
  writeAngle(currentAngle);
}

void moveToScore(float score) {
  score = constrain(score, 0.0f, 100.0f);
  float angle = ANGLE_AT_0 + (ANGLE_AT_100 - ANGLE_AT_0) * score / 100.0f;
  Serial.print("servo -> score ");
  Serial.print(score, 0);
  Serial.print("  (");
  Serial.print(angle, 1);
  Serial.println(" deg)");
  moveToAngle(angle);
}

void setup() {
  Serial.begin(115200);
  unsigned long t0 = millis();
  while (!Serial && millis() - t0 < 3000) {}          // wait up to 3 s for the Serial Monitor

  servo.attach(SERVO_PIN, PULSE_MIN_US, PULSE_MAX_US);
  writeAngle(currentAngle);                           // start in the middle (90 degrees)
  delay(800);
  Serial.println("BumbleBee servo test");
}

void loop() {
  moveToScore(0);    delay(1000);
  moveToScore(50);   delay(1000);
  moveToScore(100);  delay(1000);
  moveToScore(50);   delay(1000);
}
