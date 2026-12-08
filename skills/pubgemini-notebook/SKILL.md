---
name: pubgemini-notebook
description: 将 WheelMaker 已发布的 Wiki 文章或目录、用户明确指定的本地文件（含项目内外 Markdown/HTML/PDF 等）、会话附件或公开 HTTPS 网页发布到 Gemini Notebook（原 NotebookLM），不写回 Wiki。用户要求把资料导入 Notebook、同步已发布 Wiki 目录，或查询、续跑和核对这类发布时使用。
---

# PubGemini Notebook

用 WheelMaker CLI 查询目标并提交已准备好的来源，只发布到 Gemini Notebook，不写回 Wiki。Skill 选择资料、决定格式并生成文件；Hub 固定待发清单和字节，核验用户在已登录工作区的批准，再调用 Google。 [准备脚本和清单格式](references/prepared-sources.md)

## 选择资料和笔记本

- 用 `wheelmaker cmd --command wiki --action list` 查看当前已发布的 Wiki 文章和目录。用 `--command gemini-notebook --action list --kind notebooks` 查拥有的笔记本，用 `--kind bindings` 查已有目录绑定。读取下一页使用 `--page-token`。用户指定共享笔记本时，可按其资源 ID 或官方链接预览。
- 用户已指定目标时采用该目标。否则优先推荐最具体的目录绑定，再考虑上级目录绑定和项目主题。同名候选用资源 ID 或链接区分。只有用户明确希望以后沿用时才设置 `--remember-target`。
- 单篇可用发布版文档 ID 或链接；目录默认包含子目录，根目录用 `.`。同步目录加 `--sync`，仅用于**单个 `--wiki-dir` + 已有 `--notebook`**，不可混入 `--file`、`--url` 或 `--new-notebook`。独立文件使用用户明确指定、当前机器可读取的路径；网页使用用户选中的公开 HTTPS URL。
- 只从 Wiki 发布版读取接口和用户选定的文件取材；私人 Vault、项目配置与 Google 凭据留在各自可信边界。Google 未连接、未配置或授权失效时，引导用户到同机 Desktop 的 Hub 设置连接 Google 账号。
- `wiki` 和 `gemini-notebook` 命令通过本机 Hub IPC 执行。若在沙箱中返回 `PERMISSION_DENIED`，说明当前执行账户无权连接本机 Hub 入口，不要误判 Hub 未启动或未配置，应使用执行器授权机制在沙箱外重试同一条命令。
- 预览绑定到当前 WheelMaker 会话。CLI 可以从 Codex 会话环境取得会话 ID。需要明确指定时，用 `--approval-session-id` 传入已知的当前 WheelMaker 会话 ID。

## 在原对话预览并确认

按来源类型选择预览入口：

- **Wiki、本地文件（项目内外）或公开 HTTPS 网页**：在 Skill 目录用 Node 22 运行 `scripts/preview_sources.mjs`，工具按统一规则生成成品并提交预览：
  - Wiki 与本地 Markdown：有本地或内嵌图片引用时生成一份 PDF，其余发 Markdown（无远程图且无需改写时保留原文件；远程图片保留为可点击链接）。
  - 静态 HTML（含 Wiki 配对 HTML）：每篇生成一份 PDF。
  - 已有 PDF 等受支持文件原样提交，公开网址作为网页来源提交。
  - 本地文件自动排除含 `.` 开头目录段的隐藏路径（如 `.git`、`.worktree`）；配图默认只读文件所在目录，引用上级/项目内配图时用 `--asset-root` 指定用户选定的根目录。生成 PDF 使用本机 Chrome/Edge（可用 `--browser` 或环境变量 `WHEELMAKER_NOTEBOOK_PDF_BROWSER` 指定）；纯文字 Markdown、原文件和网址无需浏览器。
- **会话附件**：已有 PDF 等非 Markdown/HTML 附件直接调用 `wheelmaker cmd --command gemini-notebook --action preview --attachment <id> --project-id <id> --session-id <id>`（`--attachment` 与 `--manifest` 互斥，不可与脚本来源混在同一批次）。Markdown 或 HTML 附件先取得用户选定的本地副本，再走 `scripts/preview_sources.mjs`。

```text
node scripts/preview_sources.mjs --wiki-dir "Architecture" --sync --notebook "notebooks/<id>"
node scripts/preview_sources.mjs --file "docs/guide.md" --file "docs/summary.pdf" --url "https://example.com/reference" --notebook "notebooks/<id>"
```

在助手回复中用普通 Markdown 表格显示「名称」「简介」「类型」「目标笔记本」。按 Hub 返回的计划逐项填写，每篇 Wiki 文章或独立来源一行，使用实际发送格式。在表格上方注明 Google 账号、目标是否新建，以及适用的 Wiki 目录和版本。图片、链接和引用说明按实际处理方式在表格下汇总。需要用户处理的缺图、待移除和待清理事项单独简短说明。

把 Hub 返回的 `approvalReply` 放在表格之后，请用户在原对话原样发送这条消息。收到回复后，用 `--action status --plan-id <id>` 核对 Hub 已批准，再发起发布。资料、范围、账号或目标变更时，重新预览并请用户确认新的计划。

## 发布与续跑

- Hub 确认批准后，调用 `--action publish --plan-id <id>` 启动或恢复原计划。用 `--action status --job-id <id>` 查询，未收到 `jobId` 时用 `--action status --plan-id <id>`。过期计划需重新预览和确认。
- 更新项若显示「待移除旧来源」，将 Notebook 链接和待处理项交给用户在网页清理。用 `status` 检查旧 ID 是否已消失，再对有效的原计划调用 `publish`。Wiki 中已移除的条目只报告待清理。已导入项由 Hub 核对后复用。
- 按回执报告笔记本链接、已导入、已跳过、处理中、待清理、失败和结果待核对的条目。遇到结果待核对，先查原计划回执，并请用户核对 Notebook 中对应来源。保留原计划和来源 ID，避免另建计划重复发送。
