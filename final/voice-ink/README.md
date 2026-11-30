# Voice ink

Hold the button on one Feather to leave a voice note for every board it is paired with. The Express server transcribes the clip with the configured speech-to-text model and renders a 296×128 monochrome bitmap in JavaScript. Every board uses the same hardware and protocol.

After you release the button, the board shows the transcript for confirmation. Press the button once to send the note. Press it twice within half a second to discard the note and restore the previous screen. The server holds the confirmed note for each of the board's peers.

| When | What appears on the board |
| --- | --- |
| Daily wake or power-on | The newest note from any peer, for example `Ben: On my way`. Before the first note, an invitation to hold the button that names each peer. |
| Transcribed recording | Your note as the first peer in your `peers` list will display it, above `(o) SEND` on the left and `(o)(o) CANCEL` on the right. Each `(o)` is one press. No peer sees it yet. |
| Confirmed send | Your own note, exactly as the first peer in your `peers` list will display it. It stays until the next wake or send. |
| Cancelled draft | The screen from before the recording. |
| Failed recording or expired draft | A retry notice. The next daily wake restores the newest note from a peer. |

If two notes arrive between wakes, the next wake shows the newer one. The history endpoint retains both.

The renderer tries 20, 16, and 14 px text. If seven lines at 14 px cannot hold the note, the last line ends with an ellipsis. The history endpoint retains the full transcript.

## The vines

Each board starts with a small shoot at iteration 2. After the first note, every complete local day without a note between the board and its peers adds one iteration, up to 30. Through iteration 12, the vines frame the text and leave it clear. Then tendrils grow across the words. By about iteration 28, they cover most of the note.

The first note on a local day keeps half the growth above 2, rounded down. After a month of silence, a note brings the vines from 30 to 16. A note the next day brings them to 9. More notes on the same day leave the vines at that day's level. To make a note clear the vines back to 2, set `KEEP` to `0` in `server/src/growth.ts`.

Each board uses its own `timeZone`. A note counts immediately, and a completed silent day shows at the next morning's wake. When the boards count a note on different dates, their iterations can differ. The vine shape depends on the board and its peers, so a hub board and each of its peers grow different vines. A successful send shows the first peer's view. The board uses its existing firmware to draw each 4,736-byte frame.

## Run the server

Install Node.js 24 or later. From the repository root, run the following commands.

```sh
cd final/voice-ink/server
npm ci
cp devices.example.json devices.json
cp .env.example .env
```

In `devices.json`, give each board a different random bearer token. Set the names, peers, local wake times, and time zones. Put the API key for your `STT_MODEL` in `.env`. Then run `npm start`. Visit `http://localhost:3000/healthz` to check the service. For boards on separate Wi-Fi networks, point every board at the same reachable HTTPS origin and terminate TLS in front of Express. Keep the API key on the server.

Run one server process per data directory. It appends notes to `messages.jsonl`. Keep this directory across restarts. The server sends normalized audio to the provider selected by `STT_MODEL` and stores the transcript. Each successful send logs up to the first 40 transcript characters.

### Configuration

Relative paths resolve from the server working directory.

| Setting | Default or purpose |
| --- | --- |
| `STT_MODEL` | Defaults to `cartesia-ink-whisper`. Also accepts `groq-whisper-large-v3-turbo`, `groq-whisper-large-v3`, and `deepgram-nova-3`. |
| `CARTESIA_API_KEY` | Required for `cartesia-ink-whisper` and simulator TTS. |
| `GROQ_API_KEY` | Required for either Groq Whisper model. |
| `DEEPGRAM_API_KEY` | Required for Deepgram Nova-3. |
| `PORT` | `3000` |
| `DEVICES_FILE` | `devices.json` |
| `DATA_DIR` | `data` |
| `CARTESIA_VOICE_ID` | Simulator voice for `--say`. Defaults to `db6b0ed5-d5d3-463d-ae85-518a07d3c2b4`. |

The device file has a top-level `devices` array. Each entry has these fields.

| Field | Example | Rule |
| --- | --- | --- |
| `id` | `a` | Unique, 1–32 lowercase letters, digits, or hyphens. |
| `name` | `Ana` | Display prefix, 1–16 characters. |
| `peers` | `["b"]` | One or more other board IDs, without repeats. Each listed board lists this ID in its own `peers`. |
| `token` | Generate per board | At least 16 characters. Send this value in the bearer header. |
| `wakeAt` | `07:00` | Local 24-hour time in HH:MM format. |
| `timeZone` | `Europe/London` | IANA time zone for this board's wake. |

A note goes to every board in the sender's `peers`. To add a third board `c` that talks only to `a`, give `c` the value `["a"]` and change `a` to `["b", "c"]`. Board `a` then shows the newest note from `b` or `c`, and each note from `a` reaches both. To let `b` and `c` talk to each other too, list both other boards in every entry. In a `devices.json` written before this change, replace `"peer": "b"` with `"peers": ["b"]`. Existing notes in `messages.jsonl` still load.

### Preview and simulate

Use `npm run preview` to render example screens into `out/preview-*.png`. The six `out/preview-iteration-*.png` files show the same note at iterations 2, 12, 16, 20, 25, and 30. To exercise both directions against the running server, open another terminal in `final/voice-ink/server`.

```sh
npm run simulate -- --from a --say 'I miss you'
npm run simulate -- --from b --say 'On my way'
```

The simulator synthesizes audio with Cartesia. To supply a microphone capture, replace `--say 'I miss you'` with `--pcm recording.pcm`. Add `--server https://your-host` for a remote server. The simulator confirms each draft immediately. It saves the confirmation screen in `out/<from>-draft.png`, the sender's response in `out/<from>-after-send.png`, and each peer's screen in `out/<peer>.png`. It compares the response with the first peer's screen after each successful send and prints the stored transcript.

Run `npm run typecheck` and `npm test` to check the server locally. The adapter tests use a local HTTP server.

## Compare speech-to-text models

Record 20 to 30 English notes on the ESP32-S3 DevKitC-1 N16R8. The receiver saves the original audio on your computer. The benchmark sends the same normalized recording to each selected model.

### Connect the breadboard

Power the board through its UART USB port. Connect each power lead to the same unbroken rail section as its matching ESP32 supply pin.

| Component | ESP32-S3 connection |
| --- | --- |
| ICS-43434 3V | 3.3 V |
| ICS-43434 GND and SEL | GND selects the left channel |
| ICS-43434 BCLK | GPIO 4 |
| ICS-43434 LRCL | GPIO 5 |
| ICS-43434 DOUT | GPIO 6 |
| Pushbutton, diagonal legs | GPIO 1 and GND. The sketch enables the internal pull-up. |

Leave the e-ink panel connected. The capture sketch only uses the microphone, button, and Wi-Fi.

### Start the receiver

Run these commands from the repository root with Node.js 24 or later.

```sh
cd final/voice-ink/server
npm ci
cp -n .env.example .env
npm run capture
```

Copy the printed `CAPTURE_URL` for the Wi-Fi network shared by the board and computer. Port 3001 must be reachable from the board. Use the receiver on a trusted local network. It accepts clip uploads without a token.

### Flash the board

Open a second terminal at the repository root. Install Arduino CLI, then run these commands.

```sh
SKETCH=final/voice-ink/firmware/capture
cp -n "$SKETCH/secrets.example.h" "$SKETCH/secrets.h"
INDEX=https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli core update-index --additional-urls "$INDEX"
arduino-cli core install esp32:esp32@3.3.11 --additional-urls "$INDEX"
arduino-cli board list
```

Set the Wi-Fi name, password, and receiver URL in `secrets.h`. Set `PORT` below to the board's UART port from the list.

```sh
PORT=/dev/ttyUSB0
arduino-cli compile --upload -p "$PORT" --fqbn esp32:esp32:esp32s3:PSRAM=opi,FlashSize=16M "$SKETCH"
arduino-cli monitor -p "$PORT" -c baudrate=115200
```

In Arduino IDE, install **esp32 by Espressif Systems 3.3.11** in Boards Manager. Use **ESP32S3 Dev Module**, **OPI PSRAM**, **16MB** flash, and **Disabled** for USB CDC On Boot.

If an earlier build prints `user context not in internal RAM` followed by `I2S failed to start`, close the serial monitor, install the core version above, and compile and upload again. Open one monitor at 115200 baud and tap RST. After microphone initialization, the sketch prints `Connecting to Wi-Fi`. Wait for `Wi-Fi ready at …` before recording. If the connection fails, check the serial monitor for the disconnect reason.

### Record the notes

Hold the button, speak at your usual distance, and release. Hold for at least 0.3 seconds. The sketch stops after 15 seconds. The serial monitor prints the duration, peak, RMS, and upload result. HTTP 201 means the receiver saved the WAV.

In the receiver terminal, type what you said before you look at any model output. Write numbers as you want them to appear on the panel. Press Enter to skip a reference and fill it in later in `data/clips/NNN.txt`. Play the first WAV and a longer note to check the audio.

Repeat with notes you would actually send, including names, times, places, and numbers. Keep the microphone position and ordinary room noise representative of how you'll use the board. Stop the receiver with Ctrl-C after the last note.

### Score the transcripts

Set `GROQ_API_KEY` and `DEEPGRAM_API_KEY` in the server's `.env`. From `final/voice-ink/server`, run the comparison and local tests.

```sh
npm run benchmark -- --models groq-whisper-large-v3-turbo,groq-whisper-large-v3,deepgram-nova-3
npm run typecheck
npm test
```

Open `data/clips/report.md` in a Markdown viewer. The report shows each transcript beside your reference. By default, `npm run benchmark` sends each clip to every model with a configured key, including Cartesia if its key is present. The default clip folder, transcripts, and references are ignored by git. Rerun the same command to retry failed calls or rescore edited references. Successful transcripts are cached by clip name and model. To start a separate collection, pass the same `--dir` to capture and benchmark, for example `npm run capture -- --dir data/room-two`.

Compare word error rate and perfect notes on the clips for which every selected model returned a transcript and you supplied a reference. Scoring ignores case, splits words at punctuation, and preserves apostrophes within words. A reference of "6" and a transcript of "six" count as one word error. One word error in 250 reference words changes the rate by 0.4 percentage points.

Treat a gap of two or fewer total word errors as a tie for this listening test. For a larger gap, check that the lower-error model also wins more individual notes than it loses. Inspect mistakes in names, times, and numbers before you choose. If accuracy is tied, compare the median latency and the cost to you. Latency measures the upload and provider response for each successful call.

To use the winner on the relay, set `STT_MODEL` in `.env` to its report name, then restart the configured server with `npm start`.

## Send from the breadboard

The `firmware/board` sketch records a note, shows the transcript on the e-ink panel, and waits for you to send or cancel it. It runs on the ESP32-S3 DevKitC-1 N16R8 with the microphone and button wiring from [Connect the breadboard](#connect-the-breadboard). Connect the Waveshare 2.9-inch V2 panel with its 8-pin cable.

| Panel pin | ESP32-S3 connection |
| --- | --- |
| VCC and GND | 3.3 V and GND |
| DIN and CLK | GPIO 11 and GPIO 12 |
| CS and DC | GPIO 10 and GPIO 9 |
| RST and BUSY | GPIO 14 and GPIO 13 |

Install **GxEPD2** and **Adafruit GFX Library** with the Arduino Library Manager. Start the server with `npm start`. From the repository root, create the board settings.

```sh
SKETCH=final/voice-ink/firmware/board
cp -n "$SKETCH/secrets.example.h" "$SKETCH/secrets.h"
```

In `secrets.h`, set the Wi-Fi name and password, the server URL on port 3000, and this board's `id` and `token` from `server/devices.json`. Use the computer's address on the shared network, not `localhost`. Compile and upload with the same board options as the capture sketch.

```sh
arduino-cli compile --upload -p "$PORT" --fqbn esp32:esp32:esp32s3:PSRAM=opi,FlashSize=16M "$SKETCH"
arduino-cli monitor -p "$PORT" -c baudrate=115200
```

At startup, the board fetches `/screen` and draws it. If the server is unreachable, it retries every 30 seconds. Hold the button while you speak. The RGB LED lights red while recording and blue while the board waits for the server. A 0.3-second minimum applies. The draft appears on the panel. Press once to send it. Press twice to cancel. The board then redraws the screen it showed before the recording.

If a request fails, the LED blinks red three times. A failed send keeps the draft, so press once to retry. The server keeps one draft per board in memory. A new recording replaces it, and a server restart discards it. The breadboard sketch stays awake and ignores `X-Sleep-Seconds`.

## Receive on a battery Feather

The `firmware/receiver` sketch runs on an Adafruit ESP32-S2 Feather with a LiPo battery and the Waveshare 2.9-inch V2 panel. The board only receives notes. It wakes on a timer, fetches `/screen`, and refreshes the panel when the picture changed. Between checks, it sleeps with Wi-Fi off. Give the board an entry in `devices.json` like any other board.

| Panel pin | Feather ESP32-S2 connection |
| --- | --- |
| VCC and GND | 3V and GND |
| DIN and CLK | MO and SCK |
| CS and DC | 10 and 9 |
| RST and BUSY | 6 and 5 |

Plug the battery into the Feather's JST connector. USB-C charges it.

Install the esp32 core as described in [Flash the board](#flash-the-board). Install **GxEPD2**, **Adafruit GFX Library**, and **Adafruit LC709203F** with the Arduino Library Manager. From the repository root, create the board settings.

```sh
SKETCH=final/voice-ink/firmware/receiver
cp -n "$SKETCH/secrets.example.h" "$SKETCH/secrets.h"
```

In `secrets.h`, set the Wi-Fi name and password, the server URL, and this board's `id` and `token`, as for the breadboard. `CHECK_EVERY_SECONDS` sets how long the board sleeps between checks. It defaults to 12 hours. For a demo, set it to `30` and upload again. After a failed check, the board retries within an hour.

The board turns off its USB port while it sleeps. To upload, hold **Boot**, press **Reset**, and release **Boot**. Then run these commands. Press **Reset** when the upload finishes.

```sh
arduino-cli board list
PORT=/dev/ttyACM0
arduino-cli compile --upload -p "$PORT" --fqbn esp32:esp32:adafruit_feather_esp32s2 "$SKETCH"
```

Before you hand the board over, send it one note from a peer. The board's first screen is then that note, not the invitation to hold a button. For example, for receiver `b`, run `npm run simulate -- --from a --say 'Hello from Ana'` in the server folder. The simulator needs `CARTESIA_API_KEY`. Press **Reset** on the receiver to check immediately.

Each successful check prints a line such as `b screen sleep 52000s` in the server terminal. If no line appears, check `WIFI_SSID`, `WIFI_PASSWORD`, `SERVER_URL`, `DEVICE_ID`, and `DEVICE_TOKEN` in `secrets.h`. A serial monitor also shows the battery voltage, the HTTP status, and the sleep time for each check. The USB port drops during sleep, so the monitor can miss the lines right after a wake.

The board reads the battery voltage from the Feather's MAX17048 or LC709203F gauge before Wi-Fi starts. Below 3.6 V, it draws a black `charge me!` sign in the bottom-right corner of the note. If the server is unreachable, the board still adds the sign to the last note it drew. After charging, the sign clears at the next check. To see the sign without draining the battery, set `CHARGE_BELOW_VOLTS` in `receiver.ino` to `5.0`, upload, and wait for one check.

When a note wraps to six or seven lines, the low-battery sign can hide the end of the last line. Depending on word length, even a note of about 30 words can wrap to six lines.

The receiver ignores `X-Sleep-Seconds`.

## Device protocol

All device routes start with `/api/devices/:id` and require `Authorization: Bearer <token>` for that ID. A frame body uses `application/octet-stream`. Every frame response includes `X-Sleep-Seconds`, a positive number of seconds until this board's next local wake.

| Method and path | Request | Response |
| --- | --- | --- |
| `GET /screen` | Daily timer wake or power-on | 200 and the latest incoming frame. |
| `POST /drafts` | Raw signed 16-bit little-endian mono PCM at 16 kHz. Use `application/octet-stream`. Chunked encoding is supported. Limit 512,000 bytes. | 201 and the confirmation frame with `X-Draft-Id`, or a notice frame with `X-Error`. No peer can see the draft. |
| `POST /drafts/:draftId/send` | Button press while a draft shows. No body. | 201 and the sender's frame with `X-Message-Id`. The note goes to every peer. 410 and a notice frame if the board has no draft with that ID. |
| `DELETE /drafts/:draftId` | Double press while a draft shows | 204. Redraw the screen from before the recording. |
| `GET /screen.png` | Operator preview | 200 and an `image/png` decoded from the same packed pixels as `/screen`. |
| `GET /messages` | Debug history | 200 and the last 20 messages between this board and its peers, oldest first. Each `to` field lists the recipient IDs. |

The public `GET /healthz` route returns `{"ok":true}`.

| Status | Code | Body |
| --- | --- | --- |
| 401 | `bad_token` | JSON |
| 404 | `unknown_device` | JSON |
| 413 | `too_large` | JSON |
| 415 | `unsupported_media_type` | JSON |
| 410 | `draft_expired` | Frame |
| 422 | `too_short`, `no_speech` | Frame |
| 502 | `stt_failed` | Frame |
| 500 | `internal` | JSON |

JSON errors have the shape `{"error":"bad_token"}`. Frames contain exactly 4,736 bytes. Rows run top to bottom with 37 bytes per row. The most significant bit is the leftmost pixel in each byte. A set bit draws black.

## Feather firmware integration

Use an ESP32 Feather, a 2.9-inch 296×128 e-ink display, an Adafruit ICS-43434 I2S microphone, a battery, a slide power switch, and a hold-to-talk button. Implement these rules in each board's firmware.

1. On power-up or a timer wake, connect to Wi-Fi and fetch `/screen` once. A wake within the hour before the scheduled time counts as that day's fetch, including a power-on. At a daylight-saving transition, a repeated wake time uses the first occurrence. A missing wake time moves forward by the size of the gap.
2. On button wake, light the Feather LED and start I2S before Wi-Fi. Record while held, for up to 15 seconds. Start the Wi-Fi connection during recording. A release under 0.3 seconds can return directly to sleep. Turn off the LED when recording ends.
3. Set I2S to 16 kHz with 32-bit slots. Ground the mic's L/R pin and read the left channel. Convert each sample with `(int16_t)(raw32 >> 16)` and send it little-endian. The server removes DC offset and amplifies quiet clips. If 16 kHz capture sounds poor, sample at 32 kHz and average each pair of samples before sending.
4. Buffer clips in PSRAM and POST them to `/drafts` once after release. A 15-second clip occupies 480,000 bytes. On a Feather without PSRAM, buffer the start while Wi-Fi connects and send the recording as one chunked upload. Finish the request on release. Use an HTTP timeout of at least 45 seconds.
5. For any frame response, including a 410, 422, or 502, check the media type and byte count. Set `setRotation(1)`, clear the display buffer to white, and call `drawBitmap(0, 0, buf, 296, 128, EPD_BLACK)`. Perform one full refresh.
6. Keep a copy of the last `/screen` or confirmed send frame. While a draft shows, stay awake. Count presses from the moment the draft starts drawing, including during the refresh. Once the button has been released for 0.5 seconds, POST `/drafts/:draftId/send` after one press, or DELETE the draft and redraw the copy after two. A repeated send returns 410 and does not duplicate the note.
7. Set the timer with `esp_sleep_enable_timer_wakeup((uint64_t)sleepSeconds * 1000000ULL)` and use the button as an `ext0` wake source. A send response schedules the next local wake even when it falls within the next hour. On network failure, a non-frame body, or an invalid timer header, keep the existing panel image and sleep for 3,600 seconds.
