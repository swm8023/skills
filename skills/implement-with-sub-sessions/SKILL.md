---
name: implement-with-sub-sessions
description: "Decompose an approved spec or confirmed contract into a Task DAG and coordinate parallel WheelMaker sub-sessions until verified and finalized. Use only when the user explicitly invokes implement-with-sub-sessions by name. Do not use for unresolved scope (scope), bugs/failures (debug), or single-session work (implement)."
disable-model-invocation: true
---

# implement-with-sub-sessions

父独占 `tasks.json`/`dag.md`、Git 整合与 `finalize`、`wiki` 与总报告；子会话按 `implement`（`source_kind: approved-task`）单票交付且不派生子会话。加载内置 `sub-session` 并用 `wheelmaker.session`，禁原生 `invoke_subagent`/`/swarm`/`spawn_agent`；不可用则停下询问是否改走 `implement`，不降级。校验器：`node <skill>/scripts/validate-dag.mjs`。

## 关口与续跑

核对四参（`source_kind`/`source`/`wiki_target`/`git_state`）或未完成 `docs/plans/<YYYY-MM-DD>-<slug>/tasks.json`，禁凭标签、草稿或“直接做”启动：`approved-spec` 须完整且获批/指令执行（缺状态行 `prepare` 后补记）；`confirmed-conversation` 须已确认（落 `brief.md`+`tasks.json`）；未完成 `tasks.json` 跑 `--frontier` 对齐 `list_children`/`status` 续推。未定 → `scope`；bug → `debug`；紧耦合无并行收益 → `implement`。

## 隔离与建图

按 `docs/user/git-preferences.md` 定模式与分支（缺失/含糊交 `git-workflow` `prepare`，不硬编码脚本）：
- **`shared-workspace`（UE 等大仓）**：禁 worktree、不支持或用户不开时**禁强开 worktree**，沿用允许分支不覆写；每票非空零重叠 `ownedFiles`；独占重型构建（UE UBT、共享产物目录）及公共头文件/注册表修改须 `blockedBy` 串行。
- **`worktree`（中小仓）**：按偏好路径与初始化脚本建子 worktree，须先建于项目根内且不嵌套在整合 worktree 内以满足 `spawn(cwd)`（偏好在根外则请确认改根内或降级 `shared-workspace`）。整合分支 `prepared` 继承，`unprepared` 调 `git-workflow` `prepare`（非 spec 需建分支但偏好沿用当前分支时经确认单次覆写、不回写配置）。

薄垂直切片拆票（大范围重构走 `expand→分批迁移→contract`），依 `--template` 落盘 `docs/plans/<YYYY-MM-DD>-<slug>/`（`tasks.json`/`T*.md`/`dag.md`/可选 `brief.md`），跑 `--check-files` 至 `ok: true`；展示 Mermaid、模式与波次等确认（“拆完直接跑”跳过），先 `checkpoint` 基线再派发。

## 派发、黑板与闲等

跑 `--frontier` 按 `nextStep` 推进；依 `sub-session` 建并 `spawn`（`worktree` 先建并初始化传 `cwd`，`shared-workspace` 直 `spawn`）。Prompt 仅传指针（Agy/Codex 通用）：加载 `implement`，传 `source_kind: approved-task`、`wiki_target: none`、`git_state: prepared` 与 `source`（`T*.md`、Spec/`brief.md`、`isolation` 及 `worktree` 根/分支/基线或 `ownedFiles`），先 `board_query(mode:"notes")`，按 `implement` Worker 结构回报即停。

- **黑板（`board_append`/`board_query`，不重复 `tasks.json`）**：`worktree` 播合流基线 commit 与跨票接口/类型/路径事实；`shared-workspace` 另播共享约束（契约冻结、扩权 `ownedFiles`、独占构建串行）。
- **防死锁 `wait`**：更新 `tasks.json` 后按 `activeTargets` 调一次 `wait(mode:"any")`；`status:"ready"` 立即转验收不停轮，仅 `status:"waiting"` 简报后结束本轮（零轮询）。

## 验收与合流

按唤醒 `Final target states` 用 `read_batch` 核对终态证据：
- **`worktree`**：验 commit 与主工作区干净；返工不删子 worktree 原地 `send`；通过则 rebase 整合 HEAD 后 `--ff-only`（机械冲突父修复测，语义冲突 `send` 回原 worktree）→ 删子 worktree/分支 → 更新 `tasks.json`/`dag.md` 并立即 `checkpoint` 保整合树干净。
- **`shared-workspace`**：验改动严守 `ownedFiles` 且零 Git 写，父**仅按该票 `ownedFiles` 精准 `checkpoint`**（禁 `git add -A`）；越界跑 `--check-expand <id> <files...>` 按 `nextAction` 执行（公共基础改动按需 `cancel` 兄弟票抽前驱票写黑板；推翻需求/架构假设回用户调 DAG）；失败/取消仅按该票 `ownedFiles` 审慎清理或上报，禁伤兄弟票。
- 跨票事实精简 `board_append`；关键前置失败致在途票过时即 `cancel`。重算 `--frontier` 循环至无待跑/在途票。

## 收尾

跑 `--frontier` 确认 `canFinalize: true` 且无残留子 worktree，在无并发窗口做整体验证（含 `shared-workspace` 推迟的独占构建与全量回归）；必需验收未过不得 `complete`。复核 `wiki_target` 调 `wiki` 同步。查 `git status -sb` 与 diff，调 `git-workflow` `finalize`（`complete` | `blocked` | `verification_failed`）后报各票状态、commit、验收证据、风险与 `finalize` 回执。
