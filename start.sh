#!/usr/bin/env bash
# Khởi chạy AWS SAA-C03 Learning Hub (chỉ 1 lệnh duy nhất)

cd "$(dirname "$0")"
PORT="${1:-8080}"

echo "============================================================"
echo " 🚀 Khởi chạy AWS SAA-C03 Learning Hub tại port $PORT..."
echo " 👉 Mở trình duyệt: http://localhost:$PORT"
echo "============================================================"

python3 app/server.py "$PORT"
