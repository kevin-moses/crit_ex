#pragma once

#define WIFI_SSID "your-network"
#define WIFI_PASSWORD "your-password"
#define SERVER_URL "http://192.168.1.20:3000"
// This board's entry in server/devices.json.
#define DEVICE_ID "b"
#define DEVICE_TOKEN "the-token-for-board-b"
// Seconds the board sleeps between checks. Use 30 for a demo.
#define CHECK_EVERY_SECONDS (12 * 60 * 60)
