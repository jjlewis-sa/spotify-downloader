import shutil
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
BUILD_DIR = PROJECT_ROOT / "build"
DIST_DIR = PROJECT_ROOT / "dist"
WEB_CAPTURE_DIR = PROJECT_ROOT / "web_capture"
EXTENSION_DIR = WEB_CAPTURE_DIR / "extension"

ENTRY_POINT = BUILD_DIR / "spotify-server.py"
SPEC_FILE = BUILD_DIR / "spotify-server.spec"


def clean_build():
    for d in [BUILD_DIR, DIST_DIR]:
        if d.exists():
            shutil.rmtree(d)
        d.mkdir(parents=True, exist_ok=True)


def copy_sources():
    # Core server files
    for name in ["server.py", "config.py", "spotify_client.py"]:
        src = PROJECT_ROOT / name
        if not src.exists():
            raise FileNotFoundError(f"Missing source file: {src}")
        shutil.copy2(src, BUILD_DIR / name)

    # Extension files (bundled into the exe so it can serve the capture page)
    build_extension = BUILD_DIR / "extension"
    build_extension.mkdir(exist_ok=True)
    for f in EXTENSION_DIR.iterdir():
        if f.is_file():
            shutil.copy2(f, build_extension / f.name)

    # Requirements so the exe can install them if needed
    shutil.copy2(PROJECT_ROOT / "requirements.txt", BUILD_DIR / "requirements.txt")


def create_entry_point():
    # Wrapper that ensures the bundled modules are importable
    code = """
import sys
from pathlib import Path

# PyInstaller bundles into a temp folder; make sure our modules are importable
if getattr(sys, 'frozen', False):
    bundle_dir = Path(sys.executable).parent
    sys.path.insert(0, str(bundle_dir))

from server import main
if __name__ == '__main__':
    import asyncio
    asyncio.run(main())
"""
    ENTRY_POINT.write_text(code, encoding="utf-8")


def run_pyinstaller():
    cmd = [
        sys.executable, "-m", "PyInstaller",
        "--name", "SpotifyStreamCapture",
        "--onefile",
        "--console",
        "--distpath", str(DIST_DIR),
        "--workpath", str(BUILD_DIR / "pyinstaller"),
        "--specpath", str(BUILD_DIR),
        "--add-data", f"{BUILD_DIR / 'extension'};extension",
        "--add-data", f"{BUILD_DIR / 'requirements.txt'};.",
        "--hidden-import", "aiohttp",
        "--hidden-import", "spotipy",
        "--hidden-import", "mutagen",
        str(ENTRY_POINT),
    ]
    print("Running PyInstaller...")
    print(" ".join(cmd))
    result = subprocess.run(cmd, cwd=BUILD_DIR)
    if result.returncode != 0:
        raise RuntimeError(f"PyInstaller failed with exit code {result.returncode}")


def main():
    print("Building Spotify Stream Capture for Windows...")
    clean_build()
    copy_sources()
    create_entry_point()
    run_pyinstaller()
    print(f"\nBuild complete. Executable is in: {DIST_DIR / 'SpotifyStreamCapture.exe'}")


if __name__ == "__main__":
    main()
