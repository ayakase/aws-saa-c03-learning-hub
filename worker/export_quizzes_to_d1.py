#!/usr/bin/env python3
"""Export existing course quizzes from app/quizzes.json to Cloudflare D1 via Worker API."""

import json
import os
import sys
import urllib.error
import urllib.request

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.dirname(SCRIPT_DIR)
ENV_PATH = os.path.join(ROOT_DIR, ".env")
QUIZZES_PATH = os.path.join(ROOT_DIR, "app", "quizzes.json")


def load_env(path: str) -> dict:
    env = {}
    if not os.path.isfile(path):
        return env
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def main() -> int:
    env = load_env(ENV_PATH)
    progress_url = os.environ.get("VITE_PROGRESS_API_URL") or env.get("VITE_PROGRESS_API_URL", "")
    auth_code = os.environ.get("VITE_PROGRESS_AUTH_CODE") or env.get("VITE_PROGRESS_AUTH_CODE", "")

    if not progress_url:
        print("Error: VITE_PROGRESS_API_URL not found in .env or environment.", file=sys.stderr)
        return 1

    base_url = progress_url.removesuffix("/api/progress").rstrip("/")
    quizzes_url = f"{base_url}/api/quizzes"

    if not os.path.isfile(QUIZZES_PATH):
        print(f"Error: {QUIZZES_PATH} not found.", file=sys.stderr)
        return 1

    with open(QUIZZES_PATH, "r", encoding="utf-8") as f:
        quizzes_map = json.load(f)

    total = len(quizzes_map)
    print(f"Exporting {total} quizzes to {quizzes_url} ...")

    ok = 0
    for idx, (lesson_id, quiz) in enumerate(quizzes_map.items(), 1):
        section_label = lesson_id.split("/")[0] if "/" in lesson_id else ""
        payload = {
            "id": lesson_id,
            "title": quiz.get("title") or lesson_id,
            "source": "course",
            "difficulty": "standard",
            "scopeType": "section",
            "scopeLabel": section_label,
            "quiz": quiz,
        }
        headers = {
            "Content-Type": "application/json",
            "User-Agent": "aws-saa-learning-hub/1.0",
        }
        if auth_code:
            headers["Authorization"] = f"Bearer {auth_code}"

        req = urllib.request.Request(
            quizzes_url,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                if resp.status == 200:
                    ok += 1
                    print(f"[{idx}/{total}] OK: {lesson_id}")
        except urllib.error.HTTPError as e:
            err = e.read().decode("utf-8", errors="replace")
            print(f"[{idx}/{total}] FAIL ({e.code}) {lesson_id}: {err}", file=sys.stderr)
        except Exception as e:
            print(f"[{idx}/{total}] ERROR {lesson_id}: {e}", file=sys.stderr)

    print(f"Done: {ok}/{total} quizzes exported to D1.")
    return 0 if ok == total else 1


if __name__ == "__main__":
    raise SystemExit(main())
