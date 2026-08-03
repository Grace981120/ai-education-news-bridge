# Daily News Bridge

飞书原生长连接机器人：接收包含资讯链接的消息，以链接为线索全网检索同一事件的权威来源，用 AI 生成“AI 教育产品经理视角”的结构化分析、核心摘要、小红书封面式知识卡片、中英热词与 English Expressions，在指定 Wiki 的 `Daily 资讯` 目录下创建或合并文档，并把文档链接回复到原消息。

## 目录规划

bridge 会在 `DAILY_WIKI_URL` 对应节点下按需创建：

```text
Daily 资讯
├── 00 使用说明与索引（建议人工维护入口说明）
├── 01 友商动态 / 单篇资讯
├── 02 AI 教育行业 / 单篇资讯
├── 03 政策动态 / 单篇资讯
├── 04 前沿论文 / 详细论文拆解
├── 05 教育新词热词 / 单篇资讯
└── 06 AI 创意设计 / 单篇资讯
```

同一政策、产品发布或活动即使来自不同转发、解读或报道，也会归一为同一个规范事件：优先保留官方原文或一手发布，并自动更新已有沉淀。完全相同的链接或正文再次投递时，仍会先询问是否需要另建文档。

“前沿论文”使用独立模板，包含期刊与热度依据、标题、作者、发表时间、DOI、核心论点或理论模型、理论贡献、理论基础、研究设计、关键发现与结论、产品启示，以及中英核心术语和英文表达。公开 PDF 会在大小限制内自动提取正文。

## 前置配置

1. 安装 Node.js 20.12+、Python 3、Codex CLI（或准备 OpenAI API）和 `lark-cli`。
2. 在飞书开放平台创建企业自建应用并启用机器人。
3. 事件订阅选择“使用长连接接收事件”，订阅 `im.message.receive_v1`。
4. 给应用开通并发布至少这些权限：接收消息、发送消息、读取 Wiki 节点、创建 Wiki 节点、读取/编辑云文档。以 CLI 的缺失 scope 提示为准补齐最小权限。
5. 把机器人加入目标会话。Wiki 写入有两种方式：`LARK_CONTENT_IDENTITY=user` 使用当前授权用户的节点级权限；`bot` 则需要把应用加入目标 Wiki 知识空间并授予编辑权限。
6. 完成 `lark-cli config init`，使用上述应用的 App ID / App Secret。混合模式下事件和回复使用 bot 身份，Wiki 与文档写入使用当前用户 OAuth。

## 启动

```bash
cp .env.example .env
# 编辑 .env，填入自己的 Wiki 地址和可选配置
npm test
npm run setup
npm start
```

`npm run setup` 只需执行一次，用于创建索引页和 7 个分类入口。看到 `Daily News Bridge 已连接` 后，在飞书里给机器人发送一个或多个 HTTP(S) 链接，或直接上传 PDF 文件附件即可。本机 `file://` 链接和磁盘路径不会被读取。

处理完成后，机器人会在回复中附上核心摘要和 3 条要点。随后可直接用中文追问最近一篇资讯；上下文默认保留 24 小时，新资讯完成后自动切换。

### macOS 常驻运行（推荐）

仅用 `npm start` 启动时，终端关闭或电脑重启后机器人会离线。首次确认可用后，执行：

```bash
npm run service:install
```

这会安装当前用户的 `launchd` 服务：登录后自动启动、异常退出自动重启。日志写入 `.data/logs/bridge.stdout.log` 和 `.data/logs/bridge.stderr.log`。安装后无需保留终端窗口。

默认 `AI_BACKEND=codex`，复用本机 Codex 登录状态；不会把凭证写进项目。如需服务器部署，可改为 `AI_BACKEND=openai`，并显式配置 `OPENAI_API_KEY` 与 `OPENAI_MODEL`。

## 安全说明

- `.env`、`.data/`、日志、状态文件和生成卡片均已加入 `.gitignore`，不要强制提交。
- 不要把 App Secret、OAuth token、用户 open_id、消息 ID 或真实 Wiki token 写入源码、Issue 或日志示例。
- 公开部署前建议设置 `ALLOWED_SENDER_IDS`，限制可触发机器人处理流程的用户。

## 运行约束

- 当前正文提取支持公开可访问的 HTML、文本、XML、JSON 和 PDF；部分 DOI 页面被拦截时会回退到 Crossref 元数据。需要登录、无法绕过的强反爬页面和音视频链接会在回复中标注失败。
- 网页正文最多读取 `MAX_SOURCE_CHARS` 字符；单条消息最多处理 `MAX_URLS_PER_MESSAGE` 个链接。
- `.data/state.json` 保存事件处理状态，避免长连接重投造成重复文档。
- 相同链接或相同正文再次投递时，机器人会先返回已有文档并询问；只有用户回复“仍要新建”才创建带“再次沉淀 HH:mm:ss”后缀的独立页面。不同链接若经检索确认属于同一事件，则自动合并更新已有文档。
- 停止服务请使用 `Ctrl+C` 或 `SIGTERM`，不要 `kill -9`，以便长连接正常清理。
