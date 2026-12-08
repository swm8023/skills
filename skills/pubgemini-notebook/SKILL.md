---
name: pubgemini-notebook
description: 将 WheelMaker 已发布的 Wiki 文章或目录、明确指定的文件、会话附件和公开网页发布到 Gemini Notebook。用户要求把资料加入 Notebook、同步已发布 Wiki 目录，或查询和继续这类发布时使用。
---

# PubGemini Notebook

用当前 Hub 的 `wheelmaker cmd --command gemini-notebook --action …` 查询、预览和发布。发布以用户在已登录的 WheelMaker 工作区确认的清单为准。由 Hub 读取发布版 Wiki、固定待发内容、保管授权并调用 Google。Skill 处理用户选择、预览和结果，只使用 CLI 返回的可发布信息。

## 选择资料和笔记本

- 用 `--action list --kind wiki-dirs` 查询当前 Hub 已启用 Wiki 的已发布目录，用 `--action list --kind notebooks` 查询当前账号拥有的笔记本。需要更多结果时，用 `--page-token` 传入 `nextPageToken`。明确指定共享笔记本时，按其资源 ID 或官方链接验证。
- 用户已指定目标时采用该目标。否则优先推荐最具体的目录绑定，再考虑上级目录绑定和项目主题。目录行的 `notebookId` 是已绑定目标。同名候选用资源 ID 或链接区分，交用户选择。只有用户明确希望以后沿用时才设置 `--remember-target`。
- 单篇可用发布版文档 ID 或链接。目录默认包含子目录。同步目录时加 `--sync`，以便识别已从 Wiki 移除的来源。根目录用 `.`。文件用明确的项目相对路径。其他设备的文件先作为现有会话附件传给 Hub，再用附件 ID 选择。网页只收用户明确选中的公开 HTTPS URL。
- 从发布目录清单确定 Wiki 范围。私人 Vault 内容、项目配置和凭据由 Hub 保管。遇到权限、路径或文件类型错误，报告 Hub 的结果，请用户改选可发布资料。Google 未连接、未配置或授权失效时，引导用户到同机 Desktop 的 Hub 设置连接 Google 账号。

## 在原对话预览并确认

调用 `--action preview`。为每项重复传 `--wiki-page`、`--file`、`--attachment` 或 `--url`，或者用 `--wiki-dir` 选择目录。文件和附件都需要 `--project-id`，附件还需要 `--session-id`。目标恰选 `--notebook` 或 `--new-notebook` 之一。给单篇指定选择或保存绑定所用的目录时，可加 `--directory-context`。`--dir` 指 Hub 状态目录，Wiki 目录使用 `--wiki-dir`。

```text
wheelmaker cmd --command gemini-notebook --action preview --wiki-dir "Architecture" --sync --notebook "notebooks/<id>"
wheelmaker cmd --command gemini-notebook --action preview --file "docs/summary.pdf" --project-id "<project-id>" --new-notebook "技术调研"
```

按 Hub 回传的清单概括目录、Wiki 版本、Google 账号和目标笔记本。每篇 Wiki 文章占一个来源。报告实际发送格式，只有随正文发送的图片才列为内嵌图。保留链接、图片省略、原文件元数据、跳过和待清理等会影响发布决定的说明。工作区的计划清单按「名称」「简介」「类型」「目标笔记本」展示逐项结果。

在展示计划的助手回复中放入 `confirmationUrl` 的 Markdown 链接，使用「查看发布清单」作链接文字，并写 `核对清单后，在当前对话回复「确认」`。收到回复后用 `--action status --plan-id <id>` 核对 Hub 登记的批准，再发起发布。若工作区未能关联这次回复，请用户用同一链接打开准确的计划进行核对与批准。资料、范围、账号或目标变更时重新预览和确认。

## 发布与续跑

- 工作区确认后，调用 `--action publish --plan-id <id>` 启动或恢复原计划。用 `--action status --job-id <id>` 查询，未收到 `jobId` 时用 `--action status --plan-id <id>`。过期计划需重新预览和确认。
- 更新项若显示「待移除旧来源」，将 Notebook 链接和待处理项交给用户在网页清理。用 `status` 检查旧 ID 是否已消失，再对有效的原计划调用 `publish`。Wiki 中已移除的条目只报告待清理。已导入项由 Hub 核对后复用。
- 按回执报告笔记本链接、已导入、已跳过、处理中、待清理、失败和结果待核对的条目。遇到结果待核对，先查原计划回执，并请用户核对 Notebook 中对应来源。保留原计划和来源 ID，避免另建计划重复发送。
