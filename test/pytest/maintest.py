import os
import random
import threading
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse

import requests
from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"))

API_KEY = os.getenv("WAPIFY_API_KEY")
API_KEY_TWO = os.getenv("WAPIFY_API_KEY_TWO")
API_URL = os.getenv("WAPIFY_API_URL", "https://wapify.chedcodes.com/api/v2/messages")
DEFAULT_TO = os.getenv("WAPIFY_TO_NUMBER", "+254712345678")
DEFAULT_TO_TWO = os.getenv("WAPIFY_TO_NUMBER_TWO")

MESSAGES_PER_HOUR = int(os.getenv("WAPIFY_MESSAGES_PER_HOUR", "2"))
MIN_GAP_SECONDS = int(os.getenv("WAPIFY_MIN_GAP_SECONDS", "120"))
STARTUP_WINDOW_SECONDS = int(os.getenv("WAPIFY_STARTUP_WINDOW_SECONDS", "180"))  # first 3 minutes

ALLOW_INSECURE_HTTP = os.getenv("WAPIFY_ALLOW_INSECURE_HTTP", "true").lower() in ("1", "true", "yes")
VERIFY_SSL = os.getenv("WAPIFY_VERIFY_SSL", "true").lower() in ("1", "true", "yes")

SESSIONS = (
    ("session one", API_KEY, DEFAULT_TO),
    ("session two", API_KEY_TWO, DEFAULT_TO_TWO),
)

GREETINGS = ["Hey", "Hi", "Hello", "Yo", "Good day"]
OPENERS = [
    "Just checking in",
    "Quick ping",
    "Random check-in",
    "Hope your day is going well",
    "Touching base",
]
BODIES = [
    "everything is running smoothly on our end.",
    "no major issues on the wire right now.",
    "friendly reminder to check your latest order status.",
    "let me know if anything needs attention.",
    "heartbeat check from the automation side.",
]
TAGS = ["", "", " [ref #{code}]", " • ping #{code}", " (check #{code})"]

STATIC_MESSAGES = [
    "Hi Jane,\nJust checking in—hope your day is going well!",
    "Quick update: everything is running smoothly on our end.",
    "Friendly reminder to check your latest order status.",
]


def normalize_url(url: str) -> str:
    url = url.strip()
    if url.startswith(("http://", "https://")):
        return url

    host_part = url.split("/", 1)[0].lower()
    host_only = host_part.split(":", 1)[0].strip("[]")
    is_local = host_only in ("localhost", "127.0.0.1", "::1") or host_only.endswith(".local")

    scheme = "http" if (is_local or ALLOW_INSECURE_HTTP) else "https"
    return f"{scheme}://{url}"


def build_random_message(session_name: str, send_index: int) -> str:
    """Mix static templates and procedural variations so payloads stay varied."""
    if random.random() < 0.35:
        base = random.choice(STATIC_MESSAGES)
        suffix = random.choice(["", "", f"\n— {session_name} #{send_index}"])
        return f"{base}{suffix}"

    greeting = random.choice(GREETINGS)
    opener = random.choice(OPENERS)
    body = random.choice(BODIES)
    code = random.randint(1000, 9999)
    tag = random.choice(TAGS).format(code=code)
    stamp = datetime.now().strftime("%H:%M")

    layouts = [
        f"{greeting},\n{opener} — {body}{tag}",
        f"{opener.capitalize()}: {body} ({stamp}){tag}",
        f"{greeting}! {body.capitalize()}\nSent via {session_name}{tag}",
    ]
    return random.choice(layouts)


def send_whatsapp_message(
    message: str,
    to_number: str | None = None,
    api_key: str | None = None,
    session_name: str = "default",
) -> dict:
    key = API_KEY if api_key is None else api_key
    if not key:
        raise RuntimeError("Missing API key in environment variables.")

    recipient = DEFAULT_TO if to_number is None else to_number
    if not recipient:
        raise ValueError("Recipient phone number is required.")

    target_url = normalize_url(API_URL)
    parsed = urlparse(target_url)
    verify = (
        False
        if (parsed.hostname in ("localhost", "127.0.0.1", "::1") and parsed.scheme == "https")
        else VERIFY_SSL
    )

    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }
    payload = {
        "to": recipient,
        "type": "text",
        "text": message,
    }

    response = requests.post(
        target_url,
        json=payload,
        headers=headers,
        timeout=15,
        verify=verify,
    )
    if not response.ok:
        try:
            err_detail = response.json()
        except ValueError:
            err_detail = response.text
        print(
            f"[{datetime.now():%Y-%m-%d %H:%M:%S}] [{session_name}] "
            f"API {response.status_code} response body for {recipient}: {err_detail}"
        )
    response.raise_for_status()
    return response.json()


def pick_hour_offsets(count: int, hour_seconds: int = 3600, min_gap: int = 120) -> list[int]:
    """Pick `count` distinct random second offsets inside [0, hour_seconds) with spacing."""
    if count <= 0:
        return []
    if count == 1:
        return [random.randint(0, hour_seconds - 1)]

    max_attempts = 500
    for _ in range(max_attempts):
        offsets = sorted(random.sample(range(hour_seconds), k=count))
        if all(offsets[i + 1] - offsets[i] >= min_gap for i in range(len(offsets) - 1)):
            return offsets

    return sorted(random.sample(range(hour_seconds), k=count))


def send_with_log(session_name: str, api_key: str, to_number: str, label: str) -> None:
    message = build_random_message(session_name, 1)
    try:
        result = send_whatsapp_message(
            message,
            to_number,
            api_key,
            session_name=session_name,
        )
        print(f"[{datetime.now():%Y-%m-%d %H:%M:%S}] [{session_name}] Sent {label}: {result}")
    except (requests.RequestException, RuntimeError, ValueError) as exc:
        print(f"[{datetime.now():%Y-%m-%d %H:%M:%S}] [{session_name}] Failed {label}: {exc}")


def run_session_worker(
    session_name: str,
    api_key: str,
    to_number: str,
    stop_event: threading.Event,
) -> None:
    hour_seconds = 3600

    # 1) Startup burst: 1 random message within the first 3 minutes per account
    startup_delay = random.randint(0, max(0, STARTUP_WINDOW_SECONDS - 1))
    startup_eta = datetime.fromtimestamp(time.time() + startup_delay).strftime("%H:%M:%S")
    print(
        f"[{datetime.now():%Y-%m-%d %H:%M:%S}] [{session_name}] "
        f"Startup message scheduled for {startup_eta} (in {startup_delay}s)."
    )
    if startup_delay > 0 and stop_event.wait(startup_delay):
        return
    send_with_log(session_name, api_key, to_number, "startup #1")

    # 2) Ongoing hourly random schedule (2 msgs/hr per account)
    cycle = 0
    while not stop_event.is_set():
        cycle += 1
        hour_start = time.monotonic()
        offsets = pick_hour_offsets(MESSAGES_PER_HOUR, hour_seconds, MIN_GAP_SECONDS)
        scheduled_times = [
            datetime.fromtimestamp(time.time() + offset).strftime("%H:%M:%S")
            for offset in offsets
        ]
        print(
            f"[{datetime.now():%Y-%m-%d %H:%M:%S}] [{session_name}] "
            f"Hour #{cycle} schedule ({MESSAGES_PER_HOUR} msgs): {scheduled_times}"
        )

        for idx, offset in enumerate(offsets, start=1):
            wait_for = (hour_start + offset) - time.monotonic()
            if wait_for > 0 and stop_event.wait(wait_for):
                return
            send_with_log(session_name, api_key, to_number, f"#{idx}/{MESSAGES_PER_HOUR}")

        remaining = (hour_start + hour_seconds) - time.monotonic()
        if remaining > 0 and stop_event.wait(remaining):
            return


def run_independent_random_sender() -> None:
    stop_event = threading.Event()
    threads: list[threading.Thread] = []

    print(
        f"Target URL: {normalize_url(API_URL)} | "
        f"Started independent random sender (startup within {STARTUP_WINDOW_SECONDS}s, "
        f"then {MESSAGES_PER_HOUR} msgs/hr per account). Press Ctrl+C to stop."
    )

    for session_name, api_key, to_number in SESSIONS:
        if not api_key or not to_number:
            print(f"[{session_name}] Skipped (missing API key or recipient number).")
            continue
        worker = threading.Thread(
            target=run_session_worker,
            args=(session_name, api_key, to_number, stop_event),
            name=session_name.replace(" ", "-"),
            daemon=True,
        )
        worker.start()
        threads.append(worker)

    if not threads:
        print("No valid sessions configured. Exiting.")
        return

    try:
        while any(t.is_alive() for t in threads):
            time.sleep(1)
    except KeyboardInterrupt:
        print("\nStopping workers...")
        stop_event.set()
        for t in threads:
            t.join(timeout=5)


if __name__ == "__main__":
    run_independent_random_sender()
