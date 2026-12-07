#include <ESP_I2S.h>
#include <GxEPD2_BW.h>
#include <HTTPClient.h>
#include <SPI.h>
#include <WiFi.h>
#include <driver/gpio.h>
#include <driver/rtc_io.h>
#include <esp_sleep.h>
#include "secrets.h"

#if defined(ARDUINO_ADAFRUIT_FEATHER_ESP32S2)
constexpr int BUTTON_PIN = A4;
constexpr int MIC_BCLK = 13;
constexpr int MIC_LRCL = 12;
constexpr int MIC_DOUT = 11;
constexpr int EPD_SCK = SCK;
constexpr int EPD_MOSI = MOSI;
constexpr int EPD_CS = 10;
constexpr int EPD_DC = 9;
constexpr int EPD_RST = 6;
constexpr int EPD_BUSY = 5;
#else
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
#endif

constexpr uint32_t SAMPLE_RATE = 16000;
constexpr size_t MAX_SAMPLES = 15 * SAMPLE_RATE;
constexpr size_t MIN_SAMPLES = 3 * SAMPLE_RATE / 10;
constexpr uint32_t RELEASE_MS = 50;
constexpr uint32_t BOUNCE_MS = 30;
constexpr uint32_t DOUBLE_PRESS_MS = 500;
constexpr uint32_t SCREEN_RETRY_MS = 30000;
constexpr uint32_t IDLE_SLEEP_MS = 60000;
constexpr int CLIP_LEVEL = 32000;
// While asleep, the board wakes this often to check for a new note. 0 leaves only the button.
constexpr uint32_t TIMER_WAKE_SECONDS = 24 * 60 * 60;
constexpr int PANEL_WIDTH = 296;
constexpr int PANEL_HEIGHT = 128;
constexpr size_t FRAME_BYTES = (PANEL_WIDTH + 7) / 8 * PANEL_HEIGHT;

GxEPD2_BW<GxEPD2_290_T94_V2, GxEPD2_290_T94_V2::HEIGHT> display(GxEPD2_290_T94_V2(EPD_CS, EPD_DC, EPD_RST, EPD_BUSY));
I2SClass mic;
int32_t samples[256];
int16_t *clip;

// Preserve the visible non-draft frame, including error notices, for cancellation.
// RTC memory survives deep sleep, and the panel keeps its image, so the copy still matches after a wake.
RTC_DATA_ATTR uint8_t shown[FRAME_BYTES];
RTC_DATA_ATTR bool hasShown = false;
uint8_t received[FRAME_BYTES];
uint32_t lastScreenFetch = 0;
uint32_t lastActivity = 0;
bool resetVines = false;
String draftId;

// Defined ahead of the first function so the prototypes Arduino generates can name it.
struct MicLevel {
  size_t count = 0;
  size_t zeros = 0;  // The 24-bit word is all zeros.
  size_t ones = 0;   // The 24-bit word is all ones.
  size_t clipped = 0;
  int peak = 0;
  double sumSquares = 0;
  float rms() const { return count ? sqrt(sumSquares / count) : 0; }
};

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

// Two legs on the same side of a 4-leg switch are always connected, which reads as a held button.
// A released reading cannot show a broken connection. Only a press can, and each press is logged.
bool checkButton() {
  uint32_t start = millis();
  while (pressed() && millis() - start < 1000) delay(10);
  if (pressed()) {
    Serial.printf("CHECK button: FAIL. GPIO %d reads pressed for a full second. Use two diagonal legs, to the pin and GND.\n", BUTTON_PIN);
    return false;
  }
  Serial.printf("CHECK button: GPIO %d reads released. Press it and watch for a \"Button\" line.\n", BUTTON_PIN);
  return true;
}

// Discards `skipMs` of audio, which also drains what the driver had buffered, then measures `ms`.
MicLevel measure(uint32_t skipMs, uint32_t ms) {
  for (uint32_t start = millis(); millis() - start < skipMs;) readSamples();
  MicLevel level;
  for (uint32_t start = millis(); millis() - start < ms;) {
    size_t got = readSamples();
    if (!got) break;
    for (size_t i = 0; i < got; ++i) {
      int32_t word = samples[i] >> 8;
      if (word == 0) ++level.zeros;
      else if (word == -1) ++level.ones;
      int sample = static_cast<int16_t>(samples[i] >> 16);
      if (abs(sample) >= CLIP_LEVEL) ++level.clipped;
      level.peak = max(level.peak, abs(sample));
      level.sumSquares += static_cast<double>(sample) * sample;
      ++level.count;
    }
  }
  return level;
}

// A mic that drives DOUT overrides the pin's weak pull resistors. An undriven line follows them.
// The room reading starts a second after the clock, once the mic's start-up transient has settled.
// Speech from an ICS-43434 peaks in the low thousands, so full-scale samples in it are corrupted bits.
bool checkMic() {
  auto dout = static_cast<gpio_num_t>(MIC_DOUT);
  gpio_set_pull_mode(dout, GPIO_PULLUP_ONLY);
  MicLevel high = measure(300, 100);
  gpio_set_pull_mode(dout, GPIO_PULLDOWN_ONLY);
  MicLevel low = measure(150, 100);
  gpio_set_pull_mode(dout, GPIO_FLOATING);
  MicLevel room = measure(450, 500);
  if (!high.count || !low.count || !room.count) {
    Serial.println("CHECK mic: FAIL. I2S returned no samples.");
    return false;
  }
  if (high.ones > high.count * 9 / 10 && low.zeros > low.count * 9 / 10) {
    Serial.printf("CHECK mic: FAIL. Nothing drives DOUT. GPIO %d follows its pull resistors. Check the DOUT wire, the mic's 3V and GND, "
                  "SEL -> GND, and that BCLK -> %d and LRCL -> %d are not swapped.\n", MIC_DOUT, MIC_BCLK, MIC_LRCL);
    return false;
  }
  if (room.zeros == room.count || room.ones == room.count) {
    Serial.printf("CHECK mic: FAIL. DOUT is stuck %s. Look for a short on GPIO %d.\n", room.zeros ? "low" : "high", MIC_DOUT);
    return false;
  }
  if (room.clipped) {
    Serial.printf("CHECK mic: SUSPECT. The mic drives DOUT, but %u of %u samples hit full scale (peak %d, RMS %.0f). "
                  "Bits arrive corrupted. Check the joints and wire length on BCLK -> %d, LRCL -> %d, DOUT -> %d, and the mic's GND.\n",
                  unsigned(room.clipped), unsigned(room.count), room.peak, room.rms(), MIC_BCLK, MIC_LRCL, MIC_DOUT);
    return false;
  }
  Serial.printf("CHECK mic: ok. Room level peak %d, RMS %.0f.\n", room.peak, room.rms());
  return true;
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

void showReceived() {
  memcpy(shown, received, FRAME_BYTES);
  hasShown = true;
  draw(shown);
}

// After a flash, reset or power-on, the first fetch also restarts the vines. The server sets them to 25 silent days.
void fetchScreen() {
  lastScreenFetch = millis();
  Reply reply = resetVines ? call("POST", "/reset") : call("GET", "/screen");
  if (reply.status != 200 || !reply.frame) return;
  resetVines = false;
  // Skip the 3-second refresh when the panel already shows this frame, as after most wakes.
  if (!hasShown || memcmp(shown, received, FRAME_BYTES) != 0) showReceived();
}

bool idle() { return millis() - lastActivity >= IDLE_SLEEP_MS; }

// Deep sleep ends in a reset, so a press or the timer runs setup() again.
void deepSleep() {
  Serial.printf("Sleeping. The button wakes the board%s.\n", TIMER_WAKE_SECONDS ? ", and so does the timer" : "");
  Serial.flush();
  led(0, 0, 0);
  auto pin = static_cast<gpio_num_t>(BUTTON_PIN);
  rtc_gpio_pullup_en(pin);
  rtc_gpio_pulldown_dis(pin);
  esp_sleep_enable_ext0_wakeup(pin, 0);
  if (TIMER_WAKE_SECONDS) esp_sleep_enable_timer_wakeup(TIMER_WAKE_SECONDS * 1000000ULL);
  esp_deep_sleep_start();
}

// Recording needs a screen for a cancel to return to, so a press before the first one only retries the fetch.
void retryScreenOnPress() {
  Serial.println("Button down, but there is no screen from the server yet. Recording stays off until one loads. Retrying.");
  blinkError();
  waitForRelease();
  fetchScreen();
  lastActivity = millis();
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
  Serial.println("Button down. Recording.");
  led(40, 0, 0);
  size_t count = record();
  led(0, 0, 0);
  waitForRelease();
  if (count < MIN_SAMPLES) {
    if (count) Serial.println("Too short. Hold the button while you speak.");
    return;
  }
  int peak = 0;
  size_t clipped = 0;
  double sumSquares = 0;
  for (size_t i = 0; i < count; ++i) {
    int sample = clip[i];
    peak = max(peak, abs(sample));
    if (abs(sample) >= CLIP_LEVEL) ++clipped;
    sumSquares += static_cast<double>(sample) * sample;
  }
  // Speech peaks in the low thousands. Clipped samples are corrupted bits, and they stop the server's gain.
  Serial.printf("Recorded %.1f s, peak %d, RMS %.0f, %u clipped. Transcribing.\n", count / float(SAMPLE_RATE), peak,
                sqrt(sumSquares / count), unsigned(clipped));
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
    presses = 0;
    draw(received);
  } else {
    showReceived();
  }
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
  showReceived();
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
  esp_sleep_wakeup_cause_t wake = esp_sleep_get_wakeup_cause();
  bool coldBoot = wake == ESP_SLEEP_WAKEUP_UNDEFINED;
  // After a flash or reset, give a USB serial monitor time to reconnect so it catches the checks.
  for (uint32_t start = millis(); coldBoot && !Serial && millis() - start < 2000;) delay(10);
  // The wake source leaves the pin in RTC mode.
  rtc_gpio_deinit(static_cast<gpio_num_t>(BUTTON_PIN));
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
  if (coldBoot) {
    bool buttonOk = checkButton();
    bool micOk = checkMic();
    if (!buttonOk || !micOk) blinkError();
  }
  SPI.begin(EPD_SCK, -1, EPD_MOSI, EPD_CS);
  display.init(115200, true, 2, false);
  display.setRotation(1);
  WiFi.onEvent(reportWiFiEvent);
  WiFi.mode(WIFI_STA);
  Serial.printf("Connecting to Wi-Fi as board %s. Server: %s\n", DEVICE_ID, SERVER_URL);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  resetVines = coldBoot;
  // A hold that woke the board records at once while Wi-Fi joins. A tap refreshes the screen.
  if (wake == ESP_SLEEP_WAKEUP_EXT0 && hasShown && pressed()) recordDraft();
  else fetchScreen();
  // A timer wake only checks for a new note, then sleeps again unless you are pressing the button.
  if (wake == ESP_SLEEP_WAKEUP_TIMER && !pressed()) deepSleep();
  lastActivity = millis();
}

void loop() {
  if (!draftId.isEmpty()) {
    if (presses) {
      confirmOrCancel();
      lastActivity = millis();
    } else if (idle()) {
      // An unanswered draft would keep the board awake until the battery ran down.
      cancelDraft();
      deepSleep();
    } else {
      readSamples();
    }
  } else if (hasShown && pressed()) {
    recordDraft();
    lastActivity = millis();
  } else if (idle()) {
    deepSleep();
  } else {
    readSamples();
    if (hasShown) return;
    if (pressed()) retryScreenOnPress();
    else if (millis() - lastScreenFetch >= SCREEN_RETRY_MS) fetchScreen();
  }
}
