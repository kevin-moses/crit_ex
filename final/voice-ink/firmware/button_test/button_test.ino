// Button test for the ESP32-S3 DevKitC-1: each press redraws the e-ink panel with a press count.
// No Wi-Fi, microphone, or secrets.h. Pins match firmware/board/board.ino.
//
// Wiring: one button leg to GPIO 1, the diagonally opposite leg to GND. No resistor.
// The RGB LED lights green while the pin reads pressed, so you can tell a wiring
// problem (no LED) from a display problem (LED but no redraw).

#include <GxEPD2_BW.h>
#include <SPI.h>
#include <Fonts/FreeSans9pt7b.h>
#include <Fonts/FreeSansBold24pt7b.h>

constexpr int BUTTON_PIN = 1;
constexpr int EPD_SCK = 12;
constexpr int EPD_MOSI = 11;
constexpr int EPD_CS = 10;
constexpr int EPD_DC = 9;
constexpr int EPD_RST = 14;
constexpr int EPD_BUSY = 13;

constexpr uint32_t BOUNCE_MS = 30;
constexpr uint32_t FULL_REFRESH_EVERY = 10;

GxEPD2_BW<GxEPD2_290_T94_V2, GxEPD2_290_T94_V2::HEIGHT> display(GxEPD2_290_T94_V2(EPD_CS, EPD_DC, EPD_RST, EPD_BUSY));

// The interrupt counts presses that land while the panel is refreshing.
volatile uint32_t presses = 0;
volatile uint32_t highSince = 0;

void IRAM_ATTR onButtonChange() {
  uint32_t now = millis();
  if (digitalRead(BUTTON_PIN) == HIGH) highSince = now;
  else if (now - highSince >= BOUNCE_MS) ++presses;
}

void show(uint32_t count) {
  // Partial refreshes take about 0.3 s. A full refresh every so often clears ghosting.
  if (count % FULL_REFRESH_EVERY == 0) display.setFullWindow();
  else display.setPartialWindow(0, 0, display.width(), display.height());
  display.firstPage();
  do {
    display.fillScreen(GxEPD_WHITE);
    display.setTextColor(GxEPD_BLACK);
    display.setFont(&FreeSans9pt7b);
    display.setCursor(8, 24);
    display.print("Button test, GPIO 1");
    display.setFont(&FreeSansBold24pt7b);
    display.setCursor(8, 84);
    display.print(count);
    display.setFont(&FreeSans9pt7b);
    display.setCursor(8, 116);
    display.print(count == 0 ? "Press the button" : count == 1 ? "press" : "presses");
  } while (display.nextPage());
}

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  attachInterrupt(BUTTON_PIN, onButtonChange, CHANGE);
  rgbLedWrite(RGB_BUILTIN, 0, 0, 0);
  SPI.begin(EPD_SCK, -1, EPD_MOSI, EPD_CS);
  display.init(115200, true, 2, false);
  display.setRotation(1);
  show(0);
  Serial.println("Ready. Press the button.");
}

void loop() {
  static bool wasDown = false;
  static uint32_t drawn = 0;

  bool down = digitalRead(BUTTON_PIN) == LOW;
  if (down != wasDown) {
    wasDown = down;
    rgbLedWrite(RGB_BUILTIN, 0, down ? 40 : 0, 0);
    Serial.println(down ? "GPIO 1 LOW (pressed)" : "GPIO 1 HIGH (released)");
  }

  uint32_t count = presses;
  if (count != drawn) {
    drawn = count;
    Serial.printf("Press %u, redrawing\n", unsigned(count));
    show(count);
  }
  delay(5);
}
