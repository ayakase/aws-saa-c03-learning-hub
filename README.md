# AWS SAA-C03 Learning & Progress Tracker

Local web learning hub for organizing, streaming, tracking, and searching AWS Certified Solutions Architect Associate (SAA-C03) course videos, slides, quizzes, and bilingual subtitles.

## Features

- **Course Tree & Progress Tracking**: Tracks lesson completion, exact video playback position (`seeked`, `pause`, `beforeunload`), watched duration vs total duration, and section progress in `progress.json`.
- **Video.js 10 Player (`@videojs/react`)**: Modern player skin with HTTP 206 byte-range video streaming, speed presets (`0.75x` – `2x`), PiP, fullscreen, mobile responsive drawer, and WebVTT subtitles (`VI` / `EN` / drag-and-drop `.srt` or `.vtt`).
- **Timestamped Notes & Export**: Take Markdown notes per lesson with clickable `[mm:ss]` seek links and one-click export (`GET /api/export-notes`).
- **Elasticsearch Subtitle Search**: Full-text subtitle chunk search (`app/indexer.py` + `GET /api/search`) with highlighted snippets and exact-second click-to-seek.

## Setup & Run

### 1. Build the Frontend

```bash
cd app
npm install
npm run build
cd ..
```

### 2. Place Course Folders

Put your numbered course section folders (e.g. `01 - Introduction .../` containing `.mp4`, `.srt`, `.html`, `.url`) in the repository root alongside `start.sh`.

### 3. Start the Server

```bash
./start.sh
```

Open `http://localhost:8080` in your browser.

### 4. (Optional) Start Elasticsearch & Index Subtitles

This repo includes a single-node Elasticsearch setup in `docker-compose.yml`:

```bash
docker compose up -d elasticsearch
```

Wait until the container becomes healthy (`docker compose ps`), then index all `.srt` subtitle files:

```bash
python3 app/indexer.py
```

Or run the indexer via Docker Compose without needing Python on the host:

```bash
docker compose --profile index run --rm indexer
```

> If port `9200` is already in use, copy `.env.example` to `.env` (or pass env vars inline) with a different `ES_PORT` and `ES_HOST` (for example `ES_PORT=9201` and `ES_HOST=http://localhost:9201`).
