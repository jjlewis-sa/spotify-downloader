import os
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent

load_dotenv()
dotenv_path = PROJECT_ROOT / "credentials.env"
if dotenv_path.exists():
    load_dotenv(dotenv_path)


class Config:
    SPOTIFY_CLIENT_ID = os.environ.get("SPOTIFY_CLIENT_ID", "")
    SPOTIFY_CLIENT_SECRET = os.environ.get("SPOTIFY_CLIENT_SECRET", "")
    SPOTIFY_REDIRECT_URI = os.environ.get("SPOTIFY_REDIRECT_URI", "http://127.0.0.1:8888/callback")
    OUTPUT_DIR = Path(os.environ.get("OUTPUT_DIR", "downloads"))
    MP3_BITRATE = os.environ.get("MP3_BITRATE", "192k")
    TMP_DIR = Path(os.environ.get("TMP_DIR", "tmp"))
    VERBOSE = os.environ.get("VERBOSE", "").lower() in ("1", "true", "yes")

    @classmethod
    def ensure_dirs(cls):
        cls.OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
        cls.TMP_DIR.mkdir(parents=True, exist_ok=True)