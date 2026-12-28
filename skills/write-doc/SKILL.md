---
name: write-doc
description: 仅在用户明确点名（$write-doc、/write-doc）或工作流明确委托中文正文写作时使用，不要因普通写作请求自动触发。参考 Diátaxis、Google developer style、STE 和 Global English 的中文适用原则，完成起草、子代理优化和独立复核，按需使用 Mermaid 图示。
---

# write-doc

## 写作委托

从请求和授权材料确定读者、目标、事实依据、编辑范围与交付要求，各阶段沿用。可比较授权的同目录文档；缺口影响成稿时才澄清。

## 流程

1. **读取参考。** 先读 [write-technical](references/write-technical.md)，再读 [write-zh](references/write-zh.md)，按读者目标与文稿用途组织内容。
2. **起草。** 依据已确认材料在授权范围内写作。需要图示时，读 [Mermaid](references/mermaid-diagrams/index.md) 及对应图类型参考，将图与正文一起组织。
3. **子代理优化。** 保留优化前稿件，仅交接允许披露的稿件或授权路径、受众、范围和必要材料，按 [optimize-zh](references/optimize-zh.md) 优化。等待完成后，对照核查事实、限定与受保护内容；同稿修改串行。
4. **独立复核。** 由未参与起草、优化的只读子代理按 [review-doc](references/review-doc.md) 检查成稿与流程证据。处理有依据的问题，实质修改后复查受影响内容。
5. **交付。** 按请求返回正文、文件修改或审阅意见，由调用方后续写入或发布。复核记录留在任务内部，只说明影响交付的未解决问题或证据缺口。

子代理只执行受委托阶段，只读交接材料、授权路径与所需参考；优化写回须有本次授权。Git 和最终交付由主代理负责。子代理不可用时，主代理补做并如实说明执行方式。

## 机械核对

文件改写后，主代理从本 skill 目录运行 [检查器](scripts/check-doc.mjs)，保存结果供复核：

```sh
node scripts/check-doc.mjs --before original.md --after edited.md
```

替换为实际文件路径。没有底稿时只检查成稿。仅在明确获准修改相应内容时使用检查器的 `--allow-*-edits` 选项。

检查器处理常见的顶层 Markdown，不是完整解析器；嵌套容器、HTML、显式 ID、表格数据、裸写命令与路径、引语和语义须人工对照。套话命中也须按文体与引用用途判断，不可据此强删。它不验证授权、事实、步骤位置、原始换行字节或流程执行；运行失败如实说明，不能把通过当成审校完成。
