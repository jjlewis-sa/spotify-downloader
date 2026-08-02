import textwrap
from pathlib import Path

PROJECT_ROOT = Path(__file__).parent
WEB_CAPTURE_DIR = PROJECT_ROOT / "web_capture"
BUNDLE_FILE = PROJECT_ROOT / "build_output" / "pybuild" / "bundle.py"

files = [
    ("config.py", PROJECT_ROOT / "config.py"),
    ("spotify_client.py", PROJECT_ROOT / "spotify_client.py"),
    ("server.py", WEB_CAPTURE_DIR / "server.py"),
]
parts = []
for name, src in files:
    if not src.exists():
        raise FileNotFoundError(f"Missing source file: {src}")
    content = src.read_text(encoding="utf-8")
    lines = content.splitlines()
    filtered = []
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("from config import") and name != "config.py":
            continue
        if stripped.startswith("from spotify_client import") and name != "spotify_client.py":
            continue
        if stripped == "from config import Config":
            continue
        if stripped == "from spotify_client import get_spotify_client, resolve_playlist":
            continue
        if stripped == "from spotify_client import _extract_playlist_id":
            continue
        filtered.append(line)
    parts.append(textwrap.dedent("\n".join(filtered)))

entry = textwrap.dedent("""
import sys
import traceback

try:
    import asyncio
    asyncio.run(main())
except Exception:
    traceback.print_exc()
    input("Press Enter to exit...")
""")

BUNDLE_FILE.parent.mkdir(parents=True, exist_ok=True)
BUNDLE_FILE.write_text("\n\n".join(parts) + "\n\n" + entry, encoding="utf-8")
print(f"Bundle written to: {BUNDLE_FILE}")
