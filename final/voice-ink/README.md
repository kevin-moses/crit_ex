# Voice ink

Hold the button on one Feather to leave a voice note for the other. The Express server transcribes the clip with the configured speech-to-text model and renders a 296×128 monochrome bitmap in JavaScript. Both boards use the same hardware and protocol.

| When | What appears on the board |
| --- | --- |
| Daily wake or power-on | The newest note from the other person, for example `Ben: On my way`, with ASCII art if it fits. Before the first note, an invitation to hold the button. |
| Successful send | Your own note, exactly as the other board will display it. It stays until the next wake or send. |
| Failed send with a frame | A retry notice. The next daily wake restores the other person's note. |

If two notes arrive between wakes, the next wake shows the newer one. The history endpoint retains both.

## Run the server

Install Node.js 24 or later. From the repository root, run the following commands.

```sh
cd final/voice-ink/server
npm ci
cp devices.example.json devices.json
cp .env.example .env
```

In `devices.json`, give each board a different random bearer token. Set the names, pairing, local wake times, and time zones. Put the API key for your `STT_MODEL` in `.env`. Then run `npm start`. Visit `http://localhost:3000/healthz` to check the service. For boards on separate Wi-Fi networks, point both at the same reachable HTTPS origin and terminate TLS in front of Express. Keep the API key on the server.

Run one server process per data directory. It appends notes and their art to `messages.jsonl`. Keep this directory across restarts. The server sends normalized audio to the provider selected by `STT_MODEL` and stores the transcript. Each successful send logs up to the first 40 transcript characters.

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
| `ART_DIR` | `assets/ascii` |
| `CARTESIA_VOICE_ID` | Simulator voice for `--say`. Defaults to `db6b0ed5-d5d3-463d-ae85-518a07d3c2b4`. |

The device file has a top-level `devices` array. Each entry has these fields.

| Field | Example | Rule |
| --- | --- | --- |
| `id` | `a` | Unique, 1–32 lowercase letters, digits, or hyphens. |
| `name` | `Ana` | Display prefix, 1–16 characters. |
| `peer` | `b` | The other board's ID. Its entry points back to this ID. |
| `token` | Generate per board | At least 16 characters. Send this value in the bearer header. |
| `wakeAt` | `07:00` | Local 24-hour time in HH:MM format. |
| `timeZone` | `Europe/London` | IANA time zone for this board's wake. |

### Preview and simulate

Use `npm run preview` to render example screens into `out/preview-*.png`. To exercise both directions against the running server, open another terminal in `final/voice-ink/server`.

```sh
npm run simulate -- --from a --say 'I miss you'
npm run simulate -- --from b --say 'On my way'
```

The simulator synthesizes audio with Cartesia. To supply a microphone capture, replace `--say 'I miss you'` with `--pcm recording.pcm`. Add `--server https://your-host` for a remote server. The simulator saves the sender's response in `out/<from>-after-send.png` and the peer's screen in `out/<peer>.png`. It compares their bytes after each successful send and prints the stored transcript and art name.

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
arduino-cli core install esp32:esp32@3.1.3 --additional-urls "$INDEX"
arduino-cli board list
```

Set the Wi-Fi name, password, and receiver URL in `secrets.h`. Set `PORT` below to the board's UART port from the list.

```sh
PORT=/dev/ttyUSB0
arduino-cli compile --upload -p "$PORT" --fqbn esp32:esp32:esp32s3:PSRAM=opi,FlashSize=16M "$SKETCH"
arduino-cli monitor -p "$PORT" -c baudrate=115200
```

In Arduino IDE, use **ESP32S3 Dev Module**, **OPI PSRAM**, **16MB** flash, and **Disabled** for USB CDC On Boot.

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

## Device protocol

All device routes start with `/api/devices/:id` and require `Authorization: Bearer <token>` for that ID. A frame body uses `application/octet-stream`. Every frame response includes `X-Sleep-Seconds`, a positive number of seconds until this board's next local wake.

| Method and path | Request | Response |
| --- | --- | --- |
| `GET /screen` | Daily timer wake or power-on | 200 and the latest incoming frame. |
| `POST /messages` | Raw signed 16-bit little-endian mono PCM at 16 kHz. Use `application/octet-stream`. Chunked encoding is supported. Limit 512,000 bytes. | 201 and the sender's frame with `X-Message-Id`, or a notice frame with `X-Error`. |
| `GET /screen.png` | Operator preview | 200 and an `image/png` decoded from the peer note's packed pixels. |
| `GET /messages` | Debug history | 200 and the last 20 messages in both directions, oldest first, with attachments. |

The public `GET /healthz` route returns `{"ok":true}`.

| Status | Code | Body |
| --- | --- | --- |
| 401 | `bad_token` | JSON |
| 404 | `unknown_device` | JSON |
| 413 | `too_large` | JSON |
| 415 | `unsupported_media_type` | JSON |
| 422 | `too_short`, `no_speech` | Frame |
| 502 | `stt_failed` | Frame |
| 500 | `internal` | JSON |

JSON errors have the shape `{"error":"bad_token"}`. Frames contain exactly 4,736 bytes. Rows run top to bottom with 37 bytes per row. The most significant bit is the leftmost pixel in each byte. A set bit draws black.

## Feather firmware integration

Use an ESP32 Feather, a 2.9-inch 296×128 e-ink display, an Adafruit ICS-43434 I2S microphone, a battery, a slide power switch, and a hold-to-talk button. Implement these rules in each board's firmware.

1. On power-up or a timer wake, connect to Wi-Fi and fetch `/screen` once. A wake within the hour before the scheduled time counts as that day's fetch, including a power-on. At a daylight-saving transition, a repeated wake time uses the first occurrence. A missing wake time moves forward by the size of the gap.
2. On button wake, light the Feather LED and start I2S before Wi-Fi. Record while held, for up to 15 seconds. Start the Wi-Fi connection during recording. A release under 0.3 seconds can return directly to sleep. Turn off the LED when recording ends.
3. Set I2S to 16 kHz with 32-bit slots. Ground the mic's L/R pin and read the left channel. Convert each sample with `(int16_t)(raw32 >> 16)` and send it little-endian. The server removes DC offset and amplifies quiet clips. If 16 kHz capture sounds poor, sample at 32 kHz and average each pair of samples before sending.
4. Buffer clips in PSRAM and POST once after release. A 15-second clip occupies 480,000 bytes. On a Feather without PSRAM, buffer the start while Wi-Fi connects and send the recording as one chunked upload. Finish the request on release. Use an HTTP timeout of at least 45 seconds. A repeated POST can duplicate a note.
5. For any frame response, including a 422 or 502, check the media type and byte count. Set `setRotation(1)`, clear the display buffer to white, and call `drawBitmap(0, 0, buf, 296, 128, EPD_BLACK)`. Perform one full refresh.
6. Set the timer with `esp_sleep_enable_timer_wakeup((uint64_t)sleepSeconds * 1000000ULL)` and use the button as an `ext0` wake source. A send response schedules the next local wake even when it falls within the next hour. On network failure, a non-frame body, or an invalid timer header, keep the existing panel image and sleep for 3,600 seconds.

## Add art

Create a file such as `assets/ascii/wave.txt` with the following contents.

```text
keywords: wave, hello
 o/
 /|
 / \
```

Use 1–32 lowercase letters, digits, or hyphens for the filename stem. Use English letters for each comma-separated keyword. Art may contain 1–8 lines of up to 16 printable ASCII characters each. Leading spaces affect the picture. The next send reads the folder again. Earlier notes keep a copy of their original art.

Selection uses the first matching word in the transcript. If several files match that word, the first filename in alphabetical order wins. For example, “Good morning, I miss you” selects the sun for “morning”, while “I miss you” selects the heart. Files with an empty `keywords:` line form the fallback pool. The message ID picks a repeatable fallback.

The renderer tries 20, 16, and 14 px text with 28, 21, and 14 px art. A picture appears when the complete note fits beside it without splitting a word. Longer notes use the full panel width. If seven lines at 14 px cannot hold the note, the last line ends with an ellipsis. The history endpoint retains the full transcript.

### Add another attachment kind

1. Extend the `Attachment` union in `src/domain.ts` with a unique `kind`, a `name`, and the data needed to reproduce the asset.
2. Implement `AttachmentRenderer<YourAttachment>`. Its async `layout` method returns blocks largest first. Each block specifies its measured width and height and a `draw(ctx, x, y)` method.
3. Register the renderer under its kind in `src/render/registry.ts`. TypeScript checks that every kind has a renderer.
4. Have an `ArtPicker` produce the attachment at send time. Keep its content stable after storage. The frame renderer tries the blocks in order and draws one that fits.
