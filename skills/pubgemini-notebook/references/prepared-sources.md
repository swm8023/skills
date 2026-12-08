# 准备 Gemini Notebook 来源

## 预览来源

从 Skill 目录运行 `node scripts/preview_sources.mjs`。用 `--wiki-dir` 选择递归目录，或重复传 `--wiki-page` 选择文章 ID 或链接。可以加上用户明确指定的 `--file` 和 `--url`。目录同步使用 `--sync`，且仅限单个 `--wiki-dir` 搭配已有 `--notebook`（不能同时传 `--file`、`--url` 或 `--new-notebook`）。需要为单篇提供目录绑定上下文时使用 `--directory-context`。用户明确要求记住目标时才传 `--remember-target`。目标恰选 `--notebook` 或 `--new-notebook` 之一。`--dir` 指 Hub 状态目录。

```text
node scripts/preview_sources.mjs --wiki-dir "Lessons/RustStudy" --new-notebook "Rust Knowledge"
node scripts/preview_sources.mjs --wiki-dir "Lessons/RustStudy" --sync --notebook "notebooks/<id>"
node scripts/preview_sources.mjs --file "docs/guide.md" --file "out/report.html" --asset-root "." --notebook "notebooks/<id>"
```

Wiki 的正文和配图来自当前启用的发布版本，普通文件由本机 `document read` 读取（排除含 `.` 开头目录段的隐藏路径、符号链接与 Hub 状态目录）。独立文件的配图按文档相对路径读取，默认限定在文件所在目录；项目 Markdown 引用上级目录中的图片时，可用 `--asset-root` 指定用户选定的项目根目录。远程图片保留为可点击链接，缺失本地图在预览里说明。

脚本只使用 Node 22 标准库，并在退出时清理临时输入与成品。PDF 使用本机 Chromium 离线生成，可用 `--browser` 或环境变量 `WHEELMAKER_NOTEBOOK_PDF_BROWSER` 指定 Chrome/Edge；Markdown、原文件和网页来源无需浏览器。脚本内部调用本机 Hub IPC，若沙箱环境返回 `PERMISSION_DENIED`，按执行器授权机制在沙箱外重试同一条命令。脚本返回 Hub 的预览和确认链接。

## 预览已经准备好的资料

为成品写一份 UTF-8 JSON 清单。清单和成品都放在 Hub 状态目录之外。将文件放在清单同目录或其子目录，用相对路径引用。每项包含稳定的 `key`、`displayName`、`type` 和一项 `file` 或公开 HTTPS `url`。文件项填写对应的 `mimeType`（省略时 Hub 按扩展名推断）。`description` 和 `dependencies` 用作预览说明。目录同步需要 `directory`。发布版 Wiki 成品还使用 `wikiPath` 和顶层 `revision`，保留与既有来源的对应关系。

生成文件可提供 `digest`，格式为 `sha256:` 加 64 位小写十六进制字符。PDF 渲染脚本用可重复的正文和嵌入资源计算这个值，使 PDF 生成时间的变化不会触发重复同步。Hub 按实际文件字节核验批准。

```json
{
  "version": 1,
  "sources": [
    {
      "key": "file:technology-overview",
      "displayName": "技术概览",
      "type": "Markdown",
      "mimeType": "text/markdown",
      "file": "overview.md"
    },
    {
      "key": "url:reference",
      "displayName": "参考资料",
      "type": "HTTPS URL",
      "url": "https://example.com/guide"
    }
  ]
}
```

```text
wheelmaker cmd --command gemini-notebook --action preview --manifest ./publication.json --notebook "notebooks/<id>"
```

确认针对 Hub 已暂存的精确数据和目标。使用 CLI 自动识别的当前会话，或通过 `--approval-session-id` 指定已知的当前 WheelMaker 会话。请用户在该对话发送预览返回的 `approvalReply`。通过 `status` 确认 Hub 已批准后使用同一计划 ID 发布。变更文件、目录范围或目标时，重新生成预览和确认消息。
