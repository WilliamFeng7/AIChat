#!/bin/bash
# 一键回归测试：起 mock 上游 + 本地 next dev（测试端口、dummy Key，绝不碰真实服务商），
# 跑完接口集成测试 + 并发压力测试后自动清理。
# 用法:  ./dev-tests/run.sh
set -u
cd "$(dirname "$0")/.."   # 项目根目录（nextchat/）

MOCK_PORT="${MOCK_PORT:-3198}"
APP_PORT="${APP_PORT:-3199}"
TEST_CODE="${TEST_CODE:-test-access-code}"
DATA_DIR="$(mktemp -d "${TMPDIR:-/tmp}/aichat-test.XXXXXXXX")" || exit 1
export TEST_DATA_DIR="$DATA_DIR"
MOCK="http://127.0.0.1:${MOCK_PORT}"
BASE="http://127.0.0.1:${APP_PORT}"

cleanup() {
  [ -n "${MOCK_PID:-}" ] && kill "$MOCK_PID" 2>/dev/null
  [ -n "${DEV_PID:-}" ] && kill "$DEV_PID" 2>/dev/null
  wait 2>/dev/null
  rm -rf "$DATA_DIR"
}
trap cleanup EXIT

# Do not stop an unrelated local preview that happens to use a test port.
for P in "$MOCK_PORT" "$APP_PORT"; do
  if lsof -nP -iTCP:"$P" -sTCP:LISTEN -t >/dev/null 2>&1; then
    echo "测试端口 $P 已被占用，请设置 MOCK_PORT / APP_PORT" >&2
    exit 1
  fi
done
node dev-tests/account-test.mjs --seed-legacy || exit 1

echo "==> 启动 mock 上游 :$MOCK_PORT"
MOCK_PORT="$MOCK_PORT" node dev-tests/mock-upstream.mjs > dev-tests/.mock.log 2>&1 &
MOCK_PID=$!

echo "==> 启动 next dev :${APP_PORT} (dummy Key, 指向 mock)"
DATA_DIR="$DATA_DIR" CODE="$TEST_CODE" \
  OPENAI_API_KEY="sk-server-dummy" BASE_URL="$MOCK" \
  TAVILY_API_KEY="test-search" TAVILY_API_URL="$MOCK/test-search" DEFAULT_MODEL="mock-model" ENFORCE_SAFE_OVERRIDE="1" \
  node node_modules/next/dist/bin/next dev -H 127.0.0.1 -p "$APP_PORT" > dev-tests/.nextdev.log 2>&1 &
DEV_PID=$!

echo "==> 等待服务就绪…"
ready=0
for i in $(seq 1 90); do
  sleep 1
  if curl -s --max-time 3 -o /dev/null -w "%{http_code}" "$BASE/api/config" | grep -q 200; then ready=1; break; fi
done
if [ "$ready" -ne 1 ]; then
  echo "!! next dev 90s 内未就绪，日志见 dev-tests/.nextdev.log"; tail -20 dev-tests/.nextdev.log; exit 1
fi

export TEST_BASE="$BASE" TEST_MOCK="$MOCK" TEST_CODE="$TEST_CODE"
echo "==> 运行账号及历史数据回归"
node dev-tests/account-test.mjs
ACCOUNT_RC=$?
node dev-tests/trial-test.mjs || exit 1
node dev-tests/flow-layout-test.mjs || exit 1
node dev-tests/organization-test.mjs || exit 1
node dev-tests/phillips-test.mjs || exit 1
node dev-tests/svg-test.mjs || exit 1
node dev-tests/context-test.mjs || exit 1
node dev-tests/teaching-test.mjs || exit 1
node dev-tests/response-notes-test.mjs || exit 1
echo "==> 运行接口集成测试"
node dev-tests/api-test.mjs
API_RC=$?
echo "==> 运行并发压力测试"
node dev-tests/stress-test.mjs
STRESS_RC=$?

if [ -n "${PLAYWRIGHT_MODULE:-}" ]; then
  node dev-tests/entry-ui-test.mjs || exit 1
  node dev-tests/chat-ui-test.mjs || exit 1
  node dev-tests/history-ui-test.mjs || exit 1
  node dev-tests/teaching-ui-test.mjs || exit 1
  node dev-tests/svg-ui-test.mjs || exit 1
  node dev-tests/motion-ui-test.mjs || exit 1
  node dev-tests/workspace-ui-test.mjs || exit 1
  node dev-tests/response-notes-ui-test.mjs || exit 1
fi

echo "==> 结果: 账号测试 rc=$ACCOUNT_RC, 接口测试 rc=$API_RC, 压力测试 rc=$STRESS_RC"
[ "$ACCOUNT_RC" -eq 0 ] && [ "$API_RC" -eq 0 ] && [ "$STRESS_RC" -eq 0 ] && exit 0 || exit 1
