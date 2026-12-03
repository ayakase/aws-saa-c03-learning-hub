import os
import re
import json
import urllib.request
import urllib.error
from pathlib import Path

ES_HOST = os.environ.get("ES_HOST", "http://localhost:9200")
INDEX_NAME = "aws_saa_subtitles"

def parse_time(time_str):
    # 00:01:23,456 -> seconds float
    time_str = time_str.strip().replace(",", ".")
    parts = time_str.split(":")
    if len(parts) == 3:
        h, m, s = parts
        return float(h) * 3600 + float(m) * 60 + float(s)
    elif len(parts) == 2:
        m, s = parts
        return float(m) * 60 + float(s)
    return float(parts[0])

def format_time(seconds):
    s = int(seconds)
    h = s // 3600
    m = (s % 3600) // 60
    sec = s % 60
    if h > 0:
        return f"{h:02d}:{m:02d}:{sec:02d}"
    return f"{m:02d}:{sec:02d}"

def parse_srt(file_path):
    try:
        with open(file_path, "r", encoding="utf-8", errors="replace") as f:
            content = f.read()
    except Exception as e:
        print(f"Error reading {file_path}: {e}")
        return []

    cues = []
    # Match standard SRT block:
    # 1\n00:00:00,000 --> 00:00:03,000\nSome text\n\n
    pattern = re.compile(r'(\d+)\s*\r?\n(\d{2}:\d{2}:\d{2}[,\.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,\.]\d{3})\r?\n(.*?)(?=\r?\n\r?\n|\Z)', re.DOTALL)
    for match in pattern.finditer(content):
        _, start_s, end_s, text = match.groups()
        clean_text = " ".join(line.strip() for line in text.splitlines() if line.strip())
        if clean_text:
            start_sec = parse_time(start_s)
            end_sec = parse_time(end_s)
            cues.append({
                "start": start_sec,
                "end": end_sec,
                "text": clean_text
            })
    return cues

def chunk_cues(cues, target_duration=35.0, overlap_cues=2):
    """
    Chunk contiguous cues into ~35s speech chunks with overlap.
    """
    if not cues:
        return []
    
    chunks = []
    i = 0
    while i < len(cues):
        start_cue = cues[i]
        start_time = start_cue["start"]
        current_chunk_cues = []
        
        j = i
        while j < len(cues):
            cue = cues[j]
            current_chunk_cues.append(cue)
            # If we reached target duration or end of cues
            if (cue["end"] - start_time) >= target_duration and len(current_chunk_cues) >= 4:
                break
            j += 1
            
        end_time = current_chunk_cues[-1]["end"]
        joined_text = " ".join(c["text"] for c in current_chunk_cues)
        
        chunks.append({
            "start_time": start_time,
            "end_time": end_time,
            "timestamp_str": format_time(start_time),
            "text": joined_text,
            "cues": [{"start": c["start"], "end": c["end"], "text": c["text"]} for c in current_chunk_cues]
        })
        
        # Advance with overlap
        if j >= len(cues) - 1:
            break
        i = max(i + 1, j + 1 - overlap_cues)
        
    return chunks

def ensure_index():
    mapping = {
        "settings": {
            "number_of_shards": 1,
            "number_of_replicas": 0,
            "analysis": {
                "analyzer": {
                    "subtitle_analyzer": {
                        "type": "custom",
                        "tokenizer": "standard",
                        "filter": ["lowercase", "asciifolding"]
                    }
                }
            }
        },
        "mappings": {
            "properties": {
                "section_index": { "type": "integer" },
                "section_title": { "type": "keyword" },
                "lesson_title": { "type": "text" },
                "lesson_path": { "type": "keyword" },
                "lang": { "type": "keyword" },
                "start_time": { "type": "float" },
                "end_time": { "type": "float" },
                "timestamp_str": { "type": "keyword" },
                "text": { 
                    "type": "text", 
                    "analyzer": "subtitle_analyzer"
                },
                "cues": {
                    "type": "nested",
                    "properties": {
                        "start": { "type": "float" },
                        "end": { "type": "float" },
                        "text": { "type": "text" }
                    }
                }
            }
        }
    }

    # Delete if exists to recreate clean
    try:
        req = urllib.request.Request(f"{ES_HOST}/{INDEX_NAME}", method="DELETE")
        urllib.request.urlopen(req)
        print(f"Deleted old index '{INDEX_NAME}'.")
    except urllib.error.HTTPError:
        pass

    # Create index
    data = json.dumps(mapping).encode("utf-8")
    req = urllib.request.Request(
        f"{ES_HOST}/{INDEX_NAME}",
        data=data,
        headers={"Content-Type": "application/json"},
        method="PUT"
    )
    urllib.request.urlopen(req)
    print(f"Created index '{INDEX_NAME}'.")

def index_all(root_dir="."):
    ensure_index()
    
    # Scan all directories
    sections = sorted([d for d in os.listdir(root_dir) if os.path.isdir(os.path.join(root_dir, d)) and not d.startswith(".") and d != "app" and d != "node_modules"])
    
    total_docs = 0
    bulk_lines = []
    
    for s_idx, sec_name in enumerate(sections):
        sec_path = os.path.join(root_dir, sec_name)
        # Find all .srt files
        for fname in sorted(os.listdir(sec_path)):
            if fname.endswith(".srt"):
                lang = "vi" if fname.endswith("_vi.srt") else ("en" if fname.endswith("_en.srt") else "unknown")
                srt_path = os.path.join(sec_path, fname)
                
                # Derive matching video name
                base_name = fname
                for suffix in ["_vi.srt", "_en.srt", ".srt"]:
                    if base_name.endswith(suffix):
                        base_name = base_name[:-len(suffix)]
                        break
                
                video_name = base_name + ".mp4"
                video_path = os.path.join(sec_name, video_name)
                # Check if video exists or try without special chars
                if not os.path.exists(os.path.join(root_dir, video_path)):
                    # Try finding best matching mp4
                    mp4s = [f for f in os.listdir(sec_path) if f.endswith(".mp4") and f.startswith(base_name[:10])]
                    if mp4s:
                        video_path = os.path.join(sec_name, mp4s[0])
                        video_name = mp4s[0]
                
                cues = parse_srt(srt_path)
                if not cues:
                    continue
                
                chunks = chunk_cues(cues)
                for c_idx, chunk in enumerate(chunks):
                    doc_id = f"{s_idx:02d}_{base_name}_{lang}_{c_idx}"
                    doc = {
                        "section_index": s_idx,
                        "section_title": sec_name,
                        "lesson_title": base_name,
                        "lesson_path": video_path,
                        "lang": lang,
                        "start_time": chunk["start_time"],
                        "end_time": chunk["end_time"],
                        "timestamp_str": chunk["timestamp_str"],
                        "text": chunk["text"],
                        "cues": chunk["cues"]
                    }
                    
                    bulk_lines.append(json.dumps({"index": {"_index": INDEX_NAME, "_id": doc_id}}))
                    bulk_lines.append(json.dumps(doc))
                    total_docs += 1
                    
                    if len(bulk_lines) >= 1000:
                        payload = "\n".join(bulk_lines) + "\n"
                        req = urllib.request.Request(
                            f"{ES_HOST}/_bulk",
                            data=payload.encode("utf-8"),
                            headers={"Content-Type": "application/x-ndjson"},
                            method="POST"
                        )
                        urllib.request.urlopen(req)
                        bulk_lines = []
                        print(f"Indexed {total_docs} subtitle chunks...")

    if bulk_lines:
        payload = "\n".join(bulk_lines) + "\n"
        req = urllib.request.Request(
            f"{ES_HOST}/_bulk",
            data=payload.encode("utf-8"),
            headers={"Content-Type": "application/x-ndjson"},
            method="POST"
        )
        urllib.request.urlopen(req)
        
    # Refresh index
    req = urllib.request.Request(f"{ES_HOST}/{INDEX_NAME}/_refresh", method="POST")
    urllib.request.urlopen(req)
    
    print(f"DONE! Total {total_docs} subtitle chunks indexed successfully into Elasticsearch.")

if __name__ == "__main__":
    try:
        index_all(".")
    except urllib.error.URLError as e:
        print(f"Error connecting to Elasticsearch at {ES_HOST}: {e}")
        print("Hint: start Elasticsearch first with `docker compose up -d elasticsearch` (or set ES_HOST).")
        raise SystemExit(1)
