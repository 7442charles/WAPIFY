import os
import random
import time
from datetime import datetime, timedelta
from pathlib import Path
import requests


def load_local_env() -> None:
    env_path = Path(__file__).with_name(".env")
    if not env_path.is_file():
        return

    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if key and key not in os.environ:
            os.environ[key] = value


load_local_env()

# --- Configuration variables ---
URL = os.getenv("WAPIFY_URL", "https://wapify.chedcodes.com/api/v2/messages")
API_KEY = os.getenv("WAPIFY_API_KEY")
TO_NUMBER = os.getenv("WAPIFY_TO_NUMBER", "+254759418593")

MESSAGES_PER_HOUR = 2
FIRST_SEND_MAX_SECONDS = 120  # First message fires within 2 minutes of launch
MIN_GAP_SECONDS = 120
SIGNATURE = "wapify-ke"

TEST_MESSAGES = [
    "Running an automated delivery check on wapify.chedcodes.com and chedcodes.com.",
    "Quick webhook and queue verification test for wapify.chedcodes.com (chedcodes.com).",
    "Checking WhatsApp Web JS message throughput across wapify.chedcodes.com and chedcodes.com.",
    "Scheduled health-check ping for the wapify.chedcodes.com integration on chedcodes.com.",
    "Verifying API v2 text dispatch latency for wapify.chedcodes.com / chedcodes.com.",
]


def build_message() -> str:
    body = random.choice(TEST_MESSAGES)
    return f"{body}\n\n— {SIGNATURE}"


def send_message(url: str, api_key: str, to_number: str, text: str) -> requests.Response:
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    payload = {
        "to": to_number,
        "type": "text",
        "text": text,
    }
    return requests.post(url, json=payload, headers=headers, timeout=30)


def pick_hourly_send_offsets(
    count: int = 2,
    first_max_seconds: int = FIRST_SEND_MAX_SECONDS,
    min_gap_seconds: int = MIN_GAP_SECONDS,
    is_first_hour: bool = False,
) -> list[float]:
    """
    Pick `count` random offsets (in seconds) within a 3600s window.
    On the first hour after launch, offset 0 is forced into [0, first_max_seconds].
    """
    window = 3600
    while True:
        if is_first_hour:
            first = random.uniform(0, first_max_seconds)
            rest = [random.uniform(0, window - 1) for _ in range(count - 1)]
            offsets = sorted([first, *rest])
        else:
            offsets = sorted(random.uniform(0, window - 1) for _ in range(count))

        if all(offsets[i] - offsets[i - 1] >= min_gap_seconds for i in range(1, len(offsets))):
            return offsets


def run_scheduler(url: str, api_key: str, to_number: str) -> None:
    print(f"Starting scheduler -> {to_number} via {url} ({MESSAGES_PER_HOUR}/hr)")
    first_hour = True

    while True:
        window_start = datetime.now()
        offsets = pick_hourly_send_offsets(
            count=MESSAGES_PER_HOUR,
            is_first_hour=first_hour,
        )
        first_hour = False

        scheduled_times = [window_start + timedelta(seconds=s) for s in offsets]
        print("Scheduled sends this window:", [t.strftime("%H:%M:%S") for t in scheduled_times])

        for target_time in scheduled_times:
            now = datetime.now()
            if target_time > now:
                time.sleep((target_time - now).total_seconds())

            text = build_message()
            try:
                resp = send_message(url, api_key, to_number, text)
                print(f"[{datetime.now().isoformat()}] HTTP {resp.status_code}: {resp.text}")
            except requests.RequestException as exc:
                print(f"[{datetime.now().isoformat()}] Request failed: {exc}")

        next_window = window_start + timedelta(hours=1)
        remaining = (next_window - datetime.now()).total_seconds()
        if remaining > 0:
            time.sleep(remaining)


if __name__ == "__main__":
    if not API_KEY:
        raise SystemExit("Set WAPIFY_API_KEY or add it to test/pytest/.env before running.")
    run_scheduler(URL, API_KEY, TO_NUMBER)
