import os
import random
import time
import requests
from dotenv import load_dotenv

load_dotenv()

API_KEY = os.getenv("WAPIFY_API_KEY")
API_URL = os.getenv("WAPIFY_API_URL", "https://wapify.chedcodes.com/api/v2/messages")
DEFAULT_TO = os.getenv("WAPIFY_TO_NUMBER", "+254712345678")

MESSAGES = [
    "Hi Jane,\nJust checking in—hope your day is going well!",
    "Quick update: everything is running smoothly on our end.",
    "Friendly reminder to check your latest order status.",
]


def normalize_url(url: str) -> str:
    url = url.strip()
    if not url.startswith(("http://", "https://")):
        return f"https://{url}"
    return url


def send_whatsapp_message(message: str, to_number: str | None = None) -> dict:
    if not API_KEY:
        raise RuntimeError("Missing WAPIFY_API_KEY in environment variables.")

    recipient = to_number or DEFAULT_TO
    if not recipient:
        raise ValueError("Recipient phone number is required.")

    headers = {
        "Authorization": f"Bearer {API_KEY}",
        "Content-Type": "application/json",
    }
    payload = {
        "to": recipient,
        "type": "text",
        "text": message,
    }

    response = requests.post(
        normalize_url(API_URL),
        json=payload,
        headers=headers,
        timeout=15,
    )
    response.raise_for_status()
    return response.json()


def run_hourly_random_sender() -> None:
    hour_seconds = 3600
    print("Started hourly random sender. Press Ctrl+C to stop.")

    while True:
        # Pick a random offset inside this 1-hour window
        delay_before_send = random.randint(0, hour_seconds - 1)
        print(f"Waiting {delay_before_send}s before sending this hour's message...")
        time.sleep(delay_before_send)

        message = random.choice(MESSAGES)
        try:
            result = send_whatsapp_message(message)
            print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Sent:", result)
        except requests.RequestException as exc:
            print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Failed:", exc)

        # Sleep the rest of the hour so it stays at 1 message per hour
        remaining = hour_seconds - delay_before_send
        if remaining > 0:
            time.sleep(remaining)


if __name__ == "__main__":
    run_hourly_random_sender()
