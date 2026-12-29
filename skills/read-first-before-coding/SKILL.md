---
name: read-first-before-coding
description: "TRIGGER — read FIRST, before running tests, editing code, or implementing changes, even when the user says 'fix it directly' or 'just build it': routes bugs/test failures to debug, unclear features/designs/reviews to scope, approved contracts to implement, and project docs/wiki updates to wiki. SKIP only for trivial read-only lookups or pure Q&A."
---

<SUBAGENT-STOP>
被派遣执行特定任务的 subagent 跳过本 skill。
</SUBAGENT-STOP>

# read-first-before-coding

- **加载与硬闸门**：命中适用 skill 后必须先加载/调用它，再按其流程执行。未形成获批契约前禁止直接改生产代码（“直接修/直接做”不等于方案批准）：新 bug / 测试或构建失败先走 `debug`（不走 `scope`、不直改）；未定需求 / 设计 / 范围不清的 review 先走 `scope`；已批准 spec / 确认契约 / `approved-fix` 走 `implement`（仅当用户明确要求拆 Task DAG、多子会话并发或续跑未完成 DAG 时走 `implement-multi-sessions`），且批准修复方案的消息优先走 `implement` 而非重回 `debug`。
- **Git 生命周期**：纯只读查询与对话不调 `git-workflow`；首次持久化写入受管仓库前 `prepare`、结束前 `finalize`。
- **项目知识库**：维护项目长期知识或 `docs/wiki` 时走 `wiki`。
