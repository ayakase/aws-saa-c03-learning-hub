#!/usr/bin/env python3
"""SQLite-backed multi-conversation chat persistence and OpenRouter API client."""

import json
import os
import sqlite3
import threading
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

APP_DIR = os.path.dirname(os.path.abspath(__file__))
BASE_DIR = os.path.dirname(APP_DIR)
ENV_FILE = os.path.join(BASE_DIR, ".env")
DB_FILE = os.path.join(APP_DIR, "chat.db")

DEFAULT_MODEL = "google/gemini-3.1-flash-lite"
OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"

_DB_LOCK = threading.Lock()


def load_dotenv(env_path: str = ENV_FILE) -> None:
    """Load key=value pairs from .env into os.environ if not already set."""
    if not os.path.isfile(env_path):
        return
    try:
        with open(env_path, "r", encoding="utf-8") as f:
            for raw_line in f:
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, val = line.split("=", 1)
                key = key.strip()
                val = val.strip().strip('"').strip("'")
                if key and key not in os.environ:
                    os.environ[key] = val
    except Exception as e:
        print(f"[WARN] Failed to load .env: {e}")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_FILE, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_db() -> None:
    with _DB_LOCK:
        conn = _get_conn()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS conversations (
                    id TEXT PRIMARY KEY,
                    lesson_id TEXT NOT NULL,
                    lesson_title TEXT NOT NULL,
                    title TEXT NOT NULL,
                    subtitle_lang TEXT DEFAULT '',
                    subtitle_context TEXT NOT NULL DEFAULT '',
                    model TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS messages (
                    id TEXT PRIMARY KEY,
                    conversation_id TEXT NOT NULL,
                    role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
                    content TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_conversations_lesson
                    ON conversations(lesson_id, updated_at DESC);
                CREATE INDEX IF NOT EXISTS idx_messages_conv
                    ON messages(conversation_id, created_at ASC);
                """
            )
            conn.commit()
        finally:
            conn.close()


def _row_to_conv(row: sqlite3.Row, include_context: bool = False) -> Dict[str, Any]:
    d: Dict[str, Any] = {
        "id": row["id"],
        "lessonId": row["lesson_id"],
        "lessonTitle": row["lesson_title"],
        "title": row["title"],
        "subtitleLang": row["subtitle_lang"] or "",
        "model": row["model"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }
    if "message_count" in row.keys():
        d["messageCount"] = row["message_count"]
    if include_context:
        d["subtitleContext"] = row["subtitle_context"]
    return d


def _row_to_msg(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "conversationId": row["conversation_id"],
        "role": row["role"],
        "content": row["content"],
        "createdAt": row["created_at"],
    }


def list_conversations(lesson_id: Optional[str] = None) -> List[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _get_conn()
        try:
            if lesson_id:
                rows = conn.execute(
                    """
                    SELECT c.*, COUNT(m.id) AS message_count
                    FROM conversations c
                    LEFT JOIN messages m ON m.conversation_id = c.id
                    WHERE c.lesson_id = ?
                    GROUP BY c.id
                    ORDER BY c.updated_at DESC
                    """,
                    (lesson_id,),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT c.*, COUNT(m.id) AS message_count
                    FROM conversations c
                    LEFT JOIN messages m ON m.conversation_id = c.id
                    GROUP BY c.id
                    ORDER BY c.updated_at DESC
                    """
                ).fetchall()
            return [_row_to_conv(r) for r in rows]
        finally:
            conn.close()


def get_conversation_detail(conv_id: str) -> Optional[Dict[str, Any]]:
    with _DB_LOCK:
        conn = _get_conn()
        try:
            row = conn.execute("SELECT * FROM conversations WHERE id = ?", (conv_id,)).fetchone()
            if not row:
                return None
            msgs = conn.execute(
                "SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC",
                (conv_id,),
            ).fetchall()
            return {
                "conversation": _row_to_conv(row, include_context=True),
                "messages": [_row_to_msg(m) for m in msgs],
            }
        finally:
            conn.close()


def create_conversation(
    lesson_id: str,
    lesson_title: str,
    subtitle_lang: str = "",
    subtitle_context: str = "",
    title: str = "Hội thoại mới",
    model: Optional[str] = None,
) -> Dict[str, Any]:
    load_dotenv()
    now = _now_iso()
    conv_id = uuid.uuid4().hex
    chosen_model = (model or os.environ.get("OPENROUTER_MODEL") or DEFAULT_MODEL).strip()
    clean_title = (title or "Hội thoại mới").strip()[:120]

    with _DB_LOCK:
        conn = _get_conn()
        try:
            conn.execute(
                """
                INSERT INTO conversations
                    (id, lesson_id, lesson_title, title, subtitle_lang, subtitle_context, model, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (conv_id, lesson_id, lesson_title, clean_title, subtitle_lang, subtitle_context, chosen_model, now, now),
            )
            conn.commit()
            row = conn.execute(
                """
                SELECT c.*, 0 AS message_count FROM conversations c WHERE c.id = ?
                """,
                (conv_id,),
            ).fetchone()
            return _row_to_conv(row)
        finally:
            conn.close()


def rename_conversation(conv_id: str, title: str) -> Optional[Dict[str, Any]]:
    clean_title = (title or "").strip()[:120]
    if not clean_title:
        return None
    now = _now_iso()
    with _DB_LOCK:
        conn = _get_conn()
        try:
            cur = conn.execute(
                "UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?",
                (clean_title, now, conv_id),
            )
            conn.commit()
            if cur.rowcount == 0:
                return None
            row = conn.execute("SELECT * FROM conversations WHERE id = ?", (conv_id,)).fetchone()
            return _row_to_conv(row)
        finally:
            conn.close()


def delete_conversation(conv_id: str) -> bool:
    with _DB_LOCK:
        conn = _get_conn()
        try:
            cur = conn.execute("DELETE FROM conversations WHERE id = ?", (conv_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


def _call_openrouter(messages: List[Dict[str, str]], model: str) -> str:
    load_dotenv()
    api_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("Thiếu OPENROUTER_API_KEY trong file .env hoặc environment.")

    payload = {
        "model": model,
        "messages": messages,
    }
    req = urllib.request.Request(
        OPENROUTER_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": "http://localhost:8080",
            "X-Title": "AWS SAA-C03 Learning Hub",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="replace")
        try:
            err_json = json.loads(err_body)
            err_msg = err_json.get("error", {}).get("message") or err_body
        except Exception:
            err_msg = err_body
        raise RuntimeError(f"OpenRouter HTTP {e.code}: {err_msg}") from e
    except Exception as e:
        raise RuntimeError(f"Lỗi kết nối OpenRouter: {e}") from e

    choices = body.get("choices") or []
    if not choices:
        raise RuntimeError("OpenRouter không trả về phản hồi hợp lệ.")
    content = (choices[0].get("message") or {}).get("content")
    if not content:
        raise RuntimeError("Phản hồi từ AI rỗng.")
    return content


def _prepare_user_turn(conv_id: str, user_content: str, model_override: Optional[str]):
    clean_content = (user_content or "").strip()
    if not clean_content:
        raise ValueError("Nội dung tin nhắn không được rỗng.")

    with _DB_LOCK:
        conn = _get_conn()
        try:
            conv_row = conn.execute("SELECT * FROM conversations WHERE id = ?", (conv_id,)).fetchone()
            if not conv_row:
                raise LookupError("Không tìm thấy cuộc hội thoại.")

            chosen_model = (model_override or conv_row["model"] or DEFAULT_MODEL).strip()
            now_user = _now_iso()
            user_msg_id = uuid.uuid4().hex

            conn.execute(
                "INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, 'user', ?, ?)",
                (user_msg_id, conv_id, clean_content, now_user),
            )

            new_title = conv_row["title"]
            if new_title == "Hội thoại mới":
                snippet = " ".join(clean_content.split())
                new_title = snippet[:48] + ("..." if len(snippet) > 48 else "")
                conn.execute(
                    "UPDATE conversations SET title = ?, model = ?, updated_at = ? WHERE id = ?",
                    (new_title, chosen_model, now_user, conv_id),
                )
            else:
                conn.execute(
                    "UPDATE conversations SET model = ?, updated_at = ? WHERE id = ?",
                    (chosen_model, now_user, conv_id),
                )
            conn.commit()

            history_rows = conn.execute(
                "SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC",
                (conv_id,),
            ).fetchall()
            user_msg_row = conn.execute("SELECT * FROM messages WHERE id = ?", (user_msg_id,)).fetchone()
            updated_conv_row = conn.execute(
                """
                SELECT c.*, COUNT(m.id) AS message_count
                FROM conversations c
                LEFT JOIN messages m ON m.conversation_id = c.id
                WHERE c.id = ?
                GROUP BY c.id
                """,
                (conv_id,),
            ).fetchone()
        finally:
            conn.close()

    subtitle_ctx = conv_row["subtitle_context"] or ""
    system_prompt = (
        f"Bạn là trợ lý học tập chuyên sâu về AWS Certified Solutions Architect Associate (SAA-C03). "
        f"Người dùng đang học bài: \"{conv_row['lesson_title']}\" (ngôn ngữ phụ đề: {conv_row['subtitle_lang'] or 'auto'}).\n"
        f"Hãy trả lời rõ ràng, chính xác, dễ hiểu (ưu tiên tiếng Việt, giữ nguyên thuật ngữ AWS tiếng Anh), "
        f"bám sát nội dung bài học dưới đây và bổ sung giải thích/ví dụ thực tế hoặc lưu ý thi SAA-C03 khi hữu ích.\n\n"
        f"=== NỘI DUNG SUBTITLE BÀI HỌC ===\n{subtitle_ctx}"
    )

    or_messages: List[Dict[str, str]] = [{"role": "system", "content": system_prompt}]
    for r in history_rows:
        or_messages.append({"role": r["role"], "content": r["content"]})

    return (
        chosen_model,
        or_messages,
        _row_to_msg(user_msg_row),
        _row_to_conv(updated_conv_row),
    )


def _save_assistant_turn(conv_id: str, assistant_text: str) -> Dict[str, Any]:
    with _DB_LOCK:
        conn = _get_conn()
        try:
            now_ai = _now_iso()
            ai_msg_id = uuid.uuid4().hex
            conn.execute(
                "INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)",
                (ai_msg_id, conv_id, assistant_text, now_ai),
            )
            conn.execute("UPDATE conversations SET updated_at = ? WHERE id = ?", (now_ai, conv_id))
            conn.commit()

            ai_msg_row = conn.execute("SELECT * FROM messages WHERE id = ?", (ai_msg_id,)).fetchone()
            updated_conv_row = conn.execute(
                """
                SELECT c.*, COUNT(m.id) AS message_count
                FROM conversations c
                LEFT JOIN messages m ON m.conversation_id = c.id
                WHERE c.id = ?
                GROUP BY c.id
                """,
                (conv_id,),
            ).fetchone()
            return {
                "assistantMessage": _row_to_msg(ai_msg_row),
                "conversation": _row_to_conv(updated_conv_row),
            }
        finally:
            conn.close()


def send_message(conv_id: str, user_content: str, model_override: Optional[str] = None) -> Dict[str, Any]:
    chosen_model, or_messages, user_msg, _ = _prepare_user_turn(conv_id, user_content, model_override)
    assistant_text = _call_openrouter(or_messages, chosen_model)
    saved = _save_assistant_turn(conv_id, assistant_text)
    return {
        "userMessage": user_msg,
        "assistantMessage": saved["assistantMessage"],
        "conversation": saved["conversation"],
    }


def stream_message(conv_id: str, user_content: str, model_override: Optional[str] = None):
    """Generator yielding SSE dicts (`start`, `delta`, `done`, `error`) while streaming from OpenRouter."""
    chosen_model, or_messages, user_msg, conv_after_user = _prepare_user_turn(
        conv_id, user_content, model_override
    )
    yield {"type": "start", "userMessage": user_msg, "conversation": conv_after_user}

    load_dotenv()
    api_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        yield {"type": "error", "error": "Thiếu OPENROUTER_API_KEY trong file .env hoặc environment."}
        return

    payload = {
        "model": chosen_model,
        "messages": or_messages,
        "stream": True,
    }
    req = urllib.request.Request(
        OPENROUTER_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": "http://localhost:8080",
            "X-Title": "AWS SAA-C03 Learning Hub",
        },
        method="POST",
    )

    chunks: List[str] = []
    try:
        with urllib.request.urlopen(req, timeout=90) as resp:
            while True:
                raw_line = resp.readline()
                if not raw_line:
                    break
                line = raw_line.decode("utf-8", errors="replace").strip()
                if not line or line.startswith(":"):
                    continue
                if not line.startswith("data:"):
                    continue
                data_str = line[5:].strip()
                if data_str == "[DONE]":
                    break
                try:
                    ev = json.loads(data_str)
                except Exception:
                    continue
                if "error" in ev:
                    err_msg = ev["error"].get("message") if isinstance(ev["error"], dict) else str(ev["error"])
                    raise RuntimeError(err_msg or "OpenRouter stream error")
                choices = ev.get("choices") or []
                if not choices:
                    continue
                delta = (choices[0].get("delta") or {}).get("content")
                if delta:
                    chunks.append(delta)
                    yield {"type": "delta", "content": delta}
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="replace")
        try:
            err_msg = json.loads(err_body).get("error", {}).get("message") or err_body
        except Exception:
            err_msg = err_body
        yield {"type": "error", "error": f"OpenRouter HTTP {e.code}: {err_msg}"}
        return
    except Exception as e:
        if not chunks:
            yield {"type": "error", "error": f"Lỗi stream OpenRouter: {e}"}
            return

    full_text = "".join(chunks).strip()
    if not full_text:
        yield {"type": "error", "error": "Phản hồi từ AI rỗng."}
        return

    saved = _save_assistant_turn(conv_id, full_text)
    yield {
        "type": "done",
        "assistantMessage": saved["assistantMessage"],
        "conversation": saved["conversation"],
    }
