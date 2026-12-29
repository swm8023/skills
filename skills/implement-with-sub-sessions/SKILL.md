---
name: implement-with-sub-sessions
description: "Decompose an approved spec or confirmed implementation contract into a validated Task DAG and coordinate parallel WheelMaker sub-sessions until integration, verification, and Git finalize complete. Use only when the user explicitly invokes implement-with-sub-sessions by name. Do not use for unresolved requirements or design (use scope), bugs/failures (use debug), or ordinary single-session implementation (use implement)."
disable-model-invocation: true
---

# implement-with-sub-sessions

父会话是唯一协调者（独占 `tasks.json`/`dag.md`、Git 整合与 `finalize`、`wiki` 与总报告）；子会话按 `implement`（`source_kind: approved-task`）独立完成单票且不再派生子会话。

调度前先加载内置 `sub-session` 并使用 `wheelmaker.session`，**禁止**用 Agy `invoke_subagent`/`/swarm` 或 Codex `spawn_agent` 替代 Worker；无 `wheelmaker.session` 时停止并询问是否改走单会话 `implement`，禁止静默降级。

## 阶段 0：输入关口与断点续跑

独立核对四参（`source_kind`、`source`、`wiki_target`、`git_state`）或既有未完成 `docs/plans/<YYYY-MM-DD>-<slug>/tasks.json`；禁止凭标签、草稿或“直接做”启动：
- `approved-spec`：核实 spec 存在、无未决项且有用户批准或明确执行指令（缺状态行时于 `prepare` 后补记 `> 状态：已批准 <日期>`）。
- `confirmed-conversation`：核实对话契约已收敛并获确认（本流程落盘 `brief.md` + `tasks.json`）。
- 断点续跑：对未完成 `tasks.json` 运行 `node <skill>/scripts/validate-dag.mjs <tasks.json> --frontier`，结合 `list_children`/`status` 对齐真实状态后直接进阶段 2/3。

需求/技术未定 → `scope`；未查明根因的 bug → `debug`；局部紧耦合无并行收益 → 建议单会话 `implement`。

## 阶段 1：Git 偏好、隔离模式与 Task DAG

1. **按 `<repo>/docs/user/git-preferences.md` 定隔离与分支**（缺失/含糊交 `git-workflow` `prepare` 澄清，不硬编码项目脚本）：
   - **`shared-workspace`（无 worktree，UE 等大仓）**：偏好禁用 worktree、仓库不支持或用户不开时**严禁强开 worktree**，沿用偏好允许的分支策略（不擅自覆写“不建分支”规则）；每票声明非空零重叠 `ownedFiles`。
   - **`worktree`（允许 worktree 的中小仓）**：严格按 `git-preferences.md` 的路径、依赖隔离与初始化脚本建子 worktree，且须满足 `spawn(cwd)` 硬约束——**先建于项目根内（如 `<repo-root>/.worktree/task-<slug>-<id>`）且不嵌套在整合 worktree 内**；若偏好指向项目根外，先请用户确认改建根内或降级 `shared-workspace`。
   - **整合分支**：`prepared` 直接继承；`unprepared` 调 `git-workflow` `prepare`（`worktree` 下若偏好默认不落 spec 不建分支而需 `feature/<slug>`，经用户确认做单次覆写，不回写配置）。
2. **拆解、校验与基线提交**（落盘 `docs/plans/<YYYY-MM-DD>-<slug>/`）：
   - 优先按单窗口可验收的薄垂直切片拆票；大范围机械重构按 `expand → 分批迁移 → contract` 建边保可编译可测。
   - **`shared-workspace` 防竞争**：将独占重型构建（如 UE UBT、共享构建产物目录）及公共基础头文件/注册表修改用 `blockedBy` 串行化，防并发写竞争与全量测试互染。
   - 依 `node <skill>/scripts/validate-dag.mjs --template` 落盘 `tasks.json`、`T<NN>-<slug>.md`、`dag.md`（纯对话加 `brief.md`），运行 `node <skill>/scripts/validate-dag.mjs <tasks.json> --check-files` 至 `ok: true`。
   - 展示 Mermaid DAG、隔离模式、波次与摘要等一句确认（用户明示“拆完直接跑”跳过）；确认后先 `git-workflow` `checkpoint` 基线再派发。

## 阶段 2：Frontier 派发、黑板与异步闲等

1. 跑 `node <skill>/scripts/validate-dag.mjs <tasks.json> --frontier` 取 `frontier` 与 `activeTargets`；首次 `spawn` 前查 `capabilities` 定 `agentType`，未指定 `model`/`effort` 时省略。
2. **准备隔离并 `spawn`**（按 `sub-session` 用幂等 `requestId`）：`worktree` 从整合 HEAD 于项目根内建并初始化子 worktree 后传 `cwd`；`shared-workspace` 直接 `spawn`。
   - **Worker Prompt（Agy/Codex 通用，仅传指针）**：指令加载 `implement`，传 `source_kind: approved-task`、`wiki_target: none`、`git_state: prepared` 与 `source` 任务包（`T*.md`、Spec/`brief.md`、`isolation` 及边界：`worktree` 根/`branch`/`baseCommit` 仅验证后本地 commit；或 `ownedFiles` 零 Git 写入且仅跑无独占构建冲突的局部检查）；要求先 `board_query(mode: "notes")`，禁改 `tasks.json`/`dag.md` 或派生子会话，按 `implement` 固定 Worker 结构回报即停。
3. **黑板分工（`board_append`/`board_query`，不重复 `tasks.json`）**：`worktree` 同步合流新基线 commit 与跨票接口/类型/路径事实；`shared-workspace` 另同步共享约束（公共契约冻结、扩权 `ownedFiles`、独占构建串行约定）。
4. **记账与防死锁 `wait`**：父会话独占更新 `tasks.json`，按 `activeTargets` 调一次 `wait(targets: activeTargets, mode: "any", prompt: "按 implement-with-sub-sessions 验收已完成 Task、合流并推进 frontier")`：
   - **`status: "ready"`**：**不得结束本轮**，立即进阶段 3 处理终态目标；
   - **`status: "waiting"`**：简报后结束本轮（零轮询，不取消待人工输入/审批子会话）。

## 阶段 3：唤醒验收、冲突/越界处置与合流

按唤醒附带的 `Final target states` 筛终态子会话，依 `sub-session` 调 `read_batch`（`needsRead` 单读）核对证据：

- **`worktree`**：
  1. 验子分支已验证 commit、验收与主工作区干净；返工不删子 worktree，直接 `send` 原会话并挂回 `wait`。
  2. 通过后将 `task/<slug>-<id>` 合入整合分支（优先 rebase 到最新 HEAD 再 `--ff-only`；机械冲突父修复测，语义冲突 `send` 原会话于原 worktree 解决重测），按需跑轻量集成检查，随后清理子 worktree 与临时分支。
  3. 更新 `tasks.json`（及刷新后的 `dag.md`）后立即 `git-workflow` `checkpoint`，保持整合工作区干净。
- **`shared-workspace`**：
  1. 正常完成：核实改动严守 `ownedFiles` 且零 Git 写入，父会话**仅按该票 `ownedFiles` 精准 `checkpoint`**（严禁 `git add -A` 卷入在途兄弟票改动）。
  2. 越界申请（`requestedFiles` + 原因）：先跑 `node <skill>/scripts/validate-dag.mjs <tasks.json> --check-expand <taskId> <files...>`：
     - `uncontested`：扩入 `ownedFiles`、更新 `tasks.json`（必要时 `board_append`）并 `send` 放行；
     - `wait_running_owner`：保持暂停，待占有方完成并由父会话精准 `checkpoint` 后划权 `send`；
     - `replan_planned_overlap` 或公共基础改动（核心头文件/签名/注册表）：按需 `cancel` 受影响兄弟票，补 `blockedBy` 或抽独立前驱/收口票落盘并写黑板；
     - 推翻需求或架构假设：暂停受影响分支，携证据回用户调 DAG。
  3. 失败/取消回滚：仅按该票 `ownedFiles` 审慎清理或保留现场上报，严禁误伤兄弟票改动。
- **黑板与止损**：验收产出跨票事实时精简 `board_append`；关键前置失败使在途兄弟票过时立刻 `cancel`。重算 `--frontier` 循环派发与 `wait`，直至无待跑/在途票。

## 阶段 4：整体收尾

1. 跑 `node <skill>/scripts/validate-dag.mjs <tasks.json> --frontier` 确认 `canFinalize: true` 且无残留子 worktree，在无并发写入的安全窗口执行整体验证（含 `shared-workspace` 推迟的独占重型构建与全量回归）；必需验收失败或未执行不得 `complete`。
2. 结合 `wiki_target` 与 `scope`「wiki 落地判断」复核并调 `wiki` 同步长期知识（无需则跳过）。
3. 核对 `git status -sb` 与 diff，调 `git-workflow` `finalize`（`complete` | `blocked` | `verification_failed`）；返回前不得宣称完成。报告须含各票状态与 commit、逐项验收证据、剩余风险及 `finalize` 回执。
