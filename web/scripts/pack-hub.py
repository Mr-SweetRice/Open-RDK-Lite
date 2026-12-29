"""Build the ESP32 hub partition from the Vite single-file bundle."""
import gzip
from pathlib import Path

dist = Path(__file__).resolve().parents[1] / "dist"
payload = gzip.compress((dist / "index.html").read_bytes(), compresslevel=6, mtime=0)
image = len(payload).to_bytes(4, "little") + payload
if len(image) > 0x400000:
    raise SystemExit("O Hub excede a partição de 4 MiB.")
(dist / "hub.bin").write_bytes(image)
