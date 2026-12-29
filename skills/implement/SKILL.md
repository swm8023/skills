---
name: implement
description: Implement approved product, code, or bug-fix work end to end after the user has approved a spec, confirmed scope's in-conversation implementation contract, or approved debug's evidence-backed fix contract. Create new persisted plans only for spec-backed work, then execute, verify, and complete the configured Git workflow. Do not use while requirements, root cause, or approval are unresolved.
---

# implement

输入关口通过后声明：“我正在使用 implement skill 来规划并实施这份已确认范围的工作。”计划是执行所需的内部工作项，不是单独出口（除非用户明确只要计划文本）。

## 输入关口（规划或 Git prepare 前独立核对）

只接受四个参数，不传单独的 approval 参数：
- `source_kind`：`approved-spec` | `confirmed-conversation` | `approved-fix` | `approved-task`
- `source`：spec 路径、当前对话已确认实施契约、debug 已证实并获批修复契约，或 `implement-with-sub-sessions` 派发的单票任务包（`T<NN>-<slug>.md`、Spec/`brief.md` 指针、`isolation` 边界与受限 Git 授权）
- `wiki_target`：AI 自行确定的 wiki 目标或 `none`（无需用户单独确认）
- `git_state`：`prepared` | `unprepared`

不得仅凭 `source_kind` 标签、调用方声明、用户最初的“修一下”、同意总体方向或选择出口认定已获授权；入口不满足时只做只读核对并返回对应工作流，不建计划、不调 `git-workflow prepare`、不改代码：
- **`approved-spec`**：先读取并核对具体 spec 内容及既有批准或当前明确执行该 spec 的指令。用户明确要求执行或当前对话已有批准即视为授权，不因状态行缺失/待批准而重问（在 `prepare` 后补记 `> 状态：已批准 <日期>`）；当前用户的明确限制（如仅审阅）优先于旧状态行，禁止无授权自行批准。缺少 spec、存在实质未决需求或无授权 → 返回 `scope`。
- **`confirmed-conversation`**：核对当前对话中已完整呈现的实施契约及用户明确确认（会话中断后无法恢复，不得凭残缺记忆执行）。缺失、未确认或有实质未决项 → 返回 `scope` 继续。
- **`approved-fix`**：核对 debug 已证实的根因、证据、repro、fix scope、验收、验证、风险、诊断产物及**诊断结论后的**用户明确批准（最初修复请求不是方案批准；会话中断后无法恢复）。缺失或越界 → 返回 `debug`。
- **`approved-task`**：由 `implement-with-sub-sessions` 父会话派发，须含 `T<NN>-<slug>.md`、Spec/`brief.md`、`isolation` 边界（`worktree` 根/分支/基线或 `ownedFiles`）、`wiki_target: none` 与受限 `git_state: prepared`；缺件或边界不明时停止回报父会话，不退回 `scope`。

## 阶段 1：加载、审查与接管 Git

1. 以 `source` 为唯一事实来源，不生成中间契约副本，不重复请求已有批准：
   - `approved-spec` / `confirmed-conversation`：决策基线为硬约束，功能/技术设计为可按代码事实细化的基线，预估改动面仅作探索起点，验收与验证证据为完成条件。
   - `approved-fix`：根因与 fix scope 为修复边界，修复方案为实施基线，acceptance、原始 repro、回归测试与相关测试为完成条件。
   - `approved-task`：先读 Task 文件与 Spec/`brief.md` 指针（并按需调 `board_query(mode: "notes")` 对齐黑板）；严守隔离边界，不修改 `tasks.json` / `dag.md`，不自行扩大范围，不派生子会话。
2. 检查范围完整性：多个独立子系统须拆成多个 spec/plan；仅在需改变需求/技术决策、修复边界、验收或引入新实质风险时回到用户，局部实现结构、精确文件与任务顺序自行按仓库事实确定。
3. 接管 Git：`prepared` 时核对并继承上游 `prepare` 上下文与文件所有权（含 debug 诊断产物），不重复 `prepare`、不重选分支/worktree，不一致则停止汇报（`approved-task` 子会话按父会话下发的受限 `prepared` 包核对当前分支/工作区，不重走 `prepare` 或配置初始化）；`unprepared` 时在首次持久化写入前调用 `git-workflow` `prepare`。

## 阶段 2：形成执行计划

- **`approved-spec`**：
  - 沿用用户指定的既有 spec 路径，不为格式重建 spec；默认 plan 写入 `docs/plans/<YYYY-MM-DD>-<slug>/plan-<slug|part>.md`（目录已有 plan 时先读再决定更新复用或新建，不盲目覆盖/删除）。
  - 计划面向零上下文执行者：按可独立验证的工作单元拆分，每项写明精确文件、关键代码/命令、预期输出、验收和独立 checkpoint；不适用 RED/GREEN 时用具体基线、检查步骤和预期结果替换，不伪造失败测试。
  - 必填骨架：
    ```markdown
    # <Feature Name> Implementation Plan

    > **For agentic workers:** REQUIRED SKILL: Use implement to execute this plan task-by-task. Respect the handed-off git_state: inherit prepared, otherwise prepare; use git-workflow for checkpoint/finalize. Steps use checkbox (`- [ ]`) syntax for tracking.

    **Goal:** <一句话目标>
    **Scope Source:** <spec 路径>
    **Architecture:** <2-3 句实现方案>
    **Tech Stack:** <关键技术栈>
    **Verification:** <主验证命令或检查>
    ---
    ### Task N: <组件或行为>
    **Files:** Create / Modify / Test/Verify 精确路径
    **Acceptance:** <可观察结果>
    - [ ] **Step 1..K:** 具体测试/基线、最小实现、验证命令与预期输出、Git checkpoint
    ```
  - 写完后运行 `node <skill>/scripts/validate-plan.mjs <plan>` 消除占位符/格式缺失，并对照 `source` 核查覆盖度、一致性和依赖顺序；通过后调用 `git-workflow` `checkpoint` 仅处理该 plan 及本单元文档。
- **`confirmed-conversation`**：只用对话 Todo 记录任务、步骤与验证，不创建 `docs/scope/` 或 `docs/plans/`。
- **`approved-fix`**：只用对话 Todo（不建 spec/plan），从原始 repro 开始、以重跑原始 repro + 回归 + 相关测试结束；只做根因修复，不扩展功能或无关重构，把 debug 诊断产物纳入文件所有权。
- **`approved-task`**：只用对话 Todo（不建 `docs/plans/`）。`worktree` 限子 worktree/分支内读写测试与本地 commit；`shared-workspace` 零 Git 写操作、严守 `ownedFiles` 且仅跑无独占构建冲突的定向局部检查。

## 验证执行契约

验证由本 skill 直接拥有，方法与变更相称，证明 `source` 的可观察验收：
- **新行为与缺陷修复**：能可靠自动化时执行 **RED → GREEN → REFACTOR & 回归**——先写聚焦可观察行为的最小失败测试（或复用 `approved-fix` 的原始 repro/诊断脚本/已授权人工步骤，不重问验证批准），确认因缺失功能或已证实根因而失败而非语法/环境报错；再写最小生产代码使其通过（失败修实现不削弱测试）；最后在 GREEN 后重构并跑原始 repro 与相关回归。
- **保行为重构**：先跑现有行为测试确认基线（不足则补基线），不人为制造失败，重构后跑相关回归。
- **纯文档、元数据、文件镜像、非行为配置整理**：跑结构、引用、内容一致性或格式检查，记录 RED/GREEN 不适用原因，不伪造失败测试。
- **低影响/视觉/交互变化**：可用针对性验证、截图或人工步骤，实施前写明基线、步骤与判断标准；无自动化 RED 本身不是批准缺口，可在不削弱验收前提下选用替代验证并说明理由，不伪称运行过自动化测试。
- **必需验证不可删减**：`source` 要求的必需验证（如指定实体设备）不得自行降级；缺环境/硬件/人工步骤时只询问该缺口，未获证据前不得报告 `complete`。
- 新增/修改 mock、test double 或考虑为生产代码加测试专用 API 时，先读 [测试反模式](references/testing-anti-patterns.md)。

## 阶段 3：执行与停止条件

1. 将 plan/`source` 转为 Todo（同时仅一个 `in_progress`），每项开始前读相关文件确认仍匹配当前代码，按验证契约执行并记录实际命令/观察与结果。
2. 持久化 plan 每完成一步即更新 checkbox；每单元验证通过后调 `git-workflow` `checkpoint`（只 stage 本任务文件；`approved-task` 在 `worktree` 按授权本地 commit，在 `shared-workspace` 零 Git 写入由父会话精准 `checkpoint`）。
3. **停止条件**（保留证据并汇报，不猜测）：契约冲突或验收无法同时满足；代码事实推翻关键假设；持续非预期失败；需破坏性 Git 操作、删用户修改、强推或扩大 scope；依赖外部环境/硬件/权限/用户决策且无本地替代；`approved-task` 需改 `ownedFiles` 外文件或跨票契约时立即停止，向父会话提越界/变更申请（`requestedFiles`、原因、进展）。

## 阶段 4：完成

1. 核对覆盖全部 `source` 硬约束与修复边界，执行并记录逐项验收结果与实际验证证据；任一必需验收失败或未执行时不得以 `complete` 结束。
2. 按 `scope` 的「wiki 落地判断」复核 `wiki_target` 并调用 `wiki` 同步实际结果（无需用户单独确认；无需更新则跳过；`approved-task` 默认跳过 `wiki`，由父会话统一收尾）。
3. 检查 `git status -sb` 与 diff，区分任务修改与 `prepare` 前已有修改，调用 `git-workflow` `finalize`（`complete` | `blocked` | `verification_failed` | `awaiting_review`）。`approved-task` 除外：`worktree` 仅本地 commit（禁 `push`/`merge`/`cleanup`），`shared-workspace` 不触碰 Git，按固定 Worker 结构（`status`、`commit`/`changedFiles`、关键变更、验证证据、跨票接口事实、未验证项或 `requestedFiles`+原因）回报交回父会话。`finalize` 返回前不得报告持久化修改已完成。
4. 完成报告（非 `approved-task`）须包含：变更摘要、逐项验收结果与验证证据、剩余风险、branch/worktree、commit hash + subject、push 远端分支、PR/merge/cleanup 状态及未执行 Git 动作原因。
