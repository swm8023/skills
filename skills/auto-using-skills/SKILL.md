---
name: auto-using-skills
description: Use at the start of every task to select applicable skills. Routes bugs to debug and unclear changes to scope; never auto-selects manual-only review-spec or review-code.
---

<SUBAGENT-STOP>
被派遣执行特定任务的 subagent 跳过本 skill。
</SUBAGENT-STOP>

# auto-using-skills

## 核心规则

任何回复、澄清、读文件、写代码或运行命令前，先检查 skill；即使任务简单，只要有 1% 的可能适用，就用 Skill 工具读取当前版本，不凭记忆执行。想跳过时，停下重查。

用户指令始终优先；skill 规定怎么做，不覆盖用户明确的目标。读后发现不适用时，说明原因，继续检查其他 skill。

## 路由

按下表顺序判断；Git 生命周期与实施约束仍须遵守，不因前面命中而跳过。

| 顺序 | 条件与约束 | 目标 |
| --- | --- | --- |
| 1 | 用户点名时先调用。 | 用户点名的 skill |
| 2 | 遵守 `disable-model-invocation: true`、`agents/openai.yaml` 中的 `allow_implicit_invocation: false` 及手动触发声明。仅 `$skill-name`、`/skill-name` 或明确要求使用该 skill 算点名，普通的“review”“审查”“audit”不算。未点名就跳过受限 skill，继续后续路由；意图或 description 相似也不能绕过限制。 | — |
| 3 | 用户提供 WheelMaker session ID，要求继续、总结、交接，或未说明导出目的。 | `handoff` |
| 4 | spec 已获用户批准、scope 的对话内实施契约已确认，或 debug 的修复契约证据充分且获用户明确批准；默认单会话走 `implement`，用户明确要求拆为 Task DAG 或多子会话并发实施时走 `implement-multi-sessions`。bug 传 `source_kind: approved-fix`；优先于通用 bug 路由，即使确认消息再提“bug”“失败”或“修复”。 | `implement`、`implement-multi-sessions` |
| 5 | 尚无获批修复契约的新 bug：坏了、报错、测试或 build 失败、flaky、变慢、性能退化、行为不符预期。先调查，不走 scope，也不直接修。 | `debug` |
| 6 | 项目长期知识的沉淀、查找、整理、迁移及 `docs/wiki` 维护走 wiki；固定 WheelMaker Vault 的检索走 pubwiki-search，写入、发布走 pubwiki-markdown。按用户目标和已有路径选库，不同时启动两套写入流程。 | `wiki`、`pubwiki-search`、`pubwiki-markdown` |
| 7 | feature、行为设计、交互变更、新建系统、重构、规划或 review 的范围未定。 | `scope` |
| 8 | 只读调查、对话内澄清、不落盘计划不调用。首次持久化写入前须有 `prepare`；已验证的独立单元按需 `checkpoint`；任务结束或外部 handoff 前须 `finalize`。同任务跨 skill 继承 `git_state: prepared`，仅 `git_state: unprepared` 才 prepare。调用须注明阶段。偏好要求自动提交或推送时，完成动作或报告明确 blocker。 | `git-workflow` |
| 9 | 生产代码的新行为、重构、行为变更均须先满足第 4 项，将已确认契约交给 implement，由它建立 Git 所有权并执行内置测试先行契约；本项不是独立入口。bug 须由 debug 形成并获批 `approved-fix` 后交接，不在 debug 内或仅凭“确认”消息直接改生产代码。 | `implement` |
| 10 | description 命中当前任务时调用，仍受第 2 项限制。 | 匹配且可自动调用的 skill |

## 调用后

告诉用户 `Using [skill] to [purpose]`；有 checklist 就逐项登记 todo。严格执行 skill 后再回复用户。
