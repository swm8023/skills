---
name: pubgemini-notebook
description: 将已发布的 WheelMaker Wiki、用户选定的本地文件、会话附件或公开 HTTPS 网页导入 Gemini Notebook（NotebookLM）。也用于目录同步、查询回执和续跑发布。
---

# PubGemini Notebook

只向 Gemini Notebook 发布。Wiki 内容取自已发布版本。独立文件、附件、网页和配图根目录以用户选定的范围为准。私人 Wiki 源码、项目配置和凭据留在原有可信边界。Google 未连接或需要重新授权时，请用户打开与 Hub 同机的 Desktop，进入 Hub 设置处理。

全部 Hub 业务操作通过已注入的内置 `wheelmaker` 系统 MCP（`wiki` 与 `notebook` 工具）完成，不再调用旧的业务 CLI。

## 选择目标

- 查已发布 Wiki 目录与版本：调用 `wheelmaker` MCP 的 `wiki` 工具 `{"action": "list", "arguments": {"wikiDir": "...", "pageToken": "..."}}`（参数按需提供）。
- 查笔记本列表：调用 `wheelmaker` MCP 的 `notebook` 工具 `{"action": "list", "arguments": {"kind": "notebooks", "pageToken": "..."}}`。
- 查目录绑定：调用 `wheelmaker` MCP 的 `notebook` 工具 `{"action": "list", "arguments": {"kind": "bindings"}}`。

用户指定的目标优先（共享笔记本可按资源 ID 或官方链接预览）。推荐时从最具体的目录绑定查起，再考虑上级绑定和项目主题。同名项用资源 ID 或官方链接区分。用户明确希望以后沿用时才在预览中传 `rememberTarget: true`。

## 预览和确认

在 Skill 目录用 Node 22+ 准备成品清单，并调用 `wheelmaker` MCP `notebook` 工具的 `preview`：

1. **获取输入快照**（省略 `outputDir` 时由 Hub 自动分配 `<stateDir>/.tmp/mcp-exports/` 目录并返回 `path`）：
   - 已发布 Wiki 文章：先通过 `wiki` 工具 `list` 拿到固定 `revision` 与目标条目，再逐篇调用 `wiki` 工具 `{"action": "read", "arguments": {"wikiPage": "<id-or-link>", "revision": "<revision>"}}`，记录每篇返回的快照目录 `path`。
   - 本地文件（含项目内外 Markdown/HTML/PDF 等，或已取得本地副本的 Markdown/静态 HTML 附件）：逐个调用 `notebook` 工具 `{"action": "read_document", "arguments": {"file": "<path>", "assetRoot": "<可选授权配图根目录>"}}`，记录返回的快照目录 `path`。
2. **生成本地成品清单**（参数见 `node scripts/preview_sources.mjs --help`）：

   ```text
   node scripts/preview_sources.mjs --snapshot-dir "<path1>" --snapshot-dir "<path2>" --wiki-dir "Architecture" --revision "<revision>" --sync
   node scripts/preview_sources.mjs --snapshot-dir "<docSnap1>" --snapshot-dir "<docSnap2>" --url "https://example.com/reference"
   ```

   脚本渲染含图 Markdown/HTML 为成品文件，复制原始文件快照，并输出 `data.manifest`（`publication.json` 绝对路径）。
3. **提交预览并格式化展示**：
   - 清单来源：调用 `wheelmaker` MCP 的 `notebook` 工具 `{"action": "preview", "arguments": {"manifest": "<publication.json 路径>", "notebook": "notebooks/<id>", "sync": true, "rememberTarget": false}}`（新建笔记本改传 `newNotebook`；目录上下文可传 `directoryContext`）。
   - 其他支持的会话附件：直接调用 `notebook` 工具 `{"action": "preview", "arguments": {"attachments": ["<attachment-id>"], "projectId": "<project-id>", "sessionId": "<session-id>", "notebook": "notebooks/<id>"}}`（与 `manifest` 互斥，不可与脚本来源混在同一批次）。
   - 已有自备成品时可用[清单预览](references/prepared-sources.md)。
   - `approvalSessionId` 默认由 Hub 从当前 MCP 调用上下文 `_meta` 自动解析；仅当返回提示无法自动解析时，才显式传入已知的当前 WheelMaker 会话 ID。
   - 将 `notebook` 工具 `preview` 返回的 JSON（成功对象或错误对象）送入 `node scripts/format_preview.mjs`，并在助手回复中原样粘贴其输出。

原对话收到确认句后，调用 `notebook` 工具 `{"action": "status", "arguments": {"planId": "<id>"}}` 核对 `status: "approved"`。资料、范围、账号或目标变化时，重新预览并确认。生成本地临时清单目录后，如不再需要可在预览完成后清理。

## 发布和续跑

- 启动或恢复原计划：调用 `wheelmaker` MCP 的 `notebook` 工具 `{"action": "publish", "arguments": {"planId": "<id>"}}`。
- 查询回执：调用 `notebook` 工具 `{"action": "status", "arguments": {"jobId": "<id>"}}`，尚无 `jobId` 时改传 `planId`。计划过期时重新预览并确认。

旧来源确认仍在时，提供 Notebook 链接和来源让用户在网页清理。复查旧来源已消失后恢复原计划。Wiki 已移除的条目作为手动清理事项报告。结果待核对时，保留原计划和来源 ID，暂停重试，请用户在 Notebook 中核对对应来源。

根据回执报告 Notebook 链接、逐项结果和需要用户处理的事项。
