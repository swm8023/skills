---
name: pubgemini-notebook
description: 将已发布的 WheelMaker Wiki、用户选定的本地文件、会话附件或公开 HTTPS 网页导入 Gemini Notebook（NotebookLM）。也用于目录同步、查询回执和续跑发布。
---

# PubGemini Notebook

只向 Gemini Notebook 发布。Wiki 内容取自已发布版本。独立文件、附件、网页和配图根目录以用户选定的范围为准。私人 Wiki 源码、项目配置和凭据留在原有可信边界。Google 未连接或需要重新授权时，请用户打开与 Hub 同机的 Desktop，进入 Hub 设置处理。

## 选择目标

用 `wheelmaker cmd --command wiki --action list` 查发布版，用 `wheelmaker cmd --command gemini-notebook --action list --kind notebooks` 查笔记本（翻页传 `--page-token`），或用 `--kind bindings` 查目录绑定。用户指定的目标优先（共享笔记本可按资源 ID 或官方链接预览）。推荐时从最具体的目录绑定查起，再考虑上级绑定和项目主题。同名项用资源 ID 或官方链接区分。用户明确希望以后沿用时才传 `--remember-target`。

## 预览和确认

在 Skill 目录用 Node 22+ 运行。来源参数见 `node scripts/preview_sources.mjs --help`。

```text
node scripts/preview_sources.mjs --wiki-dir "Architecture" --sync --notebook "notebooks/<id>" | node scripts/format_preview.mjs
node scripts/preview_sources.mjs --file "docs/guide.md" --file "docs/summary.pdf" --url "https://example.com/reference" --notebook "notebooks/<id>" | node scripts/format_preview.mjs
wheelmaker cmd --command gemini-notebook --action preview --attachment <attachment-id> --project-id <project-id> --session-id <session-id> --notebook "notebooks/<id>" | node scripts/format_preview.mjs
```

本地文件（含项目内外 Markdown/HTML/PDF 等）统一走 `preview_sources.mjs --file`。Markdown 或静态 HTML 附件先取得用户选定的本地副本再走 `--file`；其他支持的会话附件走 `--attachment`（与 `--manifest` 互斥，不可与脚本来源混在同一批次）。已有自备成品时可用[清单预览](references/prepared-sources.md)。CLI 需要会话 ID 时，给预览传 `--approval-session-id`，值为已知的当前 WheelMaker 会话 ID。沙箱内若返回 `PERMISSION_DENIED`，不要误判 Hub 未启动，使用执行器授权机制在沙箱外重试同一命令。

在助手回复中原样粘贴 `format_preview.mjs` 的输出。原对话收到确认句后，用 `--action status --plan-id <id>` 核对 `status: approved`。资料、范围、账号或目标变化时，重新预览并确认。

## 发布和续跑

用 `wheelmaker cmd --command gemini-notebook --action publish --plan-id <id>` 启动或恢复原计划。用 `--action status --job-id <id>` 查回执，尚无 `jobId` 时按 `--plan-id` 查询。计划过期时重新预览并确认。

旧来源确认仍在时，提供 Notebook 链接和来源让用户在网页清理。复查旧来源已消失后恢复原计划。Wiki 已移除的条目作为手动清理事项报告。结果待核对时，保留原计划和来源 ID，暂停重试，请用户在 Notebook 中核对对应来源。

根据回执报告 Notebook 链接、逐项结果和需要用户处理的事项。
