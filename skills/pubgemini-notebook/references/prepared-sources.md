# 自备成品清单

为用户已选定的成品写 UTF-8 JSON。同一来源跨次使用相同 `key`。有非确定性元数据的生成文件可用来自正文和嵌入资源的稳定 `digest`，例如忽略 PDF 生成时间。Wiki 目录同步使用 `preview_sources.mjs`，由脚本从发布版生成带来源身份和版本的清单。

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
wheelmaker cmd --command gemini-notebook --action preview --manifest ./publication.json --notebook "notebooks/<id>" | node scripts/format_preview.mjs
```
