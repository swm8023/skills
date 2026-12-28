---
name: implement-multi-sessions
description: Decompose an approved spec or converged discussion into a validated Task DAG and orchestrate parallel WheelMaker sub-sessions (using worktrees with spawn cwd when supported, or ownedFiles isolation with scope-expansion handshakes on shared workspaces) until verification and Git finalize complete.
---

# implement-multi-sessions

输入关口通过后声明：“我正在使用 implement-multi-sessions skill 将已确认范围拆为 Task DAG，并通过多子会话并发实施与合流。”

本 skill 将**父会话固定为唯一协调者（Coordinator）**：负责拆解 Task DAG、建立隔离环境、通过内置 `sub-session` 原语（`wheelmaker.session`）调度子会话、验收合流与最终 Git 收尾；每个子会话以 `implement`（`source_kind: approved-task`）独立完成单张 Task。

## 阶段 0：输入关口与断点续跑

接受三类已收敛输入，不强绑必须先落 Spec：
- **已批准 Spec**：具体 `docs/scope/<YYYY-MM-DD>-<slug>.md` 及批准/执行指令；
- **已收敛讨论条文**：当前对话中目标、决策边界与验收均已明确的方案共识；
- **未完成 DAG（断点续跑）**：已有 `docs/plans/<YYYY-MM-DD>-<slug>/tasks.json`。

入口核对：
1. 若需求或关键技术决策仍未收敛，停止拆解并返回 `scope` 或先澄清；若改动集中于少量紧密耦合文件且无并行收益，优先建议改用单会话 `implement`。
2. 若目标目录已有未完成 `tasks.json`，先运行 `node <skill>/scripts/validate-dag.mjs --frontier <tasks.json>`，结合 `wheelmaker.session` 的 `list_children` / `status` 对齐真实运行态，直接进入阶段 2/3 续跑，不重复拆票。

## 阶段 1：隔离模式、整合分支与 Task DAG

1. **判定隔离模式**（读取 `<repo>/docs/user/git-preferences.md` 与仓库事实，不硬编码项目脚本）：
   - **`worktree` 模式**：项目 Git 偏好启用/允许且仓库支持 `git worktree` 时默认采用；建子 worktree 时严格执行该项目 `git-preferences.md` 定义的规则（有初始化脚本就跑，未定义则跳过）。
   - **`shared-workspace` 模式**：项目偏好不允许/不使用 worktree、仓库不支持 worktree 或用户明确不开 worktree 时采用；每张 Task 必须声明非空精确 `ownedFiles`。
2. **接管或建立整合分支**：
   - 若上游已处于 feature 分支/worktree（`git_state: prepared`），直接继承为整合分支，不重复 `prepare`。
   - 若仍在基线分支（如 `main`），调用 `git-workflow` `prepare` 建立本任务专属整合分支 `feature/<slug>`（避免半成品中间提交直接进入基线）。
3. **拆解 Task DAG**（落盘到 `docs/plans/<YYYY-MM-DD>-<slug>/`）：
   - 优先按**可独立验收的薄垂直切片**拆 Task，每票适配单个干净上下文窗口，至少 1 张零 `blockedBy` 入口票。
   - **Wide Refactor 例外**：大范围机械重构不强塞垂直切片，改按 `expand → 分批迁移 → contract` 建边，确保批次间保持可编译/可测。
   - 落盘结构：
     - `tasks.json`：机器权威状态与 DAG（`version: 1`, `slug`, `goal`, `source`, `isolation`, `integrationBranch`, `tasks[]`）；每票包含 `id`、`title`、`file`、`blockedBy`、`mode`（`afk` | `hitl`）、`status`、`ownedFiles`、`acceptance`、`verify` 及可选 `agentType`/`model`/`effort`（先调 `capabilities` 核对）。
     - `T<NN>-<slug>.md`：每票独立小文件，写明目标、上下文指针、边界约束、验收标准与验证命令，禁止 `TBD`/`TODO` 等占位符。
     - `dag.md`：给人审阅的总览与 Mermaid 拓扑图。
     - `brief.md`：仅当入口为纯对话条文（无 Spec）时生成，固化已确认的目标、硬约束与设计条文作为全树共享基线。
4. **校验、确认与先提交**：
   - 运行 `node <skill>/scripts/validate-dag.mjs <tasks.json> --check-files`，必须通过无环检查、`shared-workspace` 并行写集零重叠检查及文件完整性检查。
   - 默认向用户展示 Mermaid DAG、隔离模式、并行波次与每票摘要，等待一句确认（用户明确说“拆完直接跑”时跳过）。
   - 确认后先调用 `git-workflow` `checkpoint`，**将 `tasks.json`、`dag.md`、`T*.md`（及 `brief.md`）提交到整合分支**，确保后续切出的子 worktree 均自带完整任务基线。

## 阶段 2：动态 Frontier 派发与异步闲等

1. **计算 Frontier**：运行 `node <skill>/scripts/validate-dag.mjs --frontier <tasks.json>` 获取所有就绪 Task。
2. **准备隔离环境并 `spawn` 子会话**：
   - **`worktree` 模式**：从整合分支最新 HEAD 切出 `.worktree/task-<slug>-<id>` 与分支 `task/<slug>-<id>`，按该项目 `git-preferences.md` 完成初始化（若有）；调用 `wheelmaker.session` `spawn` 时优先传入 `cwd` 为该子 worktree 路径（若运行环境不支持 `cwd`，在 Prompt 顶部强制锁定绝对路径 `WORKTREE_ROOT` 并在合流前核对主工作区干净）。
   - **`shared-workspace` 模式**：不切子 worktree，确认目标 `ownedFiles` 与所有 `running` Task 零重叠后直接 `spawn`。
   - **Context Pointer 精简 Prompt**：不复制大段父对话，只传权威指针与 Worker 契约：
     - 指示子会话直接进入 `implement`（`source_kind: approved-task`、`isolation: worktree | shared-workspace`、`git_state: prepared`）；
     - 传入 Spec/`brief.md` 路径、本票 `T<NN>-<slug>.md` 路径、目标工作区/分支或 `ownedFiles` 边界；
     - 显式禁止子会话修改 `tasks.json`/`dag.md`、禁止 `push`/`merge`/`cleanup`/`wiki`（`shared-workspace` 下禁止一切 Git 写操作）；
     - 提示先调 `board_query(mode: "notes")` 读取上游已落地接口事实，并在完成验证后按固定结构回报（commit 或改动文件、关键变更、验证命令与结果、跨票接口事实、未验证项/越界申请）即停止。
3. **独占状态更新与零轮询闲等**：
   - **`tasks.json` 仅由父会话在整合分支更新**，切勿让子会话写状态表。派发后记下 `status: "running"` 及 `sessionId`/`lastMessageId`/`branch`/`worktree`。
   - 只要仍有活跃子会话，调用一次 `wheelmaker.session` 的 **`wait(targets: [...所有活跃子会话], mode: "any", prompt: "按 implement-multi-sessions 核对刚完成的 Task、合流并推进下一批 frontier")`**，简短汇报后结束本轮进入完全闲等（绝不轮询；`hitl` 或审批/提问卡住时保持闲等，由用户通过 Wait Card 直达子会话处理；用户抢占后转为手动 Wait Card）。

## 阶段 3：唤醒验收、越界/冲突处理与合流

每次被 `wait` 唤醒后，用 `read_batch`（遇 `needsRead` 单读）核对刚结束子会话的交付结果与验证证据：

- **`worktree` 模式合流**：
  1. 核对子分支存在已验证 commit、改动契合本票验收且未污染主工作区。
  2. 验收有缺口或需返工：**不删子 worktree**，直接向原未关子会话 `send` 具体修改意见并挂回 `wait` 原地返工。
  3. 验收通过：将 `task/<slug>-<id>` 整合进整合分支（优先 rebase 到整合分支最新 HEAD 后 `--ff-only`；机械冲突父会话直接解决并复跑测试；语义冲突 `send` 回原未关子会话在原 worktree 解决并重跑测试），按需在整合分支跑轻量集成检查，随后删除该票子 worktree 与本地临时分支。
- **`shared-workspace` 模式合流与「越界申请」4 条处置规则**：
  1. 正常完成：核对所有改动严格落在 `ownedFiles` 内且子会话未触碰 Git，由父会话按 `ownedFiles` 精准执行 `git-workflow` `checkpoint`。
  2. **子会话因范围不足停止并提交「越界申请（`requestedFiles` + 原因）」**：
     - **无人竞争**（请求文件未被其他 `running` Task 占有）：将请求文件划入该票 `ownedFiles`、更新 `tasks.json`，`send` 授权继续完成；
     - **与运行中兄弟 Task 冲突**：保持该子会话暂停（不取消），待占有方完成并由父会话 `checkpoint` 后再划权并 `send` 唤醒；
     - **属多方共享的基础改动**（公共类型、核心签名、注册表等）：视影响对受影响兄弟票调用 `cancel` 止损，将该改动抽成独立前驱/收口 Task 先落盘并写黑板，再基于新基线推进；
     - **推翻原需求或架构假设**：暂停受影响分支，保留证据回到用户确认调整 DAG。
- **黑板同步与止损**：
  - 上游票验收通过且产生下游依赖的接口/类型/路径事实时，用 `board_append` 写入精简事实；
  - 若关键票失败导致正在执行的兄弟票已过时，立刻调用 `cancel(sessionId)` 止损并汇报原因。
- 更新整合分支 `tasks.json`（标记 `done`/`failed`/`blocked`、记录 `commit`）并按需刷新 `dag.md`，重算 `frontier` 派发新解锁 Task，直至无待跑票。

## 阶段 4：整体收尾

1. 全部必要 Task 均为 `done` 且不再存在残留子 worktree 后，父会话在整合分支执行整体验证与必要回归；任一必需验收失败或未执行时不得以 `complete` 结束。
2. 按 `scope` 的「wiki 落地判断」复核并调用 `wiki` 同步长期知识（无需更新则跳过）。
3. 检查整合分支 `git status -sb` 与 diff，调用 `git-workflow` `finalize`（传入真实结果 `complete` | `blocked` | `verification_failed`）。`finalize` 返回前不得报告持久化修改已完成。
4. 完成报告包含：各 Task 最终状态与 commit 列表、逐项验收证据、剩余风险，以及整合分支 `finalize` 的 branch/worktree/push/merge/cleanup 结果。
