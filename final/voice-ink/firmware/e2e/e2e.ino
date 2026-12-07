// End-to-end check for a Voice Ink board: the ESP32-S3 DevKitC-1 or the Feather ESP32-S2.
// Pins match firmware/board/board.ino.
//
// At boot the panel shows a checklist: button, microphone, Wi-Fi, server, and token.
// When every line passes, hold the button and speak. On release the clip goes to
// POST /drafts and the panel draws the frame the server rendered from the transcript.
// Press once to send the note to your peers, or twice to cancel it.
//
// Wiring, with the mic and panel on 3.3 V and SEL -> GND for the left channel:
//               ESP32-S3    Feather ESP32-S2
//   Button      GPIO 1      A4      Diagonal leg -> GND. Internal pull-up, no resistor.
//   Mic BCLK    GPIO 4      13
//   Mic LRCL    GPIO 5      12
//   Mic DOUT    GPIO 6      11
//   E-ink DIN   GPIO 11     MO
//   E-ink CLK   GPIO 12     SCK
//   E-ink CS    GPIO 10     10
//   E-ink DC    GPIO 9      9
//   E-ink RST   GPIO 14     6
//   E-ink BUSY  GPIO 13     5
//
// The RGB LED shows state: red while recording, blue while waiting on the server,
// green for a moment after a successful draft or send, three red blinks on a failure.

#include <ESP_I2S.h>
#include <GxEPD2_BW.h>
#include <Fonts/FreeSans9pt7b.h>
#include <HTTPClient.h>
#include <SPI.h>
#include <WiFi.h>
#include "secrets.h"

#if !defined(BOARD_HAS_PSRAM)
#error "Enable PSRAM in the board options. The 15-second clip buffer needs it."
#endif

#if defined(ARDUINO_ADAFRUIT_FEATHER_ESP32S2)
constexpr char BUTTON_LABEL[] = "A4";
constexpr char MIC_LABEL[] = "11/12/13";
constexpr int BUTTON_PIN = A4;
constexpr int MIC_BCLK = 13;  // Also drives the red user LED, which glows faintly while the mic runs.
constexpr int MIC_LRCL = 12;
constexpr int MIC_DOUT = 11;
constexpr int EPD_SCK = SCK;
constexpr int EPD_MOSI = MOSI;
constexpr int EPD_CS = 10;
constexpr int EPD_DC = 9;
constexpr int EPD_RST = 6;
constexpr int EPD_BUSY = 5;
#elif defined(CONFIG_IDF_TARGET_ESP32S3)
constexpr char BUTTON_LABEL[] = "GPIO 1";
constexpr char MIC_LABEL[] = "4/5/6";
constexpr int BUTTON_PIN = 1;
constexpr int MIC_BCLK = 4;
constexpr int MIC_LRCL = 5;
constexpr int MIC_DOUT = 6;
constexpr int EPD_SCK = 12;
constexpr int EPD_MOSI = 11;
constexpr int EPD_CS = 10;
constexpr int EPD_DC = 9;
constexpr int EPD_RST = 14;
constexpr int EPD_BUSY = 13;
#else
#error "Build for esp32:esp32:esp32s3 or esp32:esp32:adafruit_feather_esp32s2."
#endif

constexpr uint32_t SAMPLE_RATE = 16000;
constexpr size_t MAX_SAMPLES = 15 * SAMPLE_RATE;
constexpr size_t MIN_SAMPLES = 3 * SAMPLE_RATE / 10;
constexpr uint32_t RELEASE_MS = 50;
constexpr uint32_t BOUNCE_MS = 30;
constexpr uint32_t DOUBLE_PRESS_MS = 500;
constexpr int PANEL_WIDTH = 296;
constexpr int PANEL_HEIGHT = 128;
constexpr size_t FRAME_BYTES = (PANEL_WIDTH + 7) / 8 * PANEL_HEIGHT;

GxEPD2_BW<GxEPD2_290_T94_V2, GxEPD2_290_T94_V2::HEIGHT> display(GxEPD2_290_T94_V2(EPD_CS, EPD_DC, EPD_RST, EPD_BUSY));
I2SClass mic;
int32_t samples[256];
int16_t *clip;
uint8_t frame[FRAME_BYTES];
String draftId;

struct Level {
  bool live = false;  // The raw 24-bit data changed at least once.
  int peak = 0;
  float rms = 0;
};

struct Reply {
  int status = -1;
  bool frame = false;
  String draftId;
  String error;
  String messageId;
};

// Presses during a 2-second full refresh still count, so a quick double press cancels.
volatile uint32_t presses = 0;
volatile uint32_t highSince = 0;

void IRAM_ATTR onButtonChange() {
  uint32_t now = millis();
  if (digitalRead(BUTTON_PIN) == HIGH) highSince = now;
  else if (now - highSince >= BOUNCE_MS) ++presses;
}

bool pressed() { return digitalRead(BUTTON_PIN) == LOW; }

void led(uint8_t r, uint8_t g, uint8_t b) { rgbLedWrite(RGB_BUILTIN, r, g, b); }

void blinkError() {
  for (int i = 0; i < 3; ++i) {
    led(40, 0, 0);
    delay(150);
    led(0, 0, 0);
    delay(150);
  }
}

// ---------------------------------------------------------------- panel

constexpr int MAX_LINES = 7;
String lines[MAX_LINES];

void drawLines(bool partial) {
  if (partial) display.setPartialWindow(0, 0, display.width(), display.height());
  else display.setFullWindow();
  display.firstPage();
  do {
    display.fillScreen(GxEPD_WHITE);
    display.setTextColor(GxEPD_BLACK);
    display.setFont(&FreeSans9pt7b);
    for (int i = 0; i < MAX_LINES; ++i) {
      display.setCursor(4, 15 + i * 18);
      display.print(lines[i]);
    }
  } while (display.nextPage());
  display.powerOff();
}

void status(int row, const String &text, bool partial = true) {
  lines[row] = text;
  Serial.println(text);
  drawLines(partial);
}

void clearLines() {
  for (auto &line : lines) line = "";
}

void drawFrame(const uint8_t *bits) {
  display.setFullWindow();
  display.firstPage();
  do {
    display.fillScreen(GxEPD_WHITE);
    display.drawBitmap(0, 0, bits, PANEL_WIDTH, PANEL_HEIGHT, GxEPD_BLACK);
  } while (display.nextPage());
  display.powerOff();
}

void showReady(const String &first = "") {
  clearLines();
  lines[0] = first;
  lines[2] = "Hold the button and speak.";
  lines[3] = "Release to transcribe.";
  drawLines(false);
  Serial.println("Ready. Hold the button and speak.");
}

// ---------------------------------------------------------------- microphone

size_t readSamples() {
  return mic.readBytes(reinterpret_cast<char *>(samples), sizeof(samples)) / sizeof(samples[0]);
}

// An unconnected DOUT or a mic on the wrong channel reads as a constant value.
// A working ICS-43434 shows self-noise in its low bits even in a silent room.
Level listen(uint32_t ms) {
  Level level;
  int32_t first = 0;
  bool haveFirst = false;
  double sumSquares = 0;
  size_t count = 0;
  uint32_t start = millis();
  while (millis() - start < ms) {
    size_t got = readSamples();
    if (!got) break;
    for (size_t i = 0; i < got; ++i) {
      int32_t raw = samples[i] >> 8;
      if (!haveFirst) {
        first = raw;
        haveFirst = true;
      } else if (raw != first) {
        level.live = true;
      }
      int16_t s = static_cast<int16_t>(samples[i] >> 16);
      level.peak = max(level.peak, abs(static_cast<int>(s)));
      sumSquares += static_cast<double>(s) * s;
      ++count;
    }
  }
  if (count) level.rms = sqrt(sumSquares / count);
  return level;
}

size_t record() {
  size_t count = 0;
  uint32_t releasedAt = 0;
  while (count < MAX_SAMPLES) {
    size_t got = readSamples();
    if (!got) {
      Serial.println("Microphone read failed.");
      return 0;
    }
    for (size_t i = 0; i < got && count < MAX_SAMPLES; ++i) {
      clip[count++] = static_cast<int16_t>(samples[i] >> 16);
    }
    if (pressed()) releasedAt = 0;
    else if (!releasedAt) releasedAt = millis();
    else if (millis() - releasedAt >= RELEASE_MS) break;
  }
  return count;
}

void waitForRelease() {
  uint32_t releasedAt = 0;
  while (true) {
    if (pressed()) releasedAt = 0;
    else if (!releasedAt) releasedAt = millis();
    else if (millis() - releasedAt >= RELEASE_MS) return;
    readSamples();
  }
}

// ---------------------------------------------------------------- network

void reportWiFiEvent(WiFiEvent_t event, WiFiEventInfo_t info) {
  if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    auto reason = static_cast<wifi_err_reason_t>(info.wifi_sta_disconnected.reason);
    Serial.printf("Wi-Fi disconnected: %s (%u)\n", WiFi.STA.disconnectReasonName(reason), unsigned(reason));
  }
}

bool waitForWiFi(uint32_t ms) {
  uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < ms) delay(100);
  return WiFi.status() == WL_CONNECTED;
}

String url(const String &path) { return String(SERVER_URL) + "/api/devices/" + DEVICE_ID + path; }

// Fills `frame` when the body is a whole panel frame.
Reply call(const char *method, const String &path, const uint8_t *body = nullptr, size_t size = 0) {
  Reply reply;
  if (!waitForWiFi(10000)) {
    reply.error = "Wi-Fi down";
    return reply;
  }
  HTTPClient http;
  if (!http.begin(url(path))) {
    reply.error = "bad SERVER_URL";
    return reply;
  }
  const char *headers[] = {"Content-Type", "X-Draft-Id", "X-Error", "X-Message-Id"};
  http.collectHeaders(headers, 4);
  http.setTimeout(45000);
  http.addHeader("Authorization", String("Bearer ") + DEVICE_TOKEN);
  if (body) http.addHeader("Content-Type", "application/octet-stream");
  uint32_t start = millis();
  reply.status = http.sendRequest(method, const_cast<uint8_t *>(body), size);
  if (reply.status <= 0) {
    reply.error = http.errorToString(reply.status);
    Serial.printf("%s %s failed: %s\n", method, path.c_str(), reply.error.c_str());
    http.end();
    return reply;
  }
  reply.draftId = http.header("X-Draft-Id");
  reply.messageId = http.header("X-Message-Id");
  reply.error = http.header("X-Error");
  if (http.header("Content-Type") == "application/octet-stream" && http.getSize() == FRAME_BYTES) {
    reply.frame = http.getStreamPtr()->readBytes(frame, FRAME_BYTES) == FRAME_BYTES;
  } else if (reply.status >= 400) {
    // JSON errors such as {"error":"bad_token"}.
    String text = http.getString();
    if (reply.error.isEmpty()) reply.error = text.substring(0, 40);
  }
  Serial.printf("%s %s -> HTTP %d in %lu ms%s%s\n", method, path.c_str(), reply.status, millis() - start,
                reply.error.isEmpty() ? "" : " ", reply.error.c_str());
  http.end();
  return reply;
}

// ---------------------------------------------------------------- boot checklist

void haltUntilPress() {
  lines[MAX_LINES - 1] = "Fix it, then press the button.";
  drawLines(true);
  blinkError();
  presses = 0;
  while (!presses) delay(20);
  ESP.restart();
  while (true) {}
}

void checklist() {
  clearLines();
  lines[0] = String("Voice Ink E2E  board ") + DEVICE_ID;
  drawLines(false);

  // Button. Two legs on the same side of a 4-leg switch are always connected.
  uint32_t lowSince = millis();
  bool stuck = true;
  while (millis() - lowSince < 1000) {
    if (!pressed()) {
      stuck = false;
      break;
    }
    delay(10);
  }
  if (stuck) {
    status(1, "Button: STUCK LOW. Use diagonal legs.");
    status(MAX_LINES - 1, "Rewire the button and press RST.");
    while (true) delay(1000);
  }
  status(1, String("Button: ok (") + BUTTON_LABEL + " reads released)");

  // Microphone. Skip the first 200 ms while the ICS-43434 starts up.
  listen(200);
  Level level = listen(500);
  if (level.live) {
    status(2, String("Mic: ok  peak ") + level.peak + "  rms " + int(level.rms));
  } else {
    status(2, String("Mic: NO SIGNAL. Check ") + MIC_LABEL + ", SEL.");
  }

  // Wi-Fi.
  status(3, String("Wi-Fi: joining ") + WIFI_SSID);
  if (!waitForWiFi(20000)) {
    status(3, "Wi-Fi: FAILED. 2.4 GHz SSID/password?");
    haltUntilPress();
  }
  status(3, String("Wi-Fi: ") + WiFi.localIP().toString() + "  " + WiFi.RSSI() + " dBm");

  // Server reachable, without a token.
  {
    HTTPClient http;
    http.setTimeout(5000);
    int code = http.begin(String(SERVER_URL) + "/healthz") ? http.GET() : -1;
    String body = code == 200 ? http.getString() : "";
    http.end();
    if (code != 200 || body.indexOf("true") < 0) {
      status(4, String("Server: FAILED ") + (code > 0 ? String("HTTP ") + code : http.errorToString(code)));
      haltUntilPress();
    }
  }
  status(4, "Server: /healthz ok");

  // Token, and a full frame download.
  Reply reply = call("GET", "/screen");
  if (reply.status != 200 || !reply.frame) {
    status(5, String("Token: FAILED HTTP ") + reply.status + " " + reply.error);
    haltUntilPress();
  }
  status(5, String("Token: ok. /screen gave ") + FRAME_BYTES + " B");
  if (!level.live) {
    status(MAX_LINES - 1, "Mic looks dead. Recording may fail.");
  } else {
    status(MAX_LINES - 1, "All checks passed.");
  }
  delay(2000);
}

// ---------------------------------------------------------------- flow

void recordDraft() {
  led(40, 0, 0);
  uint32_t start = millis();
  size_t count = record();
  led(0, 0, 0);
  waitForRelease();
  if (count < MIN_SAMPLES) {
    Serial.printf("Held %lu ms. Hold at least 0.3 s while you speak.\n", millis() - start);
    return;
  }
  int peak = 0;
  double sumSquares = 0;
  for (size_t i = 0; i < count; ++i) {
    peak = max(peak, abs(static_cast<int>(clip[i])));
    sumSquares += static_cast<double>(clip[i]) * clip[i];
  }
  float seconds = count / float(SAMPLE_RATE);
  int rms = int(sqrt(sumSquares / count));
  clearLines();
  lines[0] = String("Recorded ") + String(seconds, 1) + " s";
  lines[1] = String("peak ") + peak + "  rms " + rms;
  lines[3] = "Transcribing...";
  Serial.printf("Recorded %.1f s, peak %d, RMS %d.\n", seconds, peak, rms);
  drawLines(true);

  led(0, 0, 40);
  Reply reply = call("POST", "/drafts", reinterpret_cast<uint8_t *>(clip), count * sizeof(*clip));
  led(0, 0, 0);
  if (!reply.frame) {
    blinkError();
    showReady(String("Upload failed: ") + (reply.status > 0 ? String("HTTP ") + reply.status + " " : "") + reply.error);
    return;
  }
  if (reply.status == 201 && !reply.draftId.isEmpty()) {
    draftId = reply.draftId;
    led(0, 40, 0);
    Serial.printf("PASS: draft %s is on the panel. Press once to send, twice to cancel.\n", draftId.c_str());
    presses = 0;
    drawFrame(frame);
    led(0, 0, 0);
  } else {
    // 422 too_short/no_speech or 502 stt_failed: the server sent a notice frame.
    Serial.printf("Server notice: %s. Hold the button to try again.\n", reply.error.c_str());
    blinkError();
    drawFrame(frame);
  }
}

void sendDraft() {
  led(0, 0, 40);
  Reply reply = call("POST", "/drafts/" + draftId + "/send");
  led(0, 0, 0);
  if (!reply.frame) {
    Serial.println("Send failed. The draft is still on the panel. Press once to retry.");
    blinkError();
    return;
  }
  draftId = "";
  if (reply.status == 201) {
    Serial.printf("PASS: sent as message %s. The panel shows what your first peer sees.\n", reply.messageId.c_str());
    led(0, 40, 0);
  } else {
    blinkError();
  }
  drawFrame(frame);
  led(0, 0, 0);
  Serial.println("Hold the button to record another note.");
}

void cancelDraft() {
  call("DELETE", "/drafts/" + draftId);
  draftId = "";
  showReady("Draft cancelled.");
}

// Decides once the button has been released and quiet for DOUBLE_PRESS_MS.
void confirmOrCancel() {
  uint32_t seen = presses;
  uint32_t quietSince = millis();
  while (millis() - quietSince < DOUBLE_PRESS_MS) {
    if (pressed() || presses != seen) {
      seen = presses;
      quietSince = millis();
    }
    readSamples();
  }
  presses = 0;
  Serial.printf("%u press%s\n", unsigned(seen), seen == 1 ? "" : "es");
  if (seen >= 2) cancelDraft();
  else sendDraft();
}

void setup() {
  Serial.begin(115200);
  uint32_t start = millis();
  while (!Serial && millis() - start < 3000) delay(10);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  attachInterrupt(BUTTON_PIN, onButtonChange, CHANGE);
  led(0, 0, 0);

  SPI.begin(EPD_SCK, -1, EPD_MOSI, EPD_CS);
  display.init(115200, true, 2, false);
  display.setRotation(1);

  clip = static_cast<int16_t *>(ps_malloc(MAX_SAMPLES * sizeof(*clip)));
  if (!clip) {
    status(0, "PSRAM allocation failed.", false);
    while (true) delay(1000);
  }
  mic.setPins(MIC_BCLK, MIC_LRCL, -1, MIC_DOUT);
  if (!mic.begin(I2S_MODE_STD, SAMPLE_RATE, I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO, I2S_STD_SLOT_LEFT)) {
    status(0, "I2S failed to start.", false);
    while (true) delay(1000);
  }

  // Join in the background while the button and mic checks run.
  WiFi.onEvent(reportWiFiEvent);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.printf("Board %s, server %s\n", DEVICE_ID, SERVER_URL);

  checklist();
  presses = 0;
  showReady();
}

void loop() {
  if (!draftId.isEmpty()) {
    if (presses) confirmOrCancel();
    else readSamples();
  } else if (pressed()) {
    presses = 0;
    recordDraft();
    if (draftId.isEmpty()) presses = 0;
  } else {
    readSamples();
  }
}
