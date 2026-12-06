#!/usr/bin/env python3
"""Extract Udemy-exported quiz HTML files into a clean normalized JSON file (app/quizzes.json)."""

import json
import os
import re
from typing import Any, Dict, List, Optional

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "quizzes.json")

QUIZ_DATA_RE = re.compile(r"const\s+quizData\s*=\s*(\{.*?\});\s*\r?\n", re.DOTALL)


def extract_quiz_from_html(file_path: str, lesson_id: str) -> Optional[Dict[str, Any]]:
    """Parse `const quizData = {...};` from a course quiz HTML file into a normalized dict."""
    with open(file_path, "r", encoding="utf-8", errors="replace") as f:
        content = f.read()

    match = QUIZ_DATA_RE.search(content)
    if not match:
        return None

    raw = json.loads(match.group(1))
    questions: List[Dict[str, Any]] = []

    for q in raw.get("questions", []):
        prompt = q.get("prompt") or {}
        answers = prompt.get("answers") or []
        feedbacks = prompt.get("feedbacks") or []
        correct_letters = q.get("correct_response") or []

        correct_indices: List[int] = []
        for letter in correct_letters:
            if isinstance(letter, str) and letter.strip():
                idx = ord(letter.strip().lower()[0]) - 97
                if 0 <= idx < len(answers):
                    correct_indices.append(idx)

        is_multi = (
            q.get("assessment_type") == "multi-select"
            or len(correct_indices) > 1
        )

        questions.append({
            "id": str(q.get("id", len(questions) + 1)),
            "isMulti": is_multi,
            "questionHtml": prompt.get("question") or q.get("question_plain") or "",
            "answersHtml": answers,
            "feedbacksHtml": feedbacks,
            "correctIndices": sorted(set(correct_indices)),
            "explanationHtml": prompt.get("explanation") or "",
        })

    pass_pct = raw.get("pass_percent")
    if not isinstance(pass_pct, (int, float)) or pass_pct <= 0:
        pass_pct = 70

    return {
        "lessonId": lesson_id,
        "quizId": raw.get("quiz_id"),
        "title": raw.get("quiz_title") or os.path.splitext(os.path.basename(file_path))[0],
        "description": raw.get("quiz_description") or "",
        "passPercent": pass_pct,
        "questions": questions,
    }


def extract_all(base_dir: str = BASE_DIR, out_file: str = OUT_FILE) -> Dict[str, Any]:
    """Scan all numbered course folders and write normalized quizzes to `app/quizzes.json`."""
    quizzes: Dict[str, Any] = {}
    total_questions = 0

    for entry in sorted(os.listdir(base_dir)):
        sec_path = os.path.join(base_dir, entry)
        if not os.path.isdir(sec_path) or not re.match(r"^\d+\s*-\s*", entry):
            continue

        for fname in sorted(os.listdir(sec_path)):
            if not fname.lower().endswith(".html") or "quiz" not in fname.lower():
                continue
            fpath = os.path.join(sec_path, fname)
            if not os.path.isfile(fpath):
                continue

            lesson_id = os.path.relpath(fpath, base_dir).replace(os.sep, "/")
            parsed = extract_quiz_from_html(fpath, lesson_id)
            if parsed:
                quizzes[lesson_id] = parsed
                total_questions += len(parsed["questions"])

    tmp_path = out_file + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(quizzes, f, indent=2, ensure_ascii=False)
    os.replace(tmp_path, out_file)

    print(f"Extracted {len(quizzes)} quizzes ({total_questions} questions) -> {out_file}")
    return quizzes


if __name__ == "__main__":
    extract_all()
