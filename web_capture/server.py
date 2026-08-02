import asyncio
import concurrent.futures
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import aiohttp
from aiohttp import web
from aiohttp import WSMsgType

from config import Config
import spotipy
from spotify_client import get_spotify_client, resolve_playlist
from spotify_client import _extract_playlist_id

HOST = "127.0.0.1"
PORT = 8765

current_track = None
output_dir = Path(Config.OUTPUT_DIR)
output_dir.mkdir(parents=True, exist_ok=True)

_ffmpeg_executor = concurrent.futures.ThreadPoolExecutor(max_workers=2)


def _run_convert_webm_to_mp3(webm_path, mp3_path):
    if webm_path.stat().st_size < 4096:
        print(f"WebM too small to be valid ({webm_path.stat().st_size} bytes)", file=sys.stderr)
        return False

    with open(webm_path, 'rb') as f:
        header = f.read(4)

    if header != b'\x1a\x45\xdf\xa3':
        print(f"WebM missing EBML header, got: {header.hex()}", file=sys.stderr)
        return False

    cmds = [
        [
            "ffmpeg",
            "-fflags", "+genpts+igndts",
            "-i", str(webm_path),
            "-codec:a", "libmp3lame",
            "-b:a", Config.MP3_BITRATE,
            "-ar", "44100",
            "-ac", "2",
            "-y",
            str(mp3_path),
        ],
        [
            "ffmpeg",
            "-f", "webm",
            "-i", str(webm_path),
            "-codec:a", "libmp3lame",
            "-b:a", Config.MP3_BITRATE,
            "-ar", "44100",
            "-ac", "2",
            "-y",
            str(mp3_path),
        ],
    ]
    for cmd in cmds:
        result = subprocess.run(cmd, capture_output=True, text=True)
        if result.returncode == 0:
            return True
        print(f"FFmpeg failed (rc={result.returncode}): {result.stderr[-300:]}", file=sys.stderr)
    return False


def _run_write_id3_tags(mp3_path, track_info):
    try:
        from mutagen.mp3 import MP3
        from mutagen.id3 import ID3, TIT2, TPE1, TALB, APIC

        try:
            audio = MP3(mp3_path)
        except Exception:
            return

        tags = ID3()
        tags.add(TIT2(encoding=3, text=track_info.get("name", "")))
        tags.add(TPE1(encoding=3, text=track_info.get("artists", "")))
        if track_info.get("album"):
            tags.add(TALB(encoding=3, text=track_info["album"]))
        if track_info.get("cover_url"):
            try:
                import urllib.request
                with urllib.request.urlopen(track_info["cover_url"]) as response:
                    cover_data = response.read()
                tags.add(APIC(
                    encoding=3,
                    mime="image/jpeg",
                    type=3,
                    desc="Cover",
                    data=cover_data,
                ))
            except Exception:
                pass

        audio.tags = tags
        audio.save()
    except ImportError:
        pass
    except Exception as e:
        if Config.VERBOSE:
            print(f"[diag] ID3 tag write failed: {e}", file=sys.stderr)


def _sanitize_filename(name):
    illegal = '<>:"/\\|?*'
    for ch in illegal:
        name = name.replace(ch, "_")
    return name.strip()


def _sanitize_track(track):
    if not isinstance(track, dict):
        return {}
    sanitized = {}
    for key, value in track.items():
        if isinstance(key, str) and isinstance(value, (str, int, float, bool, type(None))):
            sanitized[key] = value
        elif isinstance(key, str):
            sanitized[key] = str(value)
    return sanitized


def _safe_rename(src, dst):
    if not src.exists():
        return
    if dst.exists():
        dst.unlink(missing_ok=True)
    src.rename(dst)


def convert_webm_to_mp3(webm_path, mp3_path):
    return _run_convert_webm_to_mp3(webm_path, mp3_path)


def write_id3_tags(mp3_path, track_info):
    return _run_write_id3_tags(mp3_path, track_info)


async def convert_webm_to_mp3_async(webm_path, mp3_path):
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(_ffmpeg_executor, _run_convert_webm_to_mp3, webm_path, mp3_path)


async def write_id3_tags_async(mp3_path, track_info):
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(_ffmpeg_executor, _run_write_id3_tags, mp3_path, track_info)


async def finalize_recording(ws, webm_path, output_path, bytes_received, track_info=None):
    if not webm_path or not webm_path.exists() or not output_path:
        return

    original_webm_path = webm_path

    file_size = webm_path.stat().st_size
    print(f"[finalize] WebM file size: {file_size} bytes")

    if file_size < 1024:
        print(f"WebM file too small ({file_size} bytes), skipping", file=sys.stderr)
        webm_path.unlink(missing_ok=True)
        return

    with open(webm_path, 'rb') as f:
        header = f.read(4)
    print(f"[finalize] Header bytes: {header.hex()}")

    if header != b'\x1a\x45\xdf\xa3':
        print(f"WARNING: WebM missing EBML header, attempting repair...", file=sys.stderr)
        repair_path = webm_path.with_suffix('.webm.repair')
        try:
            with open(webm_path, 'rb') as src:
                data = src.read()
            idx = data.find(b'\x1a\x45\xdf\xa3')
            if idx >= 0:
                with open(repair_path, 'wb') as dst:
                    dst.write(data[idx:])
                print(f"[finalize] Repaired WebM by stripping {idx} leading bytes", file=sys.stderr)
                webm_path = repair_path
            else:
                print(f"[finalize] EBML header not found in file, keeping original for inspection", file=sys.stderr)
                debug_path = webm_path.with_suffix('.webm.debug')
                _safe_rename(webm_path, debug_path)
                print(f"[finalize] Saved debug copy to: {debug_path}", file=sys.stderr)
                return
        except Exception as e:
            print(f"[finalize] Repair failed: {e}", file=sys.stderr)
            return

    print(f"Converting to MP3 ({file_size} bytes, {bytes_received} bytes received)...")
    success = await convert_webm_to_mp3_async(webm_path, output_path)

    if webm_path.suffix == '.repair':
        webm_path.unlink(missing_ok=True)

    if success and output_path.exists():
        original_webm_path.unlink(missing_ok=True)
        size_kb = output_path.stat().st_size / 1024
        if size_kb < 10:
            print(f"Output file too small ({size_kb:.1f} KB), deleting partial recording", file=sys.stderr)
            output_path.unlink(missing_ok=True)
            try:
                await ws.send_str(json.dumps({
                    'type': 'error',
                    'message': 'Partial recording too small, discarded'
                }))
            except Exception as e:
                print(f"[send-error] {e}", file=sys.stderr)
            return
        if track_info:
            await write_id3_tags_async(output_path, track_info)
        print(f"Saved: {output_path} ({size_kb:.0f} KB)")
        try:
            await ws.send_str(json.dumps({
                'type': 'saved',
                'path': str(output_path),
                'size': f"{size_kb:.0f} KB"
            }))
        except Exception as e:
            print(f"[send-error] {e}", file=sys.stderr)
    else:
        track_name = track_info.get('name', 'unknown') if track_info else 'unknown'
        print(f"Conversion failed for: {track_name}", file=sys.stderr)
        try:
            await ws.send_str(json.dumps({
                'type': 'error',
                'message': f"Conversion failed for {track_name}"
            }))
        except Exception as e:
            print(f"[send-error] {e}", file=sys.stderr)


async def handle_connection(request):
    global current_track, output_path
    ws = web.WebSocketResponse()
    await ws.prepare(request)
    print(f"Client connected from {request.remote}")
    webm_path = None
    part_path = None
    part_file = None
    output_path = None
    bytes_received = 0

    try:
        async for msg in ws:
            if msg.type == WSMsgType.TEXT:
                try:
                    data = json.loads(msg.data)
                    msg_type = data.get("type")
                except json.JSONDecodeError:
                    continue

                if msg_type == "start":
                    if webm_path and part_path and part_path.exists():
                        if part_file:
                            part_file.close()
                            part_file = None
                        _safe_rename(part_path, webm_path)
                        print(f"[track-change] Finalizing previous track before starting new one")
                        asyncio.ensure_future(finalize_recording(ws, webm_path, output_path, bytes_received, current_track))

                    track = _sanitize_track(data.get("track", {}))
                    current_track = track
                    name = _sanitize_filename(track.get("name", "unknown"))
                    artists = _sanitize_filename(track.get("artists", "unknown"))
                    filename = f"{name} - {artists}"
                    output_path = output_dir / f"{filename}.mp3"
                    counter = 1
                    while output_path.exists():
                        stem = f"{name} - {artists} ({counter})"
                        output_path = output_dir / f"{stem}.mp3"
                        counter += 1

                    webm_path = output_dir / f"{filename}.webm"
                    part_path = output_dir / f"{filename}.webm.part"
                    if part_path.exists():
                        part_path.unlink()
                    part_file = open(part_path, "wb")
                    bytes_received = 0
                    print(f"Recording: {name} - {artists}")
                    try:
                        payload = json.dumps({
                            'type': 'started',
                            'track': track,
                            'filename': f"{filename}.mp3"
                        })
                        await ws.send_str(payload)
                    except Exception as e:
                        print(f"[send-error] {e}", file=sys.stderr)

                elif msg_type == "stop":
                    cancel = data.get("cancel", False)
                    if part_file:
                        part_file.close()
                        part_file = None
                    if cancel:
                        if part_path and part_path.exists():
                            part_path.unlink(missing_ok=True)
                        if webm_path and webm_path.exists():
                            webm_path.unlink(missing_ok=True)
                        if output_path and output_path.exists():
                            output_path.unlink(missing_ok=True)
                        print(f"[cancel] Deleted partial files for: {current_track.get('name', 'unknown') if current_track else 'unknown'}")
                        try:
                            await ws.send_str(json.dumps({ 'type': 'cancelled' }))
                        except Exception as e:
                            print(f"[send-error] {e}", file=sys.stderr)
                    else:
                        if part_path and part_path.exists():
                            _safe_rename(part_path, webm_path)

                        track_to_finalize = current_track
                        asyncio.ensure_future(finalize_recording(ws, webm_path, output_path, bytes_received, track_to_finalize))
                        try:
                            await ws.send_str(json.dumps({ 'type': 'stopped' }))
                        except Exception as e:
                            print(f"[send-error] {e}", file=sys.stderr)
                    webm_path = None
                    part_path = None
                    output_path = None
                    current_track = None
                    bytes_received = 0

            elif msg.type == WSMsgType.BINARY:
                chunk = msg.data
                if chunk and part_file:
                    try:
                        part_file.write(chunk)
                        part_file.flush()
                        bytes_received += len(chunk)
                    except Exception as e:
                        print(f"Write error: {e}", file=sys.stderr)

    except Exception as e:
        print(f"Connection error: {e}", file=sys.stderr)
        import traceback
        traceback.print_exc(file=sys.stderr)
    finally:
        if part_file:
            try:
                part_file.close()
            except Exception:
                pass
        if part_path and part_path.exists():
            if webm_path and webm_path.exists():
                webm_path.unlink(missing_ok=True)
            _safe_rename(part_path, webm_path)
        if webm_path:
            asyncio.ensure_future(finalize_recording(ws, webm_path, output_path, bytes_received, current_track))
            webm_path = None
            part_path = None
            output_path = None
            current_track = None
            bytes_received = 0

    return ws


def _parse_spotify_url(url):
    import re
    match = re.search(r'/(playlist|album|track|episode|show)/([A-Za-z0-9-]+)', url)
    if match:
        return {'type': match.group(1), 'id': match.group(2)}
    return None


async def handle_playlist_api(request):
    try:
        if request.method == 'POST':
            data = await request.json()
            url = data.get('url', '')
        else:
            url = request.query.get('url', '')
    except Exception:
        url = ''

    if not url:
        return web.json_response({'error': 'No URL provided'}, status=400)

    if not Config.SPOTIFY_CLIENT_ID or not Config.SPOTIFY_CLIENT_SECRET:
        return web.json_response({'error': 'Spotify API credentials not configured. Recording still works without them.'}, status=400)

    def fetch_tracks():
        sp = get_spotify_client()
        parsed = _parse_spotify_url(url)
        if not parsed:
            raise ValueError('Invalid Spotify URL: could not extract type and ID')

        tracks = []
        name = ''

        if parsed['type'] == 'playlist':
            result = resolve_playlist(sp, url)
            name = result.get('name', '')
            for track in result['tracks']:
                artists = track.get('artists', [])
                artist_str = ', '.join(artists) if isinstance(artists, list) else str(artists)
                tracks.append({
                    'name': track.get('name', ''),
                    'artists': artist_str,
                    'duration_ms': track.get('duration_ms', 0),
                })
        elif parsed['type'] == 'album':
            album = sp.album(parsed['id'])
            name = album.get('name', '')
            for item in album.get('tracks', {}).get('items', []):
                artists = [a['name'] for a in item.get('artists', [])]
                tracks.append({
                    'name': item.get('name', ''),
                    'artists': ', '.join(artists),
                    'duration_ms': item.get('duration_ms', 0),
                })
        elif parsed['type'] == 'track':
            track = sp.track(parsed['id'])
            name = track.get('name', '')
            artists = [a['name'] for a in track.get('artists', [])]
            tracks.append({
                'name': track.get('name', ''),
                'artists': ', '.join(artists),
                'duration_ms': track.get('duration_ms', 0),
            })

        return {'name': name, 'tracks': tracks}

    try:
        loop = asyncio.get_event_loop()
        result = await loop.run_in_executor(None, fetch_tracks)
        return web.json_response(result)
    except spotipy.exceptions.SpotifyException as e:
        error_msg = str(e)
        if e.http_status == 404:
            error_msg = (
                "Playlist not found. If this is a Spotify editorial playlist "
                "(ID starting with 37i9dQZF1), your app must be set to Live mode "
                "in the Spotify Developer Dashboard. Otherwise, the playlist may be "
                "region-restricted or private."
            )
        return web.json_response({'error': error_msg}, status=e.http_status)
    except RuntimeError as e:
        return web.json_response({'error': str(e)}, status=500)
    except ValueError as e:
        return web.json_response({'error': str(e)}, status=400)
    except Exception as e:
        return web.json_response({'error': str(e)}, status=500)


def _get_base_dir() -> Path:
    if getattr(sys, 'frozen', False):
        return Path(sys._MEIPASS)
    return Path(__file__).parent


async def handle_capture_page(request):
    capture_html = _get_base_dir() / "extension" / "capture.html"
    if not capture_html.exists():
        return web.Response(status=404, text="capture.html not found")
    return web.FileResponse(capture_html)


async def handle_static(request):
    filename = request.match_info['filename']
    file_path = _get_base_dir() / "extension" / filename
    if not file_path.exists():
        return web.Response(status=404, text="Not found")
    return web.FileResponse(file_path)


async def main():
    print(f"Spotify Stream Capture Server")
    print(f"Listening on ws://{HOST}:{PORT}")
    print(f"Output directory: {output_dir}")

    ffmpeg_path = shutil.which("ffmpeg")
    if ffmpeg_path:
        print(f"FFmpeg: {ffmpeg_path}")
    else:
        print(f"WARNING: ffmpeg not found. MP3 conversion will fail.", file=sys.stderr)
        print(f"  Place ffmpeg.exe in the same folder as this executable, or add it to PATH.", file=sys.stderr)

    if not Config.SPOTIFY_CLIENT_ID or not Config.SPOTIFY_CLIENT_SECRET:
        print(f"NOTE: Spotify credentials not set. Playlist fetching will be disabled.")
        print(f"  Recording and capture still work without credentials.")

    print(f"Load the Chrome extension and open Spotify Web Player")
    print(f"Press Ctrl+C to stop\n")

    app = web.Application()
    app.router.add_get('/ws', handle_connection)
    app.router.add_get('/capture', handle_capture_page)
    app.router.add_get('/static/{filename}', handle_static)
    app.router.add_route('POST', '/api/playlist', handle_playlist_api)
    app.router.add_route('GET', '/api/playlist', handle_playlist_api)

    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, HOST, PORT)
    await site.start()

    print(f"Server started, waiting for connections...")
    print(f"Capture page: http://{HOST}:{PORT}/capture")
    print(f"Playlist API: http://{HOST}:{PORT}/api/playlist")

    try:
        await asyncio.Future()
    except KeyboardInterrupt:
        print("\nShutting down server...")
    finally:
        await runner.cleanup()
        print("Server stopped.")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nShutting down...")
        sys.exit(0)
