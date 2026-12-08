# 准备 Gemini Notebook 来源

## 预览已发布的 Wiki

从 Skill 目录运行 `scripts/preview_wiki.py`，用 `--wiki-dir` 选择递归目录，或重复传 `--wiki-page` 选择文章 ID 或链接。需要为单篇提供目录绑定上下文时使用 `--directory-context`。用户明确要求同步目录时才传 `--sync`。用户明确要求记住目标时才传 `--remember-target`。

```text
python scripts/preview_wiki.py --wiki-dir "Lessons/RustStudy" --new-notebook "Rust Knowledge"
python scripts/preview_wiki.py --wiki-dir "Lessons/RustStudy" --sync --notebook "notebooks/<id>"
```

脚本通过本机 Wiki CLI 取得发布版本和已发布目录，并在该版本读取正文和引用资源。它调用 `prepare_wiki.py` 生成实际发送文件，在退出时清理临时输入和产物。只输出 Hub 的预览和确认链接。PDF 使用 Agent 环境可用的 Chromium 浏览器离线生成，可用 `--browser` 指定 Chrome 或 Edge 的可执行文件。Markdown 无需浏览器。

## 预览已经准备好的资料

为成品写一份 UTF-8 JSON 清单。清单和成品都放在 Hub 状态目录之外。将文件放在清单同目录或其子目录，用相对路径引用。每项包含稳定的 `key`、`displayName`、`type` 和一项 `file` 或公开 HTTPS `url`。文件项填写对应的 `mimeType`。`description` 和 `dependencies` 用作预览说明。目录同步需要 `directory`。发布版 Wiki 成品还使用 `wikiPath` 和顶层 `revision`，保留与既有来源的对应关系。

生成文件可提供 `digest`，格式为 `sha256:` 加 64 位小写十六进制字符。Wiki PDF 脚本用可重复的正文和嵌入资源计算这个值，使 PDF 生成时间的变化不会触发重复同步。Hub 按实际文件字节核验批准。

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

确认针对 Hub 已暂存的精确数据和目标。创建的预览与原始工作文件分开保存。变更文件、目录范围或目标时，重新生成预览并在原对话确认。
