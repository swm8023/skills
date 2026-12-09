---
name: auto-using-skills
description: Use at the start of every task to select applicable skills. Routes bugs to debug and unclear changes to scope; never auto-selects manual-only review-spec or review-code.
---

<SUBAGENT-STOP>
如果你是作为 subagent 被派遣来执行某个特定任务，请跳过这个 skill。
</SUBAGENT-STOP>

# auto-using-skills

## 核心规则

在任何回复、澄清、读文件、写代码或运行命令之前，先检查 skill；哪怕只有 1% 可能适用也必须调用工具读取当前版本，不凭记忆执行，不因“任务简单”跳过。

用户指令始终最高优先级；skill 决定**怎么做**，不覆盖用户明确说的**做什么**。调用后若不适用，说明原因并继续检查其他 skill。

## 路由（按顺序判断）

1. **用户点名 skill**：用户以 `$skill-name`、`/skill-name` 或明确点名要求时，先读取并执行该 skill（即使因仅限手动触发未出现在默认列表）。
2. **仅限手动触发**：遵守 `disable-model-invocation: true`、`agents/openai.yaml` 中 `allow_implicit_invocation: false` 或仅限手动触发说明；普通的“review”“审查”“audit”不算点名，未点名时跳过它们并继续后续路由。
3. **WheelMaker session 默认交接**：提供 session ID 且要求继续、总结、交接或未说明导出目的时，调用 `handoff`。
4. **执行已确认契约**：用户已批准 spec、确认 `scope` 对话契约，或明确批准 `debug` 的证据充分修复契约时，调用 `implement`（bug 用 `source_kind: approved-fix`）。此项优先于第 5 条，即使确认消息再提“bug/失败/修复”。未满足契约与批准条件前，禁止直接修改生产代码（包括不得在 `debug` 内直接实施修复）。
5. **新的 bug / failure**：报告坏了、报错、测试/构建失败、flaky、变慢或非预期行为且尚无获批修复契约时，调用 `debug`；不跳过 `debug` 直接修，也不先走 `scope`。
6. **项目知识 / wiki**：维护 `docs/wiki` 用 `wiki`；固定 WheelMaker Vault 检索用 `pubwiki-search`，写/发布用 `pubwiki-markdown`。按目标与路径选定一套，不同时启动双写。
7. **未定需求**：加 feature、设计行为、改交互、新建系统、重构、规划或范围未清的审查，调用 `scope`。
8. **Git 工作流**：纯只读调查、对话澄清、不落盘计划不调 `git-workflow`。首次持久化写入前须 `prepare`；独立工作单元验证后按需 `checkpoint`；任务结束或外部 handoff 前须 `finalize`（`prepare` 不能替代 `finalize`；偏好要求自动提交/推送时须完成动作或给明确 blocker，不能仅写“未提交”结束）。调用须写明阶段；转交时 `git_state: prepared` 继承上下文，`unprepared` 才 `prepare`。
9. **其他匹配 skill**：description 命中当前任务即调用，但不得绕过第 2 条限制。

## 调用后

1. 向用户声明：`Using [skill] to [purpose]`。
2. skill 含 checklist 时逐项记为 todo，严格按内容执行后再回复。
