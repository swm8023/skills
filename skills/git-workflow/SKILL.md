---
name: git-workflow
description: 执行会持久化仓库修改的 Git 工作流。prepare 时读取 docs/user/git-preferences.md 并建立本次 Git 上下文，checkpoint 和 finalize 继承该上下文，管理 branch/worktree、同步、commit、push、merge 和 cleanup；配置缺失或行为不明确时初始化或逐项询问。
---

# Git 工作流

管理受管仓库持久化修改的 Git 生命周期，配置文件为 `<repo>/docs/user/git-preferences.md`。

## 边界与不叠加

- 纯只读调查、对话讨论与不落盘计划不调用本 skill；仓库外私有搜索索引不启动 Git 生命周期。
- 用户点名 `git-check` 后由其已授权清单管理的操作，以及 `pubwiki-markdown` 专用 helper 管理的数据仓库操作，不再叠加本 skill 的 `prepare`/`checkpoint`/`finalize`，禁止两套流程同时 stage、提交或收尾同一批变更。
- 首次持久化写入（spec、plan、wiki、测试、代码等）前必须完成 `prepare`；任务完成、取消、阻塞、验证失败或外部 handoff 前必须按真实结果完成 `finalize`。
- 同一任务的连续审阅与 Skill 转交只传 `git_state`：`prepared` 继承现有上下文与文件所有权，`unprepared` 在首次写入前 `prepare`；传入 `prepared` 但上下文缺失或不一致时停止并报告。
- 子会话编排（`implement-with-sub-sessions`）由父会话独占 `prepare`/`finalize`，严格遵循 `docs/user/git-preferences.md`（不硬编码脚本）：偏好禁用 worktree 时走 `shared-workspace`（禁强开 worktree、沿用允许的分支策略，父会话按 `ownedFiles` 精准 `checkpoint`，禁 `git add -A`）；启用 worktree 时按偏好路径与初始化脚本在项目根内建不嵌套子 worktree（需整合分支但偏好不建分支时，仅经确认单次覆写、不回写配置）；向子会话下发单次受限 `git_state: prepared`（`worktree` 仅许本地 commit、不重走 `prepare`/初始化、禁 `push`/`merge`/`cleanup`；`shared-workspace` 禁一切 Git 写操作）。

## 通用安全约束

- 调用须显式指定阶段（`prepare` / `checkpoint` / `finalize`），不得仅说“参考 Git 偏好”。
- `prepare` 固化本次生命周期的有效决策，`checkpoint`/`finalize` 直接继承；用户明确覆盖本次决策时只更新当前上下文，不回写长期配置。
- 同步判断前先刷新远端；push 后核对实际远端分支/SHA，不依赖陈旧 tracking ref。
- `prepare` 记录任务开始前已有的 modified、staged 和 untracked 文件；后续只处理本任务文件，存在任务外修改时禁止 `git add -A`。
- 会覆盖修改、存在语义歧义或不安全时暂停询问；删除未合并分支、丢弃修改、强制推送等破坏性操作须单独确认。

## 阶段

### prepare
1. 运行 `node <skill>/scripts/validate-preferences.mjs <repo>/docs/user/git-preferences.md` 并读取配置：
   - 配置有效、无冲突且本次所需项明确 → 直接固化决策，不提问、不回写。
   - 用户仅指定本次操作 → 直接覆盖当前上下文（即使长期配置缺失也不强迫先初始化七项，不回写配置；仅问本次必需的未决项，未授权动作不执行）。
   - 配置缺失需长期初始化、存在缺失/含糊/“待确认”/冲突，或用户要修改长期偏好 → 读取 [配置初始化与冲突处理](references/preferences-config.md)。
2. 检查仓库、branch、worktree、upstream、`git status -sb` 与实际远端状态，按 Sync 偏好刷新并同步。
3. 记录任务开始前已有修改（归属不明时询问），按 Branch/Worktree 偏好创建或沿用工作区。
4. 返回并保留：仓库根目录、branch、worktree、base/upstream、开始时已有修改，以及 Commit/Push/Merge/Cleanup 决策。

### checkpoint
1. 确认当前工作单元已有验证信号且通过；未通过则不提交。
2. 对照 `prepare` 检查 diff，仅 stage 当前工作单元文件并按 Commit 偏好提交或跳过；**不做最终 push、merge 或 cleanup**。
3. 返回 commit hash + subject，或“未提交”及原因。

### finalize
1. 接收真实任务结果（`complete` | `blocked` | `verification_failed` | `awaiting_review`）及验证结果。
2. 对照 `prepare` 检查 `git status -sb` 与 diff，仅在任务结果与 Commit 偏好允许时提交本任务文件。
3. 按 Sync、Push、Merge、Cleanup 偏好收尾；push 遇 non-fast-forward 时刷新远端，按偏好 rebase/merge 后重试一次，遇语义冲突则暂停询问。
4. 核对实际远端分支/SHA。
5. 返回：当前 branch/worktree、commit hash + subject、push 远端分支、merge/PR、cleanup，以及每个未执行动作的原因。
6. `finalize` 返回前不得声称持久化修改任务已完成；偏好要求的 commit/push 未完成时报告 `blocked` 或明确部分完成，不得无理由以“未提交”结束。
