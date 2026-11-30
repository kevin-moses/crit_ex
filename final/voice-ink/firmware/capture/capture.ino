#include <ESP_I2S.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include "secrets.h"

constexpr int BUTTON_PIN = 1;
constexpr int MIC_BCLK = 4;
constexpr int MIC_LRCL = 5;
constexpr int MIC_DOUT = 6;
constexpr uint32_t SAMPLE_RATE = 16000;
constexpr size_t MAX_SAMPLES = 15 * SAMPLE_RATE;
constexpr size_t MIN_SAMPLES = 3 * SAMPLE_RATE / 10;
constexpr uint32_t RELEASE_MS = 50;

I2SClass mic;
int32_t frame[256];
int16_t *clip;

void reportWiFiEvent(WiFiEvent_t event, WiFiEventInfo_t info) {
  if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    auto reason = static_cast<wifi_err_reason_t>(info.wifi_sta_disconnected.reason);
    Serial.printf("Wi-Fi disconnected: %s (%u)\n", WiFi.STA.disconnectReasonName(reason), unsigned(reason));
  } else if (event == ARDUINO_EVENT_WIFI_STA_CONNECTED) {
    Serial.println("Joined Wi-Fi. Waiting for an IP address.");
  } else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    Serial.printf("Wi-Fi ready at %s. Hold the button and speak.\n", WiFi.localIP().toString().c_str());
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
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
  WiFi.onEvent(reportWiFiEvent);
  WiFi.mode(WIFI_STA);
  Serial.printf("Connecting to Wi-Fi. Receiver: %s\n", CAPTURE_URL);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

size_t readFrame() {
  return mic.readBytes(reinterpret_cast<char *>(frame), sizeof(frame)) / sizeof(frame[0]);
}

size_t record() {
  size_t count = 0;
  uint32_t releasedAt = 0;
  while (count < MAX_SAMPLES) {
    size_t got = readFrame();
    if (!got) {
      Serial.println("Microphone read failed. Discarding clip.");
      return 0;
    }
    for (size_t i = 0; i < got && count < MAX_SAMPLES; ++i) {
      clip[count++] = static_cast<int16_t>(frame[i] >> 16);
    }
    if (digitalRead(BUTTON_PIN) == LOW) releasedAt = 0;
    else if (!releasedAt) releasedAt = millis();
    else if (millis() - releasedAt >= RELEASE_MS) break;
  }
  return count;
}

void upload(size_t count) {
  int peak = 0;
  double sumSquares = 0;
  for (size_t i = 0; i < count; ++i) {
    peak = max(peak, abs(static_cast<int>(clip[i])));
    sumSquares += static_cast<double>(clip[i]) * clip[i];
  }
  Serial.printf("Recorded %.1f s, peak %d, RMS %.0f\n", count / float(SAMPLE_RATE), peak, sqrt(sumSquares / count));
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; ++i) delay(250);
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Wi-Fi connection failed. Record the note again.");
    return;
  }
  HTTPClient http;
  if (!http.begin(CAPTURE_URL)) {
    Serial.println("Check CAPTURE_URL.");
    return;
  }
  http.setTimeout(45000);
  http.addHeader("Content-Type", "application/octet-stream");
  int status = http.POST(reinterpret_cast<uint8_t *>(clip), count * sizeof(*clip));
  Serial.printf("HTTP %d %s\n", status, status > 0 ? http.getString().c_str() : http.errorToString(status).c_str());
  http.end();
}

void loop() {
  if (digitalRead(BUTTON_PIN) == HIGH) {
    readFrame();
    return;
  }
  size_t count = record();
  if (count >= MIN_SAMPLES) upload(count);
  else if (count) Serial.println("Too short. Hold the button while you speak.");
  while (digitalRead(BUTTON_PIN) == LOW) readFrame();
}
