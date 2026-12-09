# 虹启智AI指挥中心

一套**完整的前后端 AI 指挥中心**，从零手写：登录注册、AI 实时对话（SSE 流式 + 工具调用）、异步指令任务调度、文件管理、仪表盘统计。前后端分离，本地 SQLite 存储，支持多 AI 提供商（OpenAI 兼容）。

> 署名：晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹

---

## 目录结构

```
虹启智AI指挥中心/
├── backend/                    Express + TypeScript + better-sqlite3
│   ├── src/
│   │   ├── index.ts            服务入口（Express + Socket.IO + 优雅退出）
│   │   ├── config/             环境配置（多 AI 提供商）
│   │   ├── models/database.ts  数据库层（惰性 prepared statement）
│   │   ├── middleware/auth.ts  JWT 认证
│   │   ├── services/ai.ts      AI 服务（流式 + 工具调用）
│   │   ├── services/executor.ts 异步指令执行器
│   │   ├── routes/            auth / sessions / chat / commands / settings / files
│   │   └── socket.ts          Socket.IO 实时层
│   └── .env.example
├── frontend/                   Vite + React + TypeScript + Zustand
│   ├── src/
│   │   ├── pages/             Login / Chat / Commands / Dashboard / Settings
│   │   ├── stores/            auth + app 状态
│   │   ├── services/api.ts    封装 fetch + SSE 流式 + token
│   │   └── hooks/useSocket.ts Socket.IO 连接
└── start.sh                    一键启动（自动处理原生编译）
```

## 技术栈

| 层 | 选型 |
| --- | --- |
| 后端 | Express 4 + TypeScript + better-sqlite3 + Socket.IO + JWT + OpenAI SDK |
| 前端 | Vite + React 18 + TypeScript + Zustand + Tailwind + socket.io-client |
| 数据库 | SQLite（本地文件，零外部依赖） |
| AI | OpenAI 兼容协议，默认硅基流动 / 本地 Ollama |

## 快速开始

前置：Node ≥ 20，本机装 Visual Studio 2022 Build Tools（编译 better-sqlite3）。

```bash
# 1. 配置 AI Key（可选，不配也能跑 UI，AI 调用会降级报错）
cd backend && cp .env.example .env && 编辑填入 AI_API_KEY

# 2. 一键启动
cd ../..
./start.sh
# 前端 http://localhost:5173   后端 http://localhost:3001
```

手动分别启动：

```bash
# 后端
cd backend && npm install && npx tsx src/index.ts

# 前端（另开终端）
cd frontend && npm install && npx vite
```

> 原生模块编译：若 `better-sqlite3` 编译失败，`start.sh` 会自动注入 VS2022 BuildTools 环境（VCINSTALLDIR / VSCMD_VER / WindowsSDKVersion）重新编译。

## 核心 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | /api/auth/register | 注册 |
| POST | /api/auth/login | 登录（返回 JWT） |
| GET | /api/auth/me | 当前用户 |
| GET/POST | /api/sessions | 会话列表 / 新建 |
| GET/PATCH/DELETE | /api/sessions/:id | 会话详情 / 更新 / 删除 |
| POST | /api/chat | AI 对话（SSE 流式 + 工具调用） |
| GET/POST | /api/commands | 指令列表 / 创建 |
| POST | /api/commands/:id/execute | 调度执行指令 |
| GET | /api/settings/providers | 可用 AI 提供商 |
| GET | /api/settings/stats | 仪表盘统计 |
| POST | /api/files | 文件上传 |
| GET/POST | /api/workflows | 工作流列表 / 创建（串并行+条件分支+定时） |
| GET/PATCH/DELETE | /api/workflows/:id | 详情 / 启停 / 删除 |
| POST | /api/workflows/:id/run | 手动触发工作流 |

## Agent 能力与可靠性（v1.1 升级）

- **统一工具集**：计算、用户统计、会话查询、笔记写入等 6 个真实工具（无 eval、路径白名单、越权拦截）
- **共享 Agent 内核**：流式/非流式/指令执行器统一多轮工具循环，工具调用链闭环落库
- **记忆系统**：用户画像注入 + 长会话提取式摘要压缩（工具轮边界对齐，不破坏 OpenAI 协议）
- **工作流编排**：拓扑分批并行、条件分支（`步骤.contains(文本)`）、精简 cron 定时（`*/15 * * * *`、`30 9 * * *`、`@daily`、`@hourly`）
- **可靠性**：SQLite VACUUM INTO 每日快照（保留 7 份）、启动时自动认领崩溃遗留任务、SSE 解析状态机容错

### 验证脚本（零外部依赖，可重复运行）
```bash
cd backend
npx tsx src/scripts/verify-tools.ts        # 工具集 12 项
npx tsx src/scripts/verify-agent.ts        # Agent 循环 4 项
npx tsx src/scripts/verify-executor.ts     # 指令执行器 4 项
npx tsx src/scripts/verify-memory.ts       # 记忆系统 7 项
npx tsx src/scripts/verify-workflow.ts     # 工作流 7 项
npx tsx src/scripts/verify-reliability.ts  # 备份与崩溃认领 4 项
npx tsx src/scripts/verify-sse.ts          # SSE 状态机 8 项
```

## 安全说明

- 全接口 JWT 鉴权，认证接口带速率限制（登录 20/15min）。
- 密码 bcrypt(12) 哈希，不明文存储。
- `.env` 已 gitignore，真实 Key 不进版本库。
- 默认端口本地回环，生产部署需加 HTTPS 与反向代理。

---

© 晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 负责人 吴赐虹
