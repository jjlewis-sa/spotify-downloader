# Spotify Stream Capture

Record Spotify playback through the Chrome browser and save tracks as MP3 files with full metadata and cover art.

## How it works

1. A local Python server receives audio chunks streamed from the Chrome extension via WebSocket.
2. The Chrome extension captures the Spotify Web Player tab's audio using `tabCapture`.
3. The server stitches the chunks into a WebM file, converts it to MP3 with ffmpeg, and embeds ID3 tags.

## Prerequisites

- Python 3.9+
- ffmpeg (must be available on `PATH`)
- Chrome or Chromium
- A Spotify account

## Setup

1. Install Python dependencies:

```bash
pip install -r requirements.txt
```

2. Install the Chrome extension:
   - Open `chrome://extensions/`
   - Enable **Developer mode**
   - Click **Load unpacked** and select the `web_capture/extension` folder

3. Start the server:

```bash
python web_capture/server.py
```

4. Open the capture page:

```
http://localhost:8765/capture
```

## Usage

1. Open Spotify Web Player in a Chrome tab and log in.
2. In the capture page, paste a playlist or album URL and click **Get Track List**.
3. Click **Start** to begin recording the current track.
4. With **Auto-record** enabled, the extension will automatically start recording each new track as Spotify advances.
5. Click **Stop** to finish the current recording and save it as MP3.

### Buttons

- **Start** — begins recording the currently playing track
- **Stop** — stops recording and finalizes the file (or deletes it if cancelled)
- **Refresh Track** — refreshes the now-playing info from Spotify
- **Reload Spotify** — reloads the Spotify tab and re-injects the content script

### Auto-record

Auto-record is enabled by default. When a track changes in Spotify, the extension:
1. Pauses playback
2. Finalizes the current recording
3. Resumes playback on the new track
4. Starts recording the new track

## Output

Recordings are saved to the `downloads/` directory as MP3 files with embedded ID3 tags:
- Title
- Artist
- Album
- Cover art

## Project Structure

```
.
├── web_capture/
│   ├── server.py              # WebSocket server + MP3 conversion
│   ├── config.py              # Spotify API credentials + settings
│   ├── spotify_client.py      # Spotify Web API client
│   ├── extension/
│   │   ├── manifest.json      # Chrome extension manifest
│   │   ├── background.js      # Extension background script
│   │   ├── content.js         # Spotify page content script
│   │   ├── capture.js         # Capture page logic
│   │   ├── capture.html       # Capture page UI
│   │   ├── popup.html         # Extension popup UI
│   │   └── popup.js           # Extension popup logic
│   └── recordings/            # Temporary WebM recordings
├── downloads/                 # Final MP3 output
├── requirements.txt           # Python dependencies
└── README.md
```

## Configuration

Edit `web_capture/config.py` to change the output directory, MP3 bitrate, or Spotify API credentials.

## Building the Windows executable

1. Install build dependencies:

```bash
pip install -r requirements-build.txt
```

2. Run the build script:

```bash
python build.py
```

3. The executable will be created at:

```
dist/SpotifyStreamCapture.exe
```

4. Place your `credentials.env` file next to the executable (or in the same folder) so the app can read your Spotify API credentials.

## Chrome Extension Setup

1. Run `SpotifyStreamCapture.exe` (or `run.bat`)
2. Open `http://localhost:8765/capture`
3. To install the Chrome extension, run:

```
powershell -ExecutionPolicy Bypass -File install-extension.ps1
```

This will close Chrome if it's running and relaunch it with the extension loaded.

## Troubleshooting

- **"Could not establish connection. Receiving end does not exist."**
  - Make sure the Chrome extension is loaded and the Spotify tab is on `open.spotify.com`
  - Click **Reload Spotify** to re-inject the content script

- **"Capture busy" / "Cannot capture a tab with an active stream"**
  - Close any other tabs that might be capturing audio
  - Restart the capture session

- **No audio in recording**
  - Make sure Spotify is actually playing audio (not paused)
  - Check that the capture tab has focus and the audio isn't muted

- **ffmpeg not found**
  - Make sure `ffmpeg.exe` is in the same folder as `SpotifyStreamCapture.exe`
  - Or add ffmpeg to your system PATH

## License

MIT
