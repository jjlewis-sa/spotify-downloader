# Spotify Stream Capture

Record Spotify playback through the Chrome browser and save tracks as MP3 files with full metadata and cover art.

## How it works

1. A local Python server receives audio chunks streamed from the Chrome extension via WebSocket.
2. The Chrome extension captures the Spotify Web Player tab's audio using `tabCapture`.
3. The server stitches the chunks into a WebM file, converts it to MP3 with ffmpeg, and embeds ID3 tags.

## Prerequisites

- Python 3.9+
- ffmpeg (download and extract to the project root, or add to `PATH`)
- Chrome or Chromium
- A Spotify account

## Setup

### Quick Start (Pre-compiled)

If you don't want to install Python and pip, download the pre-compiled zip:

1. Download [SpotifyStreamCapture.zip](https://github.com/jjlewis-sa/spotify-downloader/releases/latest) from the Releases page
2. Extract the archive to a folder
3. Run `SpotifyStreamCapture.exe` or `run.bat`
4. Install the Chrome extension by running `install-extension.ps1` or manually loading it in Chrome extensions page.Choose Load Unpacked and select chrome-extension folder.

> **Note:** `ffmpeg.exe` is included in the zip. No additional setup is needed.

### Building from Source

If you want to build from source:

1. Download ffmpeg:
   - Go to [https://ffmpeg.org/download.html](https://ffmpeg.org/download.html)
   - Download the Windows build (e.g., `ffmpeg-release-essentials.zip` or `ffmpeg-release-gpl.zip`)
   - Extract the archive and copy `ffmpeg.exe` to the project root folder

2. Install Python dependencies:

```bash
pip install -r requirements.txt
```

3. Install the Chrome extension:
   - Open `chrome://extensions/`
   - Enable **Developer mode**
   - Click **Load unpacked** and select the `web_capture/extension` folder

4. Build the Windows executable:

```cmd
build.bat
```

5. Run the server:

```cmd
run.bat
```

## Usage

1. Open Spotify Web Player in a Chrome tab and log in.
2. In the capture page, paste a playlist or album URL and click **Get Track List**.
3. In Spotify, queue the playlist starting from the beginning (pause at the first track).
4. Click **Start** to begin recording the current track.
5. With **Auto-record** enabled, the extension will automatically start recording each new track as Spotify advances.
6. Click **Stop** to finish the current recording and save it as MP3.

> **Tip:** Queue your playlist in Spotify and pause at the first track before clicking **Start** in the capture page. This ensures recordings begin at the right track.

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
├── main.py                    # Entry point — runs the WebSocket server
├── config.py                  # Configuration (Spotify credentials, paths, bitrate)
├── spotify_client.py          # Spotify Web API client (playlist/track resolution)
├── server.py                  # (inside web_capture/) WebSocket server + MP3 conversion
├── web_capture/
│   ├── server.py              # WebSocket server + MP3 conversion
│   ├── extension/
│   │   ├── manifest.json      # Chrome extension manifest
│   │   ├── background.js      # Extension background script
│   │   ├── content.js         # Spotify page content script
│   │   ├── capture.js         # Capture page logic
│   │   ├── capture.html       # Capture page UI
│   │   ├── popup.html         # Extension popup UI
│   │   ├── popup.js           # Extension popup logic
│   │   └── *.png              # Extension icons
│   └── recordings/            # Temporary WebM recordings
├── downloads/                 # Final MP3 output
├── build_output/              # Build output directory (gitignored)
├── build.bat                  # Windows build script (one-click)
├── build.py                   # Alternative PyInstaller build script
├── merge_bundle.py            # Merges source files into a single bundle for PyInstaller
├── hook-encodings.py          # PyInstaller hook for encodings module
├── run.bat                    # Run the built executable with a menu
├── install-extension.ps1      # PowerShell script to install the Chrome extension
├── credentials.env            # Spotify API credentials (not committed)
├── requirements.txt           # Python runtime dependencies
├── requirements-build.txt     # Python build dependencies
├── .gitignore                 # Git ignore rules
└── README.md
```

## Configuration

Edit `config.py` or set environment variables / create a `credentials.env` file:

| Variable | Description | Default |
|---|---|---|
| `SPOTIFY_CLIENT_ID` | Spotify API client ID | *(empty)* |
| `SPOTIFY_CLIENT_SECRET` | Spotify API client secret | *(empty)* |
| `SPOTIFY_REDIRECT_URI` | OAuth redirect URI | `http://127.0.0.1:8888/callback` |
| `OUTPUT_DIR` | Directory for saved MP3s | `downloads` |
| `MP3_BITRATE` | MP3 encoding bitrate | `192k` |
| `TMP_DIR` | Temporary directory for recordings | `tmp` |
| `VERBOSE` | Enable diagnostic logging | `false` |

Create a `credentials.env` file in the project root:

```
SPOTIFY_CLIENT_ID=your_client_id
SPOTIFY_CLIENT_SECRET=your_client_secret
SPOTIFY_REDIRECT_URI=http://127.0.0.1:8888/callback
```

> **Note:** Recording and capture work without Spotify credentials. Credentials are only needed for fetching playlist/album/track metadata from the Spotify Web API.

## Building the Windows executable

### Option 1: Using `build.bat` (recommended)

Make sure `ffmpeg.exe` is in the project root folder, then run:

```cmd
build.bat
```

This will:
1. Install build dependencies
2. Build the Chrome extension into `build_output/chrome-extension/`
3. Copy `ffmpeg.exe` into the build output
4. Merge source files into a single bundle
5. Run PyInstaller to create the executable
6. Assemble everything into `build_output/SpotifyStreamCapture/`

### Option 2: Using `build.py`

```bash
pip install -r requirements-build.txt
python build.py
```

The executable will be created at:

```
dist/SpotifyStreamCapture.exe
```

### Option 3: Using `run.bat`

After building, use `run.bat` to launch the server with a simple menu:
1. Start server
2. Install Chrome extension
3. Exit

## Chrome Extension Setup

1. Install the Chrome extension:
   - Open `chrome://extensions/`
   - Enable **Developer mode**
   - Click **Load unpacked** and select the `chrome-extension` folder inside the build output
   - Or run the install script:

   ```powershell
   powershell -ExecutionPolicy Bypass -File install-extension.ps1
   ```

2. Run `SpotifyStreamCapture.exe` (or `run.bat`)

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
  - Download ffmpeg from [https://ffmpeg.org/download.html](https://ffmpeg.org/download.html)
  - Extract the archive and copy `ffmpeg.exe` to the project root folder
  - Or add ffmpeg to your system `PATH`

- **Build fails with missing modules**
  - Ensure all dependencies are installed: `pip install -r requirements.txt` and `pip install -r requirements-build.txt`

## Dependencies

| Package | Purpose |
|---|---|
| `spotipy` | Spotify Web API client |
| `yt-dlp` | YouTube download backend (if used) |
| `python-dotenv` | Environment variable loading from `.env` / `credentials.env` |
| `sounddevice` | Audio capture |
| `aiohttp` | Async HTTP/WebSocket server |
| `mutagen` | MP3 ID3 tag embedding |
| `numpy` | Numerical operations (sounddevice dependency) |
| `charset-normalizer` | Character encoding detection |

## License

MIT
```

Now let me fix the ffmpeg.exe git tracking issue and commit everything.
<tool_call>todowrite
<arg_key>todos</arg_key>
<arg_value>[{"content": "Update README.md with accurate project structure and GitHub-friendly content", "priority": "high", "status": "completed"}, {"content": "Add ffmpeg.exe to .gitignore and remove from git tracking", "priority": "high", "status": "in_progress"}, {"content": "Commit changes and push to GitHub", "priority": "high", "status": "pending"}]