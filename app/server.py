#!/usr/bin/env python3
"""
AWS SAA-C03 Learning & Progress Tracker Server
Integrated into single app folder. Runs on Python 3 standard library.
"""

import os
import re
import sys
import json
import threading
import mimetypes
import subprocess
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import chat_service

PROGRESS_LOCK = threading.Lock()

APP_DIR = os.path.dirname(os.path.abspath(__file__))
BASE_DIR = os.path.dirname(APP_DIR)
DIST_DIR = os.path.join(APP_DIR, "dist")
DURATIONS_FILE = os.path.join(APP_DIR, "durations.json")
QUIZZES_FILE = os.path.join(APP_DIR, "quizzes.json")
PROGRESS_FILE = os.path.join(BASE_DIR, "progress.json")
DEFAULT_PORT = 8080

_QUIZZES_CACHE = {"mtime": None, "data": {}}


def load_quiz(lesson_id):
    if os.path.exists(QUIZZES_FILE):
        try:
            mtime = os.path.getmtime(QUIZZES_FILE)
            if _QUIZZES_CACHE["mtime"] != mtime:
                with open(QUIZZES_FILE, "r", encoding="utf-8") as f:
                    _QUIZZES_CACHE["data"] = json.load(f)
                _QUIZZES_CACHE["mtime"] = mtime
            if lesson_id in _QUIZZES_CACHE["data"]:
                return _QUIZZES_CACHE["data"][lesson_id]
        except Exception as e:
            print(f"[WARN] Could not load quizzes.json: {e}")

    safe_path = os.path.abspath(os.path.join(BASE_DIR, lesson_id))
    if safe_path.startswith(BASE_DIR) and os.path.isfile(safe_path):
        try:
            from extract_quizzes import extract_quiz_from_html
            return extract_quiz_from_html(safe_path, lesson_id)
        except Exception as e:
            print(f"[WARN] Failed fallback quiz extraction for {lesson_id}: {e}")
    return None


def read_plain_subtitle(rel_path):
    safe_path = os.path.abspath(os.path.join(BASE_DIR, rel_path))
    if not safe_path.startswith(BASE_DIR) or not os.path.isfile(safe_path):
        return ""
    try:
        with open(safe_path, "r", encoding="utf-8", errors="ignore") as f:
            lines = []
            for raw in f:
                s = raw.strip()
                if not s or s.startswith("WEBVTT") or s.startswith("NOTE") or "-->" in s or s.isdigit():
                    continue
                lines.append(re.sub(r"<[^>]+>", "", s))
            return " ".join(lines)
    except Exception:
        return ""


def _pick_subtitle_track(subtitles, preferred_lang="en"):
    if not subtitles:
        return None
    for sub in subtitles:
        if sub.get("lang") == preferred_lang:
            return sub
    for sub in subtitles:
        if sub.get("lang") == "en":
            return sub
    return subtitles[0]


def gather_quiz_context(scope_type, lesson_id=None, section_ids=None, topic="", completed_ids=None, search_fn=None):
    course = scan_course()
    sections = course.get("sections", [])
    chunks = []
    scope_label = ""
    max_chars = 45000

    if scope_type == "lesson" and lesson_id:
        for sec in sections:
            for l in sec.get("lessons", []):
                if l.get("id") == lesson_id:
                    scope_label = l.get("title") or lesson_id
                    track = _pick_subtitle_track(l.get("subtitles"))
                    if track:
                        txt = read_plain_subtitle(track["path"])
                        if txt:
                            chunks.append(f"### {l['title']}\n{txt}")
                    break
    elif scope_type == "section" and section_ids:
        target_id = section_ids[0]
        for sec in sections:
            if sec.get("id") == target_id:
                scope_label = sec.get("title") or target_id
                for l in sec.get("lessons", []):
                    track = _pick_subtitle_track(l.get("subtitles"))
                    if track:
                        txt = read_plain_subtitle(track["path"])
                        if txt:
                            chunks.append(f"### {l['title']}\n{txt}")
                break
    elif scope_type == "multi_section":
        sec_set = set(section_ids or [])
        comp_set = set(completed_ids or [])
        labels = []
        for sec in sections:
            if sec_set and sec.get("id") not in sec_set:
                continue
            sec_added = False
            for l in sec.get("lessons", []):
                if not sec_set and comp_set and l.get("id") not in comp_set:
                    continue
                track = _pick_subtitle_track(l.get("subtitles"))
                if track:
                    txt = read_plain_subtitle(track["path"])
                    if txt:
                        chunks.append(f"### [{sec['title']}] {l['title']}\n{txt[:3500]}")
                        sec_added = True
                if sum(len(c) for c in chunks) >= max_chars:
                    break
            if sec_added:
                labels.append(sec.get("title") or sec.get("id"))
            if sum(len(c) for c in chunks) >= max_chars:
                break
        scope_label = ", ".join(labels[:3]) + (f" (+{len(labels) - 3})" if len(labels) > 3 else "") if labels else "Completed Lessons"
    elif scope_type == "topic" and topic:
        scope_label = topic.strip()
        if search_fn:
            try:
                es_res = search_fn(scope_label, lang="en")
                for hit in (es_res.get("results") or [])[:20]:
                    snippet = re.sub(r"<[^>]+>", "", hit.get("snippet") or "")
                    chunks.append(f"- [{hit.get('lessonTitle', '')}] {snippet}")
            except Exception:
                pass
        if not chunks:
            kw = scope_label.lower()
            for sec in sections:
                for l in sec.get("lessons", []):
                    if kw in (l.get("title") or "").lower() or kw in (sec.get("title") or "").lower():
                        track = _pick_subtitle_track(l.get("subtitles"))
                        if track:
                            txt = read_plain_subtitle(track["path"])
                            if txt:
                                chunks.append(f"### {l['title']}\n{txt[:4000]}")
                    if sum(len(c) for c in chunks) >= max_chars:
                        break

    context_text = "\n\n".join(chunks)[:max_chars]
    if not context_text and scope_type == "topic" and topic:
        context_text = f"Topic: {topic}. Generate AWS SAA-C03 exam questions covering this topic thoroughly."
    return context_text, scope_label or "AWS SAA-C03"

mimetypes.add_type("video/mp4", ".mp4")
mimetypes.add_type("application/pdf", ".pdf")
mimetypes.add_type("text/html", ".html")
mimetypes.add_type("text/vtt", ".vtt")
mimetypes.add_type("application/x-subrip", ".srt")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")

def srt_to_vtt(text):
    if text.startswith("\ufeff"):
        text = text[1:]
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    # Replace comma milliseconds with dot
    vtt = "WEBVTT\n\n" + re.sub(r"(\d{2}:\d{2}:\d{2}),(\d{3})", r"\1.\2", text.strip())
    return vtt

def load_durations():
    if os.path.exists(DURATIONS_FILE):
        try:
            with open(DURATIONS_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return {}

def save_durations(data):
    try:
        with open(DURATIONS_FILE, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
    except Exception as e:
        print(f"[WARN] Failed to save durations: {e}")

def probe_duration(file_path):
    try:
        res = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file_path],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=5
        )
        return round(float(res.stdout.strip()), 1)
    except Exception:
        return 0

def load_progress():
    if os.path.exists(PROGRESS_FILE):
        try:
            with open(PROGRESS_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception as e:
            print(f"[WARN] Could not load progress file: {e}")
    return {
        "completed": {},
        "positions": {},
        "notes": {},
        "quizResults": {},
        "lastWatched": None,
        "playbackRate": 1.0,
        "autoAdvance": True,
        "subtitleLanguage": "vi"
    }

def save_progress(data):
    tmp_path = PROGRESS_FILE + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    os.replace(tmp_path, PROGRESS_FILE)

def parse_url_file(file_path):
    try:
        with open(file_path, "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                if line.strip().startswith("URL="):
                    return line.strip()[4:].strip()
    except Exception:
        pass
    return None

def scan_course():
    durations = load_durations()
    durations_updated = False
    sections = []
    entries = sorted(os.listdir(BASE_DIR))
    
    for entry in entries:
        sec_path = os.path.join(BASE_DIR, entry)
        if os.path.isdir(sec_path) and re.match(r"^\d+\s*-\s*", entry):
            lessons = []
            files = sorted(os.listdir(sec_path))
            for f in files:
                f_path = os.path.join(sec_path, f)
                if os.path.isdir(f_path):
                    continue
                ext = os.path.splitext(f)[1].lower()
                if ext in [".mp4", ".html", ".pdf", ".url"]:
                    if f.startswith("external-links") or f.endswith(".mpd") or f.endswith(".m4a"):
                        continue
                    
                    target_url = None
                    if ext == ".mp4":
                        file_type = "video"
                    elif "quiz" in f.lower():
                        file_type = "quiz"
                    elif ext == ".pdf":
                        file_type = "slide"
                    elif ext == ".url":
                        file_type = "link"
                        target_url = parse_url_file(f_path)
                    else:
                        file_type = "reading"
                    
                    rel_path = os.path.relpath(f_path, BASE_DIR)
                    clean_title = re.sub(r"^\d+\s*", "", f)
                    clean_title = os.path.splitext(clean_title)[0]
                    
                    # Duration & Subtitle handling
                    dur = 0
                    subtitles = []
                    if file_type == "video":
                        if rel_path in durations:
                            dur = durations[rel_path]
                        else:
                            dur = probe_duration(f_path)
                            durations[rel_path] = dur
                            durations_updated = True

                        # Find matching subtitles
                        base_name = os.path.splitext(f)[0]
                        vi_srt = base_name + "_vi.srt"
                        en_srt = base_name + "_en.srt"
                        def_srt = base_name + ".srt"

                        if os.path.exists(os.path.join(sec_path, vi_srt)):
                            subtitles.append({
                                "lang": "vi",
                                "label": "Tiếng Việt",
                                "path": os.path.relpath(os.path.join(sec_path, vi_srt), BASE_DIR)
                            })
                        if os.path.exists(os.path.join(sec_path, en_srt)):
                            subtitles.append({
                                "lang": "en",
                                "label": "English",
                                "path": os.path.relpath(os.path.join(sec_path, en_srt), BASE_DIR)
                            })
                        elif os.path.exists(os.path.join(sec_path, def_srt)):
                            subtitles.append({
                                "lang": "en",
                                "label": "English",
                                "path": os.path.relpath(os.path.join(sec_path, def_srt), BASE_DIR)
                            })

                    lessons.append({
                        "id": rel_path,
                        "title": clean_title,
                        "filename": f,
                        "relativePath": rel_path,
                        "type": file_type,
                        "targetUrl": target_url,
                        "duration": dur,
                        "subtitles": subtitles,
                        "size": os.path.getsize(f_path)
                    })
            
            clean_sec_title = re.sub(r"^\d+\s*-\s*", "", entry)
            sec_dur = sum(l["duration"] for l in lessons)
            sections.append({
                "id": entry,
                "folderName": entry,
                "title": clean_sec_title,
                "duration": sec_dur,
                "lessons": lessons
            })
            
    if durations_updated:
        save_durations(durations)

    total_lessons = sum(len(s["lessons"]) for s in sections)
    total_videos = sum(sum(1 for l in s["lessons"] if l["type"] == "video") for s in sections)
    total_duration = sum(s["duration"] for s in sections)
    
    main_slide = "AWS Certified Solutions Architect Slides v49.pdf"
    has_slide = os.path.exists(os.path.join(BASE_DIR, main_slide))
    
    return {
        "title": "AWS Certified Solutions Architect Associate (SAA-C03)",
        "totalSections": len(sections),
        "totalLessons": total_lessons,
        "totalVideos": total_videos,
        "totalDuration": total_duration,
        "mainSlide": main_slide if has_slide else None,
        "sections": sections
    }

class StudyTrackerHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        if " 206 " in str(args) or " 200 " in str(args):
            return
        super().log_message(format, *args)

    def do_HEAD(self):
        self.handle_request(is_head=True)

    def do_GET(self):
        self.handle_request(is_head=False)

    def handle_request(self, is_head=False):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        if path == "/" or path == "/index.html":
            self.serve_file(os.path.join(DIST_DIR, "index.html"), "text/html; charset=utf-8", is_head)
        elif path.startswith("/assets/"):
            rel = path[len("/assets/"):]
            safe_path = os.path.abspath(os.path.join(DIST_DIR, "assets", rel))
            if safe_path.startswith(DIST_DIR) and os.path.exists(safe_path):
                mime, _ = mimetypes.guess_type(safe_path)
                self.serve_file(safe_path, mime or "application/octet-stream", is_head)
            else:
                self.send_error(404, "Asset not found")
        elif path == "/api/course":
            data = scan_course()
            self.send_json(data, is_head=is_head)
        elif path == "/api/progress":
            data = load_progress()
            self.send_json(data, is_head=is_head)
        elif path == "/api/quiz":
            lesson_id = query.get("id", [None])[0]
            if not lesson_id:
                self.send_error(400, "Missing id parameter")
                return
            quiz_data = load_quiz(lesson_id)
            if not quiz_data:
                self.send_error(404, "Quiz not found")
                return
            self.send_json(quiz_data, is_head=is_head)
        elif path == "/api/export-notes":
            self.handle_export_notes(is_head)
        elif path == "/api/chat/conversations":
            lesson_id = query.get("lessonId", [None])[0]
            convs = chat_service.list_conversations(lesson_id)
            self.send_json({"conversations": convs}, is_head=is_head)
        elif path.startswith("/api/chat/conversations/"):
            conv_id = path[len("/api/chat/conversations/"):].strip("/")
            if not conv_id or "/" in conv_id:
                self.send_error(404, "Conversation not found")
                return
            detail = chat_service.get_conversation_detail(conv_id)
            if not detail:
                self.send_error(404, "Conversation not found")
                return
            self.send_json(detail, is_head=is_head)
        elif path == "/api/search":
            q = query.get("q", [""])[0].strip()
            lang = query.get("lang", [None])[0]
            lesson_path = query.get("lessonPath", [None])[0]
            if not q:
                self.send_json({"results": [], "total": 0}, is_head=is_head)
                return
            results = self.search_subtitles(q, lang, lesson_path)
            self.send_json(results, is_head=is_head)
        elif path == "/api/subtitle":
            rel_path = query.get("path", [None])[0]
            if not rel_path:
                self.send_error(400, "Missing path parameter")
                return
            safe_path = os.path.abspath(os.path.join(BASE_DIR, rel_path))
            if not safe_path.startswith(BASE_DIR) or not os.path.exists(safe_path) or os.path.isdir(safe_path):
                self.send_error(404, "Subtitle not found")
                return
            self.serve_subtitle(safe_path, is_head)
        elif path.startswith("/media"):
            rel_path = query.get("path", [None])[0]
            if not rel_path:
                self.send_error(400, "Missing path parameter")
                return
            safe_path = os.path.abspath(os.path.join(BASE_DIR, rel_path))
            if not safe_path.startswith(BASE_DIR) or not os.path.exists(safe_path) or os.path.isdir(safe_path):
                self.send_error(404, "File not found")
                return
            self.stream_file(safe_path, is_head)
        else:
            # SPA fallback: return index.html for unrecognized routes
            fallback = os.path.join(DIST_DIR, "index.html")
            if os.path.exists(fallback):
                self.serve_file(fallback, "text/html; charset=utf-8", is_head)
            else:
                self.send_error(404, "Not found")

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/progress":
            content_len = int(self.headers.get("Content-Length", 0))
            if content_len == 0:
                self.send_error(400, "Empty payload")
                return
            body = self.rfile.read(content_len)
            try:
                payload = json.loads(body.decode("utf-8"))
                with PROGRESS_LOCK:
                    current = load_progress()
                    for key in ["completed", "positions", "notes", "quizResults", "lastWatched", "playbackRate", "autoAdvance", "subtitleLanguage"]:
                        if key in payload:
                            current[key] = payload[key]
                    save_progress(current)
                self.send_json({"status": "ok", "progress": current})
            except Exception as e:
                self.send_json({"error": str(e)}, status=500)
        elif path == "/api/chat/conversations":
            content_len = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_len) if content_len > 0 else b"{}"
            try:
                payload = json.loads(body.decode("utf-8"))
                lesson_id = (payload.get("lessonId") or "").strip()
                if not lesson_id:
                    self.send_json({"error": "Missing lessonId"}, status=400)
                    return
                conv = chat_service.create_conversation(
                    lesson_id=lesson_id,
                    lesson_title=payload.get("lessonTitle") or lesson_id,
                    subtitle_lang=payload.get("subtitleLang") or "",
                    subtitle_context=payload.get("subtitleContext") or "",
                    title=payload.get("title") or "Hội thoại mới",
                    model=payload.get("model"),
                )
                self.send_json({"conversation": conv}, status=201)
            except Exception as e:
                self.send_json({"error": str(e)}, status=500)
        elif path.startswith("/api/chat/conversations/") and path.endswith("/messages"):
            conv_id = path[len("/api/chat/conversations/"):-len("/messages")].strip("/")
            content_len = int(self.headers.get("Content-Length", 0))
            if content_len == 0:
                self.send_json({"error": "Empty payload"}, status=400)
                return
            body = self.rfile.read(content_len)
            try:
                payload = json.loads(body.decode("utf-8"))
                if payload.get("stream"):
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("Cache-Control", "no-cache")
                    self.send_header("X-Accel-Buffering", "no")
                    self.send_header("Access-Control-Allow-Origin", "*")
                    self.end_headers()
                    for ev in chat_service.stream_message(
                        conv_id=conv_id,
                        user_content=payload.get("content") or "",
                        model_override=payload.get("model"),
                    ):
                        chunk = f"data: {json.dumps(ev, ensure_ascii=False)}\n\n".encode("utf-8")
                        try:
                            self.wfile.write(chunk)
                            self.wfile.flush()
                        except (BrokenPipeError, ConnectionResetError):
                            break
                    return

                res = chat_service.send_message(
                    conv_id=conv_id,
                    user_content=payload.get("content") or "",
                    model_override=payload.get("model"),
                )
                self.send_json(res)
            except LookupError as e:
                self.send_json({"error": str(e)}, status=404)
            except ValueError as e:
                self.send_json({"error": str(e)}, status=400)
            except RuntimeError as e:
                self.send_json({"error": str(e)}, status=502)
            except Exception as e:
                self.send_json({"error": str(e)}, status=500)
        elif path == "/api/ai-quiz/generate":
            content_len = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_len) if content_len > 0 else b"{}"
            try:
                payload = json.loads(body.decode("utf-8"))
                scope_type = payload.get("scopeType") or "lesson"
                lesson_id = payload.get("lessonId")
                section_ids = payload.get("sectionIds") or []
                topic = (payload.get("topic") or "").strip()
                completed_ids = payload.get("completedIds") or []

                context_text, scope_label = gather_quiz_context(
                    scope_type=scope_type,
                    lesson_id=lesson_id,
                    section_ids=section_ids,
                    topic=topic,
                    completed_ids=completed_ids,
                    search_fn=self.search_subtitles,
                )
                if not context_text:
                    self.send_json({"error": "Không tìm thấy nội dung subtitle cho phạm vi đã chọn."}, status=400)
                    return

                quiz_data = chat_service.generate_quiz(
                    context_text=context_text,
                    scope_label=scope_label,
                    difficulty=payload.get("difficulty") or "medium",
                    question_count=int(payload.get("questionCount") or 5),
                    question_type=payload.get("questionType") or "mixed",
                    language=payload.get("language") or "en",
                    style=payload.get("style") or "scenario",
                    grounding=payload.get("grounding") or "balanced",
                    model_override=payload.get("model"),
                )
                self.send_json({
                    "quiz": quiz_data,
                    "scopeType": scope_type,
                    "scopeLabel": scope_label,
                    "difficulty": payload.get("difficulty") or "medium",
                })
            except RuntimeError as e:
                self.send_json({"error": str(e)}, status=502)
            except Exception as e:
                self.send_json({"error": str(e)}, status=500)
        else:
            self.send_error(404, "Not found")

    def do_PATCH(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path.startswith("/api/chat/conversations/"):
            conv_id = path[len("/api/chat/conversations/"):].strip("/")
            content_len = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_len) if content_len > 0 else b"{}"
            try:
                payload = json.loads(body.decode("utf-8"))
                conv = chat_service.rename_conversation(conv_id, payload.get("title") or "")
                if not conv:
                    self.send_json({"error": "Conversation not found or invalid title"}, status=404)
                    return
                self.send_json({"conversation": conv})
            except Exception as e:
                self.send_json({"error": str(e)}, status=500)
        else:
            self.send_error(404, "Not found")

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path.startswith("/api/chat/conversations/"):
            conv_id = path[len("/api/chat/conversations/"):].strip("/")
            if not conv_id or "/" in conv_id:
                self.send_error(404, "Not found")
                return
            ok = chat_service.delete_conversation(conv_id)
            if not ok:
                self.send_json({"error": "Conversation not found"}, status=404)
                return
            self.send_json({"status": "deleted"})
        else:
            self.send_error(404, "Not found")

    def send_json(self, data, status=200, is_head=False):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        if not is_head:
            self.wfile.write(body)

    def search_subtitles(self, query_str, lang=None, lesson_path=None):
        try:
            import urllib.request
            es_host = os.environ.get("ES_HOST", "http://localhost:9200")
            if lesson_path:
                must_or_should = {
                    "should": [
                        {
                            "match_phrase_prefix": {
                                "text": {
                                    "query": query_str,
                                    "max_expansions": 100,
                                    "boost": 4
                                }
                            }
                        },
                        {
                            "multi_match": {
                                "query": query_str,
                                "fields": ["text^3", "lesson_title"],
                                "fuzziness": "AUTO"
                            }
                        }
                    ],
                    "minimum_should_match": 1
                }
            else:
                must_or_should = {
                    "must": [
                        {
                            "multi_match": {
                                "query": query_str,
                                "fields": ["text^3", "lesson_title"],
                                "fuzziness": "AUTO"
                            }
                        }
                    ]
                }

            es_query = {
                "query": {
                    "bool": {
                        **must_or_should
                    }
                },
                "highlight": {
                    "fields": {
                        "text": {
                            "pre_tags": ["<mark>"],
                            "post_tags": ["</mark>"],
                            "fragment_size": 160,
                            "number_of_fragments": 1
                        }
                    }
                },
                "size": 30
            }
            filters = []
            if lang and lang in ["vi", "en"]:
                filters.append({"term": {"lang": lang}})
            if lesson_path:
                filters.append({"term": {"lesson_path": lesson_path}})
            if filters:
                es_query["query"]["bool"]["filter"] = filters

            req = urllib.request.Request(
                f"{es_host}/aws_saa_subtitles/_search",
                data=json.dumps(es_query).encode("utf-8"),
                headers={"Content-Type": "application/json"}
            )
            resp = json.loads(urllib.request.urlopen(req, timeout=3).read().decode("utf-8"))
            hits = []
            q_lower = query_str.lower()
            for h in resp.get("hits", {}).get("hits", []):
                src = h["_source"]
                hl = h.get("highlight", {}).get("text", [src["text"]])
                snippet = hl[0] if hl else src["text"]

                exact_start = src["start_time"]
                cues = src.get("cues", [])
                for cue in cues:
                    if any(term in cue["text"].lower() for term in q_lower.split() if len(term) >= 2):
                        exact_start = cue["start"]
                        break

                hits.append({
                    "id": h["_id"],
                    "sectionIndex": src["section_index"],
                    "sectionTitle": src["section_title"],
                    "lessonTitle": src["lesson_title"],
                    "lessonPath": src["lesson_path"],
                    "lang": src["lang"],
                    "startTime": src["start_time"],
                    "exactStartTime": exact_start,
                    "endTime": src["end_time"],
                    "timestampStr": src["timestamp_str"],
                    "snippet": snippet,
                    "score": h["_score"]
                })
            return {"results": hits, "total": resp.get("hits", {}).get("total", {}).get("value", len(hits))}
        except Exception as e:
            return {"results": [], "total": 0, "error": str(e)}

    def serve_file(self, file_path, mime, is_head=False):
        if not os.path.exists(file_path):
            self.send_error(404, "File not found")
            return
        try:
            size = os.path.getsize(file_path)
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(size))
            self.end_headers()
            if not is_head:
                with open(file_path, "rb") as f:
                    while True:
                        buf = f.read(128 * 1024)
                        if not buf:
                            break
                        self.wfile.write(buf)
        except Exception as e:
            self.send_error(500, str(e))

    def serve_subtitle(self, file_path, is_head=False):
        try:
            with open(file_path, "r", encoding="utf-8", errors="ignore") as f:
                content = f.read()
            if file_path.endswith(".srt"):
                vtt_content = srt_to_vtt(content).encode("utf-8")
            else:
                vtt_content = content.encode("utf-8")

            self.send_response(200)
            self.send_header("Content-Type", "text/vtt; charset=utf-8")
            self.send_header("Content-Length", str(len(vtt_content)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            if not is_head:
                self.wfile.write(vtt_content)
        except Exception as e:
            self.send_error(500, str(e))

    def handle_export_notes(self, is_head=False):
        progress = load_progress()
        notes = progress.get("notes", {})
        course = scan_course()
        
        md_lines = ["# AWS SAA-C03 - Ghi Chú Học Tập\n"]
        for sec in course["sections"]:
            sec_has_notes = False
            sec_lines = [f"\n## {sec['title']}\n"]
            for lesson in sec["lessons"]:
                note = notes.get(lesson["id"])
                if note and note.strip():
                    sec_has_notes = True
                    sec_lines.append(f"### {lesson['title']}\n")
                    sec_lines.append(f"{note.strip()}\n")
            if sec_has_notes:
                md_lines.extend(sec_lines)
                
        if len(md_lines) == 1:
            md_lines.append("\n*Chưa có ghi chú nào được lưu.*")
            
        content = "\n".join(md_lines).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/markdown; charset=utf-8")
        self.send_header("Content-Disposition", 'attachment; filename="AWS_SAA_C03_Notes.md"')
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        if not is_head:
            self.wfile.write(content)

    def stream_file(self, safe_path, is_head=False):
        mime, _ = mimetypes.guess_type(safe_path)
        if not mime:
            mime = "application/octet-stream"
            
        file_size = os.path.getsize(safe_path)
        range_header = self.headers.get("Range")

        if not range_header or not range_header.startswith("bytes="):
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(file_size))
            self.send_header("Accept-Ranges", "bytes")
            self.end_headers()
            if not is_head:
                try:
                    with open(safe_path, "rb") as f:
                        while True:
                            buf = f.read(128 * 1024)
                            if not buf:
                                break
                            self.wfile.write(buf)
                except (BrokenPipeError, ConnectionResetError):
                    pass
            return

        try:
            ranges = range_header.strip()[6:].split("-")
            if ranges[0] == "":
                length = int(ranges[1])
                start = max(0, file_size - length)
                end = file_size - 1
            else:
                start = int(ranges[0])
                end = int(ranges[1]) if ranges[1] else file_size - 1
            
            end = min(end, file_size - 1)
            content_length = end - start + 1
        except Exception:
            self.send_error(416, "Requested Range Not Satisfiable")
            return

        self.send_response(206)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        self.send_header("Content-Length", str(content_length))
        self.send_header("Accept-Ranges", "bytes")
        self.end_headers()

        if not is_head:
            try:
                with open(safe_path, "rb") as f:
                    f.seek(start)
                    remaining = content_length
                    while remaining > 0:
                        chunk = f.read(min(remaining, 128 * 1024))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        remaining -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass

def main():
    chat_service.load_dotenv()
    chat_service.init_db()
    port = DEFAULT_PORT
    if len(sys.argv) > 1:
        try:
            port = int(sys.argv[1])
        except ValueError:
            pass

    server = None
    for p in range(port, port + 20):
        try:
            server = ThreadingHTTPServer(("0.0.0.0", p), StudyTrackerHandler)
            port = p
            break
        except OSError:
            continue

    if not server:
        print("[ERROR] Could not bind to any port.")
        sys.exit(1)

    print(f"============================================================")
    print(f" 🚀 AWS SAA-C03 Learning Hub is ready!")
    print(f" 👉 Open browser at: http://localhost:{port}")
    print(f"============================================================")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping server...")
        server.server_close()

if __name__ == "__main__":
    main()
