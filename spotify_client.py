import logging
import sys

import spotipy
from spotipy.oauth2 import SpotifyOAuth

from config import Config

logging.getLogger("spotipy").setLevel(logging.WARNING)
logging.getLogger("requests").setLevel(logging.WARNING)


def _log(msg):
    if Config.VERBOSE:
        print(f"[diag] {msg}", file=sys.stderr)


def _log_token_info(auth_manager):
    try:
        token = auth_manager.get_access_token()
    except Exception:
        _log("Token info unavailable (auth not yet complete)")
        return
    if isinstance(token, dict):
        scope_str = token.get("scope", "")
        expires_at = token.get("expires_at", 0)
        _log(f"Token scopes: {scope_str}")
        _log(f"Token expires_at: {expires_at}")
    elif token:
        _log(f"Token type: {type(token).__name__}")
    else:
        _log("Token info unavailable (auth not yet complete)")


def _extract_playlist_id(url):
    if "/playlist/" in url:
        return url.split("/playlist/")[-1].split("?")[0]
    return url.strip("/").split("/")[-1]


def get_spotify_client():
    Config.TMP_DIR.mkdir(parents=True, exist_ok=True)

    if not Config.SPOTIFY_CLIENT_ID or not Config.SPOTIFY_CLIENT_SECRET:
        raise RuntimeError(
            "SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET must be set "
            "in environment variables or a .env file."
        )
    _log(f"Connecting to Spotify (redirect: {Config.SPOTIFY_REDIRECT_URI})")
    auth_manager = SpotifyOAuth(
        client_id=Config.SPOTIFY_CLIENT_ID,
        client_secret=Config.SPOTIFY_CLIENT_SECRET,
        redirect_uri=Config.SPOTIFY_REDIRECT_URI,
        scope="user-read-private user-read-email playlist-read-private",
        cache_path=Config.TMP_DIR / ".spotify_cache",
    )
    try:
        _log_token_info(auth_manager)
    except Exception as e:
        _log(f"Token info unavailable (auth not yet complete): {e}")
    return spotipy.Spotify(auth_manager=auth_manager)


def resolve_track(sp, query):
    _log(f"Searching for track: {query}")
    results = sp.search(q=query, type="track", limit=1, market="from_token")
    items = results.get("tracks", {}).get("items", [])
    if not items:
        return None
    track = items[0]
    return {
        "name": track["name"],
        "artists": [a["name"] for a in track["artists"]],
        "album": track["album"]["name"],
        "duration_ms": track["duration_ms"],
        "youtube_query": f"{track['name']} {' '.join(a['name'] for a in track['artists'])}",
    }


def _is_liked_songs(album_name):
    if album_name is None:
        return False
    return "liked songs" in album_name.lower()


def resolve_playlist(sp, playlist_url):
    playlist_id = _extract_playlist_id(playlist_url)
    _log(f"Playlist ID resolved: {playlist_id}")
    _log(f"Playlist URL: {playlist_url}")
    album = None
    for market in ("from_token", None, "US"):
        try:
            album = sp.playlist(playlist_id, market=market)
            break
        except spotipy.exceptions.SpotifyException as e:
            if e.http_status == 404:
                _log(f"Playlist 404 with market={market}, trying next...")
                continue
            raise
    if album is None:
        _log("Direct playlist fetch failed, trying user playlists fallback...")
        user_playlists = sp.current_user_playlists()
        for p in user_playlists.get("items", []):
            if p["id"] == playlist_id:
                album = p
                break
    if album is None:
        is_editorial = playlist_id.startswith("37i9dQZF1")
        msg = "Playlist not found and not in your library."
        if is_editorial:
            msg += (
                " Spotify editorial playlists (IDs starting with 37i9dQZF1) "
                "require the app to be set to Live mode in the Spotify Developer Dashboard."
            )
        msg += (
            " The playlist may be region-restricted, private, or you may not have access."
        )
        raise spotipy.exceptions.SpotifyException(
            404, -1, msg,
        )
    _log(f"Playlist name: {album.get('name', 'unknown')}")
    is_liked = _is_liked_songs(album.get("name"))
    tracks = []
    if is_liked:
        _log("Detected Liked Songs — using saved_tracks endpoint")
        offset = 0
        while True:
            _log(f"Fetching saved tracks at offset {offset}...")
            batch = sp.current_user_saved_tracks(limit=50, offset=offset)
            items = batch.get("items", [])
            if not items:
                break
            for item in items:
                track = item.get("track")
                if not track:
                    continue
                tracks.append(
                    {
                        "name": track["name"],
                        "artists": [a["name"] for a in track["artists"]],
                        "album": track["album"]["name"],
                        "duration_ms": track["duration_ms"],
                        "youtube_query": f"{track['name']} {' '.join(a['name'] for a in track['artists'])}",
                    }
                )
            if len(items) < 50:
                break
            offset += 50
    else:
        offset = 0
        while True:
            _log(f"Fetching playlist tracks at offset {offset}...")
            batch = sp.playlist_tracks(playlist_id, offset=offset, limit=100)
            items = batch.get("items", [])
            if not items:
                break
            for item in items:
                track = item.get("track")
                if not track:
                    continue
                tracks.append(
                    {
                        "name": track["name"],
                        "artists": [a["name"] for a in track["artists"]],
                        "album": track["album"]["name"],
                        "duration_ms": track["duration_ms"],
                        "youtube_query": f"{track['name']} {' '.join(a['name'] for a in track['artists'])}",
                    }
                )
            if len(items) < 100:
                break
            offset += 100
    _log(f"Total tracks resolved: {len(tracks)}")
    return {"name": album["name"], "tracks": tracks}