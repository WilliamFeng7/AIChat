#!/bin/bash
cd "$(dirname "$0")"
echo "==============================="
echo "  ChatGPT 克隆 启动中..."
echo "  浏览器将在几秒后自动打开"
echo "  关闭本窗口即停止服务"
echo "==============================="
( sleep 6; open http://localhost:3100 ) &
npm run dev -- --port 3100
