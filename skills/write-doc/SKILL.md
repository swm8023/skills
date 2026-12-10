---
name: write-doc
description: 用户点名或工作流明确委托中文正文写作时使用。参考 Diátaxis、Google developer style、STE 和 Global English 的中文适用原则，完成起草、子代理优化和独立复核，按需使用 Mermaid 图示。
---

# write-doc

## 写作委托

从请求和授权材料明确读者、写作目标、事实依据、编辑范围和交付要求；可对照授权范围内同目录文档，资料缺口影响成稿时再澄清。各阶段沿用同一委托，按指定范围和形式交付。

## 流程

1. **读取参考**：先读 [write-technical](references/write-technical.md)，再读 [write-zh](references/write-zh.md)，按读者目标与文稿模式组织内容。
2. **起草正文与图示**：仅以已确认材料为依据按授权范围起草；需图示时读 [Mermaid](references/mermaid-diagrams/index.md) 及对应图类型参考。
3. **子代理优化与机械校验**：保留优化前稿件，将允许披露的稿件或授权路径、受众、编辑范围与材料交给子代理，按 [optimize-zh](references/optimize-zh.md) 优化（同一文稿顺序修改）。完成后运行 `node <skill>/scripts/check-doc.mjs [--before <原稿>] <成稿>` 校验受保护内容、标题层级与残留套话，并人工核查事实、限定与边界。
4. **独立子代理复核**：由未参与起草和优化的只读子代理按 [review-doc](references/review-doc.md) 分别检查成稿质量与流程证据；处理有依据的问题，实质修改后由原审阅者复查。
5. **交付**：返回用户要求的正文、文件修改或审阅意见；复核记录留在任务内部，仅说明影响交付的未解决问题或证据缺口。

子代理只执行受委托阶段，读取范围限于交接材料、授权路径与所需参考；Git 工作流与最终交付由主代理负责。子代理不可用时由主代理完成对应阶段并如实说明执行方式。
