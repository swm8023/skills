---
name: pubwiki-markdown
description: 在固定的 WheelMaker Wiki Vault 中创建、导入、分类和发布笔记，维护标签。默认使用 Markdown 正文，用户明确指定时使用 HTML 正文。
---

# pubwiki-markdown

## 工作区和输入

- 固定工作区为 `~/.wheelmaker/wiki/data/`，也是 Wiki Git 根目录。先调用内置 `wheelmaker` 系统 MCP 的 `wiki` 工具：`{"action": "prepare"}`。首次准备可传用户已提供的 `gitUrl`，工具报缺少 URL 时再询问。准备失败时报告工具错误，由用户处理现有工作树或另行授权 Git 元数据维护。
- 需要对照已发布内容时，可调用 `wheelmaker` MCP 的 `wiki` 工具 `{"action": "list"}`（按需传 `wikiDir`、`pageToken`），再调用 `{"action": "read", "arguments": {"wikiPage": "<标识>", "revision": "<revision>"}}` 读取已发布快照（省略 `outputDir` 时由 Hub 自动分配 `<stateDir>/.tmp/mcp-exports/` 下的快照目录并返回 `path`）。可检查已确认的目标路径是否存在，同名文件的处理方式确认前保留原文件。
- 发布流程不得将私人 Wiki 源码、用户配置、项目路由或凭据交给固定导出引擎、Skill、浏览器或 Release Server。

## 准备候选稿

1. 用 `node <skill>/scripts/resolve-repo.mjs --source "<来源项目目录>"` 取得 repo 名。用户指定 remote 时加 `--remote "<名称>"`。解析失败时停下并报告。已有目标目录与名称不同时，沿用本次已确认的对应目录，或请用户确认映射。
2. 在可用材料中先查当前 repo，再查其他 repo。逐篇分类到 `content/<repo>/<directory>/`，优先复用规范目录、层级标签和相关笔记。新目录、新标签、重命名以及重复笔记的更新、合并或另建方案放进确认预览。目录导航由阅读器生成，勿创建目录 `index.md`。
3. 正文委托 [write-doc](../write-doc/SKILL.md)，交接读者、写作目标、编辑范围及写作所需的事实和候选稿。无法使用该 Skill 时说明情况并完成基础写作。用 [知识网络和图表](references/OBSIDIAN-WIKI-PATTERNS.md) 决定如何表达关系。编辑 Obsidian 专有语法时查[上游语法参考](references/obsidian-markdown/obsidian-format.md)，保留合法原语法和有意义的已有属性。
4. 在临时目录运行 `node <skill>/scripts/normalize-note.mjs --input "<源.md>" --output "<候选.md>"`，可传 `--title`、`--description`，缺少原始日期时可传 `--date`。当输出 `diagnostics.needsDescription` 时起草摘要交用户核对，勿直接拿标题后的段落充当摘要。新笔记采用输出的 `suggestedFilename`，导入默认保留源文件名。更新时将原 frontmatter 用作输入。
5. 批量导入、移动或格式转换时，为笔记和资源建立 `[{ "sourcePath": "...", "targetPath": "..." }]` JSON 映射。给规范化命令加 `--path-map "<映射.json>" --source-path "<来源逻辑路径>" --target-path "<目标逻辑路径>"`。核查输出的 `diagnostics.unresolved` 和 `diagnostics.collisions`，补查引用式链接、HTML 引用及任何工具未覆盖的语法。
6. 涉及 HTML 正文、图片或其他资源时读 [HTML 和资源](references/HTML-AND-ASSETS.md)。仅提供 HTML 来源时按 Markdown 导入，明确要求发布 HTML 正文时使用同名配对。已有页面仅变更元数据时沿用其正文格式。

## 一次预览确认

在同一份预览中给出以下内容，等待用户明确确认完整范围。当前请求或先前批准若覆盖实质相同的全部内容和操作，可以沿用。

- Frontmatter（含摘要）、正文变更、实际 repo、目录、标签及重复笔记的处理选项。
- 出链、反向链接建议、Obsidian 特性和图表的理由及验证状态、链接改写、未解析链接和冲突。
- 页面与资源的来源及精确增改移删路径，移动列出旧址和新址。包含本次涉及的 Markdown、配对 HTML 及资源依赖。
- 仅本地保存，或保存并发布。

用户提出发布可确定发布意图。尚未确认的内容、路径和处理方式仍须预览确认。确认前只在临时目录处理候选稿，禁止正式写入内容或资源、运行 Git add/commit/pull/push 或触发发布。若有准备阶段产生的更改，取消时如实报告。

## 执行与验收

1. 仅本地保存时，写入并核对已确认的精确文件。获准发布时，先调用 `wheelmaker` MCP `wiki` 工具 `{"action": "status"}` 查看 `publishMode`。仅在 `auto` 模式自动发布。若需保存并自动发布，在正式写入前调用 `{"action": "prepare", "arguments": {"sync": true}}`。同步导致相关已发布参考或目标状态实质变化时，重新核对并确认受影响的预览。
2. 获准保存并发布且模式为 `auto` 时，写入并验证同一批已确认文件，再调用 `wheelmaker` MCP `wiki` 工具 `{"action": "publish", "arguments": {"commit": true, "paths": ["<文件>", ...]}}` 发布。`paths` 列出每个实际变更文件的 `data/` 相对路径，包含移动和删除涉及的旧路径（可按需传 `message`、`gitUrl`）。已授权重新发布现有内容时调用 `{"action": "publish"}`。确认覆盖整个流程时直接执行。
3. 检查 MCP 返回的 `isError`、错误对象 `{code, message, data}` 和成功 JSON 字段。工具缺失或报错时报告实际结果，保留工作树和用户修改，勿绕过 `wheelmaker` MCP 自行 Git 发布或导出。若 `pushed` 为 true 后发布失败，先查发布结果和已推送的 `commit`。适合重试时调用 `{"action": "publish", "arguments": {"revision": "<commit>"}}` 发布同一提交。
4. 发布后使用已认证的线上入口核验成功，按本次变更检查目录、搜索、标签、正文、链接和附件。HTML 再查静态内容可搜索、图片加载、交互和 CDN 依赖。将实际验收结果、仍待确认的现象以及发生的部分写入或推送如实报告。
