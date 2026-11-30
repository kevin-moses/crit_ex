#include <Adafruit_LC709203F.h>
#include <GxEPD2_BW.h>
// After GxEPD2_BW.h, which brings in Adafruit GFX and its fonts.
#include <Fonts/FreeMonoBold9pt7b.h>
#include <HTTPClient.h>
#include <SPI.h>
#include <WiFi.h>
#include <Wire.h>
#include "secrets.h"

constexpr int EPD_CS = 10;
constexpr int EPD_DC = 9;
constexpr int EPD_RST = 6;
constexpr int EPD_BUSY = 5;
constexpr uint32_t RETRY_SECONDS = 3600;
constexpr float CHARGE_BELOW_VOLTS = 3.6f;
constexpr char CHARGE_ME[] = "charge me!";
// FreeMonoBold9pt7b advances 11 px per character.
constexpr int BADGE_WIDTH = (sizeof(CHARGE_ME) - 1) * 11 + 8;
constexpr int BADGE_HEIGHT = 20;
constexpr int PANEL_WIDTH = 296;
constexpr int PANEL_HEIGHT = 128;
constexpr size_t FRAME_BYTES = (PANEL_WIDTH + 7) / 8 * PANEL_HEIGHT;
constexpr uint8_t MAX17048_ADDRESS = 0x36;
constexpr uint8_t MAX17048_VCELL = 0x02;

GxEPD2_BW<GxEPD2_290_T94_V2, GxEPD2_290_T94_V2::HEIGHT> display(GxEPD2_290_T94_V2(EPD_CS, EPD_DC, EPD_RST, EPD_BUSY));
Adafruit_LC709203F lc709203f;
uint8_t frame[FRAME_BYTES];

// RTC memory survives deep sleep, so a wake refreshes the panel only when the picture changes,
// and a low battery can mark the last frame even when the server is unreachable.
RTC_DATA_ATTR uint8_t shown[FRAME_BYTES];
RTC_DATA_ATTR bool hasShown = false;
RTC_DATA_ATTR bool shownLow = false;

// Newer boards carry a MAX17048 gauge and older ones an LC709203F.
// The MAX17048 library resets the gauge in begin(), so read its voltage register directly.
float batteryVolts() {
  Wire.begin();
  Wire.beginTransmission(MAX17048_ADDRESS);
  Wire.write(MAX17048_VCELL);
  if (Wire.endTransmission(false) == 0 && Wire.requestFrom(MAX17048_ADDRESS, uint8_t(2)) == 2) {
    uint16_t raw = Wire.read() << 8;
    raw |= Wire.read();
    return raw * 78.125e-6f;
  }
  if (lc709203f.begin()) return lc709203f.cellVoltage();
  return NAN;
}

bool fetchFrame() {
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; ++i) delay(250);
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Wi-Fi did not connect.");
    return false;
  }
  HTTPClient http;
  if (!http.begin(String(SERVER_URL) + "/api/devices/" + DEVICE_ID + "/screen")) return false;
  const char *headers[] = {"Content-Type"};
  http.collectHeaders(headers, 1);
  http.setTimeout(45000);
  http.addHeader("Authorization", String("Bearer ") + DEVICE_TOKEN);
  int status = http.GET();
  Serial.printf("GET /screen -> HTTP %d\n", status);
  bool ok = status == 200 && http.header("Content-Type") == "application/octet-stream" && http.getSize() == FRAME_BYTES
    && http.getStreamPtr()->readBytes(frame, FRAME_BYTES) == FRAME_BYTES;
  http.end();
  return ok;
}

void draw(bool low) {
  SPI.begin(SCK, -1, MOSI, EPD_CS);
  display.init(115200, true, 2, false);
  display.setRotation(1);
  display.setFullWindow();
  display.firstPage();
  do {
    display.fillScreen(GxEPD_WHITE);
    display.drawBitmap(0, 0, shown, PANEL_WIDTH, PANEL_HEIGHT, GxEPD_BLACK);
    if (low) {
      display.fillRect(PANEL_WIDTH - BADGE_WIDTH, PANEL_HEIGHT - BADGE_HEIGHT, BADGE_WIDTH, BADGE_HEIGHT, GxEPD_BLACK);
      display.setFont(&FreeMonoBold9pt7b);
      display.setTextColor(GxEPD_WHITE);
      display.setCursor(PANEL_WIDTH - BADGE_WIDTH + 4, PANEL_HEIGHT - BADGE_HEIGHT + 14);
      display.print(CHARGE_ME);
    }
  } while (display.nextPage());
  display.hibernate();
}

void setup() {
  Serial.begin(115200);
  float volts = batteryVolts();
  Serial.printf("Battery %.2f V\n", volts);
  bool low = volts > 0 && volts < CHARGE_BELOW_VOLTS;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  bool ok = fetchFrame();
  bool changed = ok && (!hasShown || memcmp(frame, shown, FRAME_BYTES) != 0);
  if (changed) {
    memcpy(shown, frame, FRAME_BYTES);
    hasShown = true;
  }
  if (hasShown && (changed || low != shownLow)) {
    draw(low);
    shownLow = low;
  }
  uint32_t seconds = ok ? CHECK_EVERY_SECONDS : min<uint32_t>(CHECK_EVERY_SECONDS, RETRY_SECONDS);
  Serial.printf("Sleeping %u s\n", unsigned(seconds));
  Serial.flush();
  esp_sleep_enable_timer_wakeup(uint64_t(seconds) * 1000000ULL);
  esp_deep_sleep_start();
}

void loop() {}
