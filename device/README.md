# Device (Arduino MKR WiFi 1010)

The physical BumbleBee box. A servo moves the bee and the pointer along the 0-100 scale, and four
LEDs show the four factors. The box does not calculate anything: it shows the score that is
published on MQTT, so it always matches the website.

## Wiring

| Part | Wire | Goes to |
|---|---|---|
| Servo | orange (signal) | pin 9 |
| Servo | red / brown | 5V rail / GND rail |
| LED strip (4 x WS2812B) | green (Din) | pin 7 |
| LED strip | red / white | 5V rail / GND rail |
| Board | 5V pin / GND pin | 5V rail / GND rail |

A 220 uF capacitor sits across the two rails. Do not use pin 6 for the strip: on this board it also
drives the on-board LED and the strip stays dark.

LED order on the strip, top to bottom on the front panel: 0 = temperature, 1 = UV, 2 = wind, 3 = rain.
Colours: green = ok, amber = warn, red = block, blue = waiting for data.

## Libraries

Install with the Arduino IDE Library Manager: `WiFiNINA`, `ArduinoMqttClient`, `Servo`,
`Adafruit NeoPixel`. The board package is "Arduino SAMD Boards".

If the IDE reports `WiFiNINA.h: No such file or directory` although the library is installed, check
File > Preferences > Sketchbook location: a path with non-ASCII characters broke the build for us;
moving the sketchbook to a plain ASCII path fixed it.

## Sketches

Run them in this order.

| Folder | Needs WiFi | What it checks |
|---|---|---|
| `hardware_tests/led_test` | no | each LED in red, green, blue, white, then the three device colours |
| `hardware_tests/servo_test` | no | the servo goes to score 0, 50, 100, 50 |
| `hardware_tests/mqtt_test` | yes | WiFi + MQTT + servo + LEDs together |
| `formal_device` | yes | the sketch that runs on the finished device |

For the two sketches that use WiFi, copy `arduino_secrets.example.h` to `arduino_secrets.h` in the
same folder and fill in the WiFi name and password. `arduino_secrets.h` is in `.gitignore`.

## MQTT

- Broker: `mqtt.cetools.org`, port 1883 (read only, no account) for the box.
- Topic: `student/CASA0019/bumblebee/qeop/pollinator/state`
- The box reads `foraging.score` (0-100) and `foraging.factors.<temp|uv|wind|rain>.led`
  (`ok`, `warn` or `block`).

To test by hand, publish `hardware_tests/mqtt_test/mqtt-test-message.json` to the topic (for example
with MQTT Explorer on port 1884, which needs the class account) and change the score. Tick "retain"
so the box gets the last message as soon as it starts.

Serial Monitor at 115200 shows the WiFi and MQTT connection and one line per new score.
