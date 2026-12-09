#!/usr/bin/env bash
# 虹启智AI指挥中心 - 一键启动脚本 (Windows / Git Bash)
# 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹
#
# 用法:
#   ./start.sh            同时启动后端(3001) 与 前端(5173)
#   ./start.sh backend    只启动后端
#   ./start.sh frontend   只启动前端

set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
BACKEND="$ROOT/backend"
FRONTEND="$ROOT/frontend"

# 后端需要的原生编译环境变量 (本机 VS2022 BuildTools)
BUILD="/c/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools"
MSVC="$BUILD/VC/Tools/MSVC/14.44.35207"
SDK="/c/Program Files (x86)/Windows Kits/10"
WINVER="10.0.26100.0"
export VCINSTALLDIR="$BUILD/VC"
export VSCMD_VER="17.14.35207"
export WindowsSDKVersion="$WINVER"
export INCLUDE="$MSVC/include;$SDK/Include/$WINVER/ucrt;$SDK/Include/$WINVER/um;$SDK/Include/$WINVER/shared"
export LIB="$MSVC/lib/x64;$SDK/Lib/$WINVER/ucrt/x64;$SDK/Lib/$WINVER/um/x64"

MODE="${1:-all}"

if [ "$MODE" = "backend" ] || [ "$MODE" = "all" ]; then
  echo "==> 启动后端 (端口 3001) ..."
  cd "$BACKEND"
  if [ ! -f .env ]; then cp .env.example .env; fi
  if [ ! -d node_modules ]; then npm install --no-audit --no-fund --ignore-scripts; fi
  # 若 better-sqlite3 未编译则补一次
  if ! node -e "require('better-sqlite3')" 2>/dev/null; then
    echo "==> 编译 better-sqlite3 ..."
    (cd node_modules/better-sqlite3 && node "C:/Users/Administrator/.workbuddy/binaries/node/versions/22.23.4-6/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js" rebuild --release)
  fi
  npx tsx src/index.ts &
  BACK_PID=$!
fi

if [ "$MODE" = "frontend" ] || [ "$MODE" = "all" ]; then
  echo "==> 启动前端 (端口 5173) ..."
  cd "$FRONTEND"
  if [ ! -d node_modules ]; then npm install --no-audit --no-fund; fi
  if [ "$MODE" = "frontend" ]; then
    npx vite
  else
    npx vite &
    FRONT_PID=$!
  fi
fi

if [ "$MODE" = "all" ]; then
  echo "==> 已启动: 后端 $BACK_PID / 前端 $FRONT_PID"
  echo "==> 前端访问 http://localhost:5173  后端 http://localhost:3001"
  wait
fi