# 自备成品清单

为用户已选定的成品写 UTF-8 JSON。同一来源跨次使用相同 `key`。有非确定性元数据的生成文件可用来自正文和嵌入资源的稳定 `digest`，例如忽略 PDF 生成时间。Wiki 目录同步先通过 `wheelmaker` MCP 的 `wiki` 工具（`list` / `read`）取得快照，再用 `preview_sources.mjs` 生成带来源身份和版本的清单。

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

然后调用内置 `wheelmaker` 系统 MCP 的 `notebook` 工具提交预览，并将返回 JSON 交给 `node scripts/format_preview.mjs` 格式化输出：

```json
{
  "action": "preview",
  "arguments": {
    "manifest": "/abs/path/to/publication.json",
    "notebook": "notebooks/<id>"
  }
}
```
