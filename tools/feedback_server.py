#!/usr/bin/env python3
"""
Night Drift feedback receiver — saves ratings/notes/plays to a folder on this PC.

Listens on all interfaces, port 8788 (LAN phones can POST; not the public web).
Writes under: <repo>/feedback/

  latest.json   — current snapshot of every session's stats
  log.jsonl     — one JSON object per line (history)
  events\\      — one file per submission (easy to browse)

Run:
  python tools/feedback_server.py
  or:  start-feedback-server.bat
"""

from __future__ import annotations

import json
import re
import traceback
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
FEEDBACK_DIR = ROOT / "feedback"
EVENTS_DIR = FEEDBACK_DIR / "events"
LATEST_PATH = FEEDBACK_DIR / "latest.json"
LOG_PATH = FEEDBACK_DIR / "log.jsonl"
HOST = "0.0.0.0"
PORT = 8788

SAFE_ID = re.compile(r"[^a-zA-Z0-9._-]+")


def ensure_dirs() -> None:
    FEEDBACK_DIR.mkdir(parents=True, exist_ok=True)
    EVENTS_DIR.mkdir(parents=True, exist_ok=True)
    readme = FEEDBACK_DIR / "README.txt"
    if not readme.is_file():
        readme.write_text(
            "Night Drift feedback lands here from phones on your LAN.\n"
            "\n"
            "latest.json  = current ratings, notes, play counts, favorites\n"
            "log.jsonl    = full history (one event per line)\n"
            "events\\     = individual event files\n"
            "\n"
            "The feedback server must be running (port 8788) for saves to work.\n"
            "Start: python tools/feedback_server.py\n",
            encoding="utf-8",
        )


def load_latest() -> dict:
    if not LATEST_PATH.is_file():
        return {"sessions": {}, "updatedAt": None}
    try:
        data = json.loads(LATEST_PATH.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return {"sessions": {}, "updatedAt": None}
        data.setdefault("sessions", {})
        return data
    except Exception:
        return {"sessions": {}, "updatedAt": None}


def save_latest(data: dict) -> None:
    LATEST_PATH.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def append_log(event: dict) -> None:
    with LOG_PATH.open("a", encoding="utf-8") as f:
        f.write(json.dumps(event, ensure_ascii=False) + "\n")


def write_event_file(event: dict) -> Path:
    sid = SAFE_ID.sub("_", str(event.get("sessionId") or "unknown"))[:64]
    ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    path = EVENTS_DIR / f"{ts}_{sid}.json"
    path.write_text(json.dumps(event, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return path


def normalize_payload(raw: dict) -> dict:
    sid = str(raw.get("sessionId") or raw.get("id") or "").strip()
    if not sid:
        raise ValueError("sessionId required")
    rating = raw.get("rating", 0)
    try:
        rating = int(rating)
    except (TypeError, ValueError):
        rating = 0
    rating = max(0, min(5, rating))
    plays = raw.get("plays", 0)
    try:
        plays = int(plays)
    except (TypeError, ValueError):
        plays = 0
    plays = max(0, plays)
    note = str(raw.get("note") or "")[:800]
    return {
        "sessionId": sid,
        "title": str(raw.get("title") or sid)[:120],
        "category": str(raw.get("category") or "")[:40],
        "reason": str(raw.get("reason") or "update")[:40],
        "plays": plays,
        "lastPlayed": raw.get("lastPlayed") or 0,
        "rating": rating,
        "note": note,
        "favorite": bool(raw.get("favorite")),
        "client": str(raw.get("client") or "")[:160],
        "receivedAt": datetime.now(timezone.utc).isoformat(),
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "NightDriftFeedback/1.0"

    def log_message(self, fmt: str, *args) -> None:
        print(f"[feedback] {self.address_string()} {fmt % args}")

    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _json(self, code: int, obj: dict) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self) -> None:
        path = urlparse(self.path).path.rstrip("/") or "/"
        if path in ("/", "/health"):
            self._json(
                200,
                {
                    "ok": True,
                    "service": "night-drift-feedback",
                    "folder": str(FEEDBACK_DIR),
                    "latest": str(LATEST_PATH),
                },
            )
            return
        if path == "/feedback" or path == "/feedback/latest":
            self._json(200, load_latest())
            return
        self._json(404, {"ok": False, "error": "not found"})

    def do_POST(self) -> None:
        path = urlparse(self.path).path.rstrip("/") or "/"
        if path not in ("/feedback", "/api/feedback"):
            self._json(404, {"ok": False, "error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length") or "0")
            if length <= 0 or length > 100_000:
                self._json(400, {"ok": False, "error": "bad content length"})
                return
            raw_bytes = self.rfile.read(length)
            raw = json.loads(raw_bytes.decode("utf-8"))
            if not isinstance(raw, dict):
                self._json(400, {"ok": False, "error": "expected JSON object"})
                return
            event = normalize_payload(raw)
            ensure_dirs()
            latest = load_latest()
            sessions = latest.setdefault("sessions", {})
            sessions[event["sessionId"]] = {
                "title": event["title"],
                "category": event["category"],
                "plays": event["plays"],
                "lastPlayed": event["lastPlayed"],
                "rating": event["rating"],
                "note": event["note"],
                "favorite": event["favorite"],
                "updatedAt": event["receivedAt"],
                "lastReason": event["reason"],
            }
            latest["updatedAt"] = event["receivedAt"]
            save_latest(latest)
            append_log(event)
            event_path = write_event_file(event)
            self._json(
                200,
                {
                    "ok": True,
                    "saved": str(event_path),
                    "folder": str(FEEDBACK_DIR),
                    "sessionId": event["sessionId"],
                },
            )
            print(
                f"  saved {event['sessionId']} rating={event['rating']} "
                f"plays={event['plays']} note={event['note'][:40]!r}"
            )
        except ValueError as e:
            self._json(400, {"ok": False, "error": str(e)})
        except Exception as e:
            traceback.print_exc()
            self._json(500, {"ok": False, "error": str(e)})


def main() -> int:
    ensure_dirs()
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Night Drift feedback server")
    print(f"  listening: http://0.0.0.0:{PORT}/  (use http://<this-pc-ip>:{PORT}/ from a phone)")
    print(f"  folder:    {FEEDBACK_DIR}")
    print(f"  POST JSON to /feedback")
    print(f"  Ctrl+C to stop")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
