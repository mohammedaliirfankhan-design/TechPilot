import tempfile
import time
from pathlib import Path

from techpilot_agent.network import file_activity as fa

print("Watched folders :", fa._watched_folders())
print("Browser roots   :", {k: v.is_dir() for k, v in fa._browser_roots().items()})
print("Volume C:       :", fa._volume_info("C:\\"))

collector = fa.FileActivityCollector(Path(tempfile.mkdtemp()))
collector._state["scan_floor"] = time.time() - 30 * 86400   # look back 30 days

print("USB drives now  :", collector._current_usb_drives())

count = collector.poll()
print(f"\nEvents found: {count}")

for event in collector._state["pending"][:15]:
    print(
        event["event_type"],
        "|", event.get("file_name") or event.get("drive_letter"),
        "|", event.get("source_domain"),
        "|", event.get("download_state") or event.get("zone_id"),
        "|", "hashed" if event.get("sha256") else "no hash",
    )