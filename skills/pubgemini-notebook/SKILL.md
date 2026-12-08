---
name: pubgemini-notebook
description: 将 WheelMaker 已发布的 Wiki 文章或目录、明确指定的文件、会话附件和公开网页发布到 Gemini Notebook。用户要求把资料加入 Notebook、同步已发布 Wiki 目录，或查询和继续这类发布时使用。
---

# PubGemini Notebook

用 WheelMaker CLI 查询目标并提交已准备好的来源。Skill 选择资料、决定格式并生成文件。Hub 固定待发清单和字节，核验用户在已登录工作区的批准，再调用 Google。 [准备脚本和清单格式](references/prepared-sources.md)

## 选择资料和笔记本

- 用 `wheelmaker cmd --command wiki --action list` 查看当前已发布的 Wiki 文章和目录。用 `--command gemini-notebook --action list --kind notebooks` 查拥有的笔记本，用 `--kind bindings` 查已有目录绑定。读取下一页使用 `--page-token`。用户指定共享笔记本时，可按其资源 ID 或官方链接预览。
- 用户已指定目标时采用该目标。否则优先推荐最具体的目录绑定，再考虑上级目录绑定和项目主题。同名候选用资源 ID 或链接区分。只有用户明确希望以后沿用时才设置 `--remember-target`。
- 单篇可用发布版文档 ID 或链接。目录默认包含子目录。同步目录时加 `--sync`，以便识别已从 Wiki 移除的来源。根目录用 `.`。独立文件使用用户明确指定、当前机器可读取的路径。网页使用用户选中的公开 HTTPS URL。
- 只从 Wiki 的发布版读取接口和用户选定的文件取材。私人 Vault、项目配置与 Google 凭据留在各自的可信边界。Google 未连接、未配置或授权失效时，引导用户到同机 Desktop 的 Hub 设置连接 Google 账号。

## 在原对话预览并确认

在 Skill 目录用 Node 22 运行 `scripts/preview_sources.mjs`。工具按来源生成成品并提交预览。Wiki 和本地 Markdown 使用同一条规则：有本地或内嵌图片引用时生成一份 PDF，其余使用 Markdown。独立 Markdown 无需改写时保留原文件。远程图片保留为可点击链接。一篇静态 HTML 生成一份 PDF。已有 PDF 等受支持文件原样提交，公开网址作为网页来源提交。

独立文件和公开网址分别用可重复的 `--file`、`--url`。独立文件的图片默认从文件所在目录读取。用户选定项目范围时，可用 `--asset-root` 指定该根目录。已有 PDF 等可以按会话附件 ID 直接预览，使用 Gemini CLI 的 `--attachment`、`--project-id` 和 `--session-id`。Markdown 或 HTML 附件需要先取得用户选定的本地副本，再走同一准备流程。

```text
node scripts/preview_sources.mjs --wiki-dir "Architecture" --sync --notebook "notebooks/<id>"
node scripts/preview_sources.mjs --file "docs/guide.md" --file "docs/summary.pdf" --url "https://example.com/reference" --notebook "notebooks/<id>"
```

按 Hub 回传的清单概括目录、Wiki 版本、Google 账号和目标笔记本。每篇 Wiki 文章占一个来源。报告实际发送格式，只有随正文发送的图片才列为内嵌图。保留链接、图片省略、原文件元数据、跳过和待清理等会影响发布决定的说明。工作区的计划清单按「名称」「简介」「类型」「目标笔记本」展示逐项结果。

在展示计划的助手回复中放入 `confirmationUrl` 的 Markdown 链接，使用「查看发布清单」作链接文字，并写 `核对清单后，在当前对话回复「确认」`。收到回复后用 `--action status --plan-id <id>` 核对 Hub 登记的批准，再发起发布。若工作区未能关联这次回复，请用户用同一链接打开准确的计划进行核对与批准。资料、范围、账号或目标变更时重新预览和确认。

## 发布与续跑

- 工作区确认后，调用 `--action publish --plan-id <id>` 启动或恢复原计划。用 `--action status --job-id <id>` 查询，未收到 `jobId` 时用 `--action status --plan-id <id>`。过期计划需重新预览和确认。
- 更新项若显示「待移除旧来源」，将 Notebook 链接和待处理项交给用户在网页清理。用 `status` 检查旧 ID 是否已消失，再对有效的原计划调用 `publish`。Wiki 中已移除的条目只报告待清理。已导入项由 Hub 核对后复用。
- 按回执报告笔记本链接、已导入、已跳过、处理中、待清理、失败和结果待核对的条目。遇到结果待核对，先查原计划回执，并请用户核对 Notebook 中对应来源。保留原计划和来源 ID，避免另建计划重复发送。
