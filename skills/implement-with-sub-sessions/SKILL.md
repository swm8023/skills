---
name: implement-with-sub-sessions
description: "Decompose an approved spec or confirmed contract into a Task DAG and coordinate parallel WheelMaker sub-sessions until verified and finalized. Use only when the user explicitly invokes implement-with-sub-sessions by name. Do not use for unresolved scope (scope), bugs/failures (debug), or single-session work (implement)."
disable-model-invocation: true
---

# implement-with-sub-sessions

父独占 `tasks.json`/`dag.md`、整合与 `finalize`、`wiki` 及总报告；子按 `implement`（`approved-task`）单票交付且不派生子会话。用内置 `sub-session` 与 `wheelmaker.session`，禁 `invoke_subagent`/`/swarm`/`spawn_agent`，不可用停问是否改走 `implement`，不降级。校验：`node <skill>/scripts/validate-dag.mjs`。

## 关口与建图

核对四参（`source_kind`/`source`/`wiki_target`/`git_state`）或未完成 `docs/plans/<YYYY-MM-DD>-<slug>/tasks.json`，禁凭标签、草稿或“直接做”启动（spec 缺状态行 `prepare` 后补记；纯对话落 `brief.md`+`tasks.json`；续跑则 `--frontier` 对齐 `list_children`/`status`）。未定→`scope`；bug→`debug`；紧耦合→`implement`。

按 `docs/user/git-preferences.md` 与 `git-workflow` 定隔离（`worktree`/`shared-workspace`）和分支：偏好 worktree 在根外先确认改根内或降级 `shared-workspace`；`shared-workspace` 建图用 `blockedBy` 串行独占重型构建（UE UBT、共享产物）与公共头文件/注册表。薄垂直切片（大重构 `expand→迁移→contract`）依 `--template` 落盘并跑 `--check-files` 至 `ok: true`；示 Mermaid 与波次等确认（“拆完直接跑”跳过），先 `checkpoint` 基线。

## 派发、黑板与合流

跑 `--frontier` 按 `nextStep`/`actionHint` 推进：一票一新子会话（`title` 带票号，透传可选 `agentType`/`model`/`effort`），多票就绪按批并发 `spawn`（`worktree` 按偏好初始化传 `cwd`）后统挂一次 `wait`；仅返工/语义冲突/越界放行向原 `sessionId` `send`。Prompt 仅传指针（Agy/Codex 通用，交 `implement` `approved-task` 并先 `board_query(mode:"notes")`）。

- **黑板（`board_append`/`board_query`）**：仅播合流基线 commit、跨票接口事实与共享约束，不重复 `tasks.json`。
- **唤醒与合流**：按 `Final target states` 用 `read_batch`（`needsRead` 补 `read`）核对证据。`worktree` 返工不删目录原地 `send`，通过则 rebase 整合 HEAD 后 `--ff-only`（语义冲突 `send` 回原 worktree）并清子 worktree/分支；`shared-workspace` 越界跑 `--check-expand <id> <files...>` 按 `nextAction` 处置，失败/取消仅按单票 `ownedFiles` 审慎清理。公共基础失败或变更致在途票过时即 `cancel`；更新 `tasks.json`/`dag.md` 后立即独立 `checkpoint`，再重算 `--frontier` 循环。

## 收尾

`--frontier` 确认 `canFinalize: true` 且无残留 worktree → 无并发窗口整体验证 → 复核 `wiki_target` 调 `wiki` → `git-workflow` `finalize`（`complete` | `blocked` | `verification_failed`）后报各票状态、commit、验收、风险与回执。
