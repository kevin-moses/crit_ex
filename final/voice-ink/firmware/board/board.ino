#include <ESP_I2S.h>
#include <GxEPD2_BW.h>
#include <HTTPClient.h>
#include <SPI.h>
#include <WiFi.h>
#include "secrets.h"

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

constexpr uint32_t SAMPLE_RATE = 16000;
constexpr size_t MAX_SAMPLES = 15 * SAMPLE_RATE;
constexpr size_t MIN_SAMPLES = 3 * SAMPLE_RATE / 10;
constexpr uint32_t RELEASE_MS = 50;
constexpr uint32_t BOUNCE_MS = 30;
constexpr uint32_t DOUBLE_PRESS_MS = 500;
constexpr uint32_t SCREEN_RETRY_MS = 30000;
constexpr int PANEL_WIDTH = 296;
constexpr int PANEL_HEIGHT = 128;
constexpr size_t FRAME_BYTES = (PANEL_WIDTH + 7) / 8 * PANEL_HEIGHT;

GxEPD2_BW<GxEPD2_290_T94_V2, GxEPD2_290_T94_V2::HEIGHT> display(GxEPD2_290_T94_V2(EPD_CS, EPD_DC, EPD_RST, EPD_BUSY));
I2SClass mic;
int32_t samples[256];
int16_t *clip;

// `shown` is the screen a cancel returns to: the last /screen fetch or confirmed send.
// Drafts and notices draw from `received` and leave it alone.
uint8_t shown[FRAME_BYTES];
uint8_t received[FRAME_BYTES];
bool hasShown = false;
uint32_t lastScreenFetch = 0;
String draftId;

// The e-ink refresh blocks for about 3 seconds, and the draft becomes readable partway through.
// An interrupt counts presses during the refresh so a quick double press still cancels.
volatile uint32_t presses = 0;
volatile uint32_t highSince = 0;

void IRAM_ATTR onButtonChange() {
  uint32_t now = millis();
  if (digitalRead(BUTTON_PIN) == HIGH) highSince = now;
  else if (now - highSince >= BOUNCE_MS) ++presses;
}

struct Reply {
  int status = -1;
  bool frame = false;
  String draftId;
};

void led(uint8_t r, uint8_t g, uint8_t b) { rgbLedWrite(RGB_BUILTIN, r, g, b); }

void blinkError() {
  for (int i = 0; i < 3; ++i) {
    led(40, 0, 0);
    delay(150);
    led(0, 0, 0);
    delay(150);
  }
}

bool pressed() { return digitalRead(BUTTON_PIN) == LOW; }

size_t readSamples() {
  return mic.readBytes(reinterpret_cast<char *>(samples), sizeof(samples)) / sizeof(samples[0]);
}

// Reading the microphone while waiting keeps stale audio out of the next recording.
void waitForRelease() {
  uint32_t releasedAt = 0;
  while (true) {
    if (pressed()) releasedAt = 0;
    else if (!releasedAt) releasedAt = millis();
    else if (millis() - releasedAt >= RELEASE_MS) return;
    readSamples();
  }
}

void draw(const uint8_t *bits) {
  display.setFullWindow();
  display.firstPage();
  do {
    display.fillScreen(GxEPD_WHITE);
    display.drawBitmap(0, 0, bits, PANEL_WIDTH, PANEL_HEIGHT, GxEPD_BLACK);
  } while (display.nextPage());
  display.hibernate();
}

void reportWiFiEvent(WiFiEvent_t event, WiFiEventInfo_t info) {
  if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    auto reason = static_cast<wifi_err_reason_t>(info.wifi_sta_disconnected.reason);
    Serial.printf("Wi-Fi disconnected: %s (%u)\n", WiFi.STA.disconnectReasonName(reason), unsigned(reason));
  } else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    Serial.printf("Wi-Fi ready at %s\n", WiFi.localIP().toString().c_str());
  }
}

bool waitForWiFi() {
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; ++i) delay(250);
  if (WiFi.status() == WL_CONNECTED) return true;
  Serial.println("Wi-Fi is not connected.");
  return false;
}

// Fills `received` when the reply body is a whole panel frame.
Reply call(const char *method, const String &path, const uint8_t *body = nullptr, size_t size = 0) {
  Reply reply;
  if (!waitForWiFi()) return reply;
  HTTPClient http;
  if (!http.begin(String(SERVER_URL) + "/api/devices/" + DEVICE_ID + path)) {
    Serial.println("Check SERVER_URL.");
    return reply;
  }
  const char *headers[] = {"Content-Type", "X-Draft-Id", "X-Error"};
  http.collectHeaders(headers, 3);
  http.setTimeout(45000);
  http.addHeader("Authorization", String("Bearer ") + DEVICE_TOKEN);
  if (body) http.addHeader("Content-Type", "application/octet-stream");
  reply.status = http.sendRequest(method, const_cast<uint8_t *>(body), size);
  if (reply.status <= 0) {
    Serial.printf("%s %s failed: %s\n", method, path.c_str(), http.errorToString(reply.status).c_str());
    http.end();
    return reply;
  }
  reply.draftId = http.header("X-Draft-Id");
  if (http.header("Content-Type") == "application/octet-stream" && http.getSize() == FRAME_BYTES) {
    reply.frame = http.getStreamPtr()->readBytes(received, FRAME_BYTES) == FRAME_BYTES;
  }
  String error = http.header("X-Error");
  Serial.printf("%s %s -> HTTP %d%s%s\n", method, path.c_str(), reply.status, error.isEmpty() ? "" : " ", error.c_str());
  http.end();
  return reply;
}

void fetchScreen() {
  lastScreenFetch = millis();
  Reply reply = call("GET", "/screen");
  if (reply.status != 200 || !reply.frame) return;
  memcpy(shown, received, FRAME_BYTES);
  hasShown = true;
  draw(shown);
}

size_t record() {
  size_t count = 0;
  uint32_t releasedAt = 0;
  while (count < MAX_SAMPLES) {
    size_t got = readSamples();
    if (!got) {
      Serial.println("Microphone read failed. Discarding clip.");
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

void recordDraft() {
  led(40, 0, 0);
  size_t count = record();
  led(0, 0, 0);
  waitForRelease();
  if (count < MIN_SAMPLES) {
    if (count) Serial.println("Too short. Hold the button while you speak.");
    return;
  }
  int peak = 0;
  double sumSquares = 0;
  for (size_t i = 0; i < count; ++i) {
    peak = max(peak, abs(static_cast<int>(clip[i])));
    sumSquares += static_cast<double>(clip[i]) * clip[i];
  }
  Serial.printf("Recorded %.1f s, peak %d, RMS %.0f. Transcribing.\n", count / float(SAMPLE_RATE), peak, sqrt(sumSquares / count));
  led(0, 0, 40);
  Reply reply = call("POST", "/drafts", reinterpret_cast<uint8_t *>(clip), count * sizeof(*clip));
  led(0, 0, 0);
  if (!reply.frame) {
    blinkError();
    return;
  }
  // A 422 or 502 notice stays on the panel without a draft. The next hold records again.
  if (reply.status == 201 && !reply.draftId.isEmpty()) {
    draftId = reply.draftId;
    Serial.println("Press to send. Press twice to cancel.");
  }
  presses = 0;
  draw(received);
}

void sendDraft() {
  led(0, 0, 40);
  Reply reply = call("POST", "/drafts/" + draftId + "/send");
  led(0, 0, 0);
  if (!reply.frame) {
    // The draft stays on the panel and on the server. Press again to retry.
    blinkError();
    return;
  }
  draftId = "";
  if (reply.status == 201) {
    memcpy(shown, received, FRAME_BYTES);
    hasShown = true;
  }
  draw(received);
}

void cancelDraft() {
  call("DELETE", "/drafts/" + draftId);
  draftId = "";
  Serial.println("Draft cancelled.");
  draw(shown);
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
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  attachInterrupt(BUTTON_PIN, onButtonChange, CHANGE);
  led(0, 0, 0);
  clip = static_cast<int16_t *>(ps_malloc(MAX_SAMPLES * sizeof(*clip)));
  if (!clip) {
    Serial.println("Clip buffer allocation failed. Select OPI PSRAM in the board settings.");
    while (true) delay(1000);
  }
  mic.setPins(MIC_BCLK, MIC_LRCL, -1, MIC_DOUT);
  if (!mic.begin(I2S_MODE_STD, SAMPLE_RATE, I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO, I2S_STD_SLOT_LEFT)) {
    Serial.println("I2S failed to start.");
    while (true) delay(1000);
  }
  SPI.begin(EPD_SCK, -1, EPD_MOSI, EPD_CS);
  display.init(115200, true, 2, false);
  display.setRotation(1);
  WiFi.onEvent(reportWiFiEvent);
  WiFi.mode(WIFI_STA);
  Serial.printf("Connecting to Wi-Fi as board %s. Server: %s\n", DEVICE_ID, SERVER_URL);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  fetchScreen();
}

void loop() {
  if (!draftId.isEmpty()) {
    if (presses) confirmOrCancel();
    else readSamples();
  } else if (pressed()) {
    recordDraft();
  } else {
    readSamples();
    if (!hasShown && millis() - lastScreenFetch >= SCREEN_RETRY_MS) fetchScreen();
  }
}
