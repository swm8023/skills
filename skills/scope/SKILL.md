---
name: scope
description: Scope product or code changes before implementation when requirements or material technical decisions remain unresolved, including vague requests to create, change, design, plan, or review behavior. Use debug for bugs and failures; use implement for approved specs and confirmed implementation contracts.
---

# scope

## 硬性关口

阶段 2 确认出口前，禁止调用实施类 skill、写代码或执行实现动作；此前仅允许只读探索与澄清确认。

## 阶段 1：探索与逐题澄清

1. **探索**：先读相关代码与项目约束；`docs/wiki/` 存在时只扫路径和首行摘要，按需读少量相关正文，以代码事实为准。非用户点名 `scope` 且实为现有 bug 时转 `debug`；含多个独立子系统时先确认拆分边界。
2. **决策树**：梳理需求决策（范围、行为、失败处理、约束、完成标准、明确不做）与技术决策（架构、接口、数据、选型、兼容），按依赖排序；内部维护已确认结论与未决点，复用已有确认。前提变化或结论冲突时复核受影响决定，保留未受影响结论。
3. **提问规则**：
   - 一次只问一个前提明确、影响最高的未决点，先需求后技术；局部实现细节留给技术方案或 `implement`。
   - 优先多选题（列主要可行方案、附推荐与简短理由），无法列选项时用开放题。
   - 代码可查明的事实自行查证（可用只读 subagent 并行探索），不交由用户判断；未返回的查证结果不当作事实；无法唯一确定的内容列为未决点，不擅自揣测。
   - 纯 Markdown 提问模板（`Q1` 起跨回复递增，选项每项单独成段）：
     ```markdown
     **Q<n> -** <问题正文>

     <选项字母>. <选项说明>

     推荐：<选项字母>，<简短理由>。
     ```
4. **进入阶段 2**：所有适用决策已确认或不适用、形成设计与改动面所需事实已查明且无隐含假设。

## 阶段 2：设计确认、出口选择与交接

### 1. 设计确认与出口选择

概括已达成一致的目标、需求决策、技术方案与必要结构/流程（不展开完整验收证据、预估改动面、文件范围或实施步骤），并自行判断规模（不反问用户）：
- **小需求**：局部少量文件，不涉及架构、跨模块接口、数据结构、部署或迁移 → 默认推荐 **B**。
- **中大需求**：跨多行为/模块或含架构、接口、数据、部署、迁移决策，或探索后仍难界定 → 默认推荐 **A**。

按「wiki 落地判断」自行确定目标（无需单独确认），同条消息末尾输出（用户选择优先于推荐）：

```markdown
**wiki 更新：** <更新 path / 新建 path / 不更新 wiki>

确认以上设计并选择执行路径（如需修改请直接提出，我会回到阶段 1 重新收敛对应决策后再重新确认）：

A. 落 spec —— 写入 `docs/scope/<日期>-<slug>.md`，批准后执行。

B. 不落 spec —— 在当前对话中生成实施契约；确认后执行，不生成 scope 或 plan 文档。

**推荐路径：** <A / B>，<简短理由>
```

用户提出修改或纠偏决策时，不进入出口执行：退回阶段 1 重新收敛受影响的决策（原有路径倾向失效），闭合后须重新呈现本节并再次确认；仅修正措辞则本阶段更新重呈确认。

### 2. 出口执行

正式契约以对话已确认结论与代码事实为依据；验收由 AI 推导，遇实质歧义回阶段 1。

- **A. 落 spec**：
  1. 写前调 `git-workflow` `prepare`。
  2. 按下方骨架写入 `docs/scope/<YYYY-MM-DD>-<slug>.md`（用户指定既有路径则沿用）。
  3. 运行 `node <skill>/scripts/validate-spec.mjs <spec>` 校验结构与占位符，并完成语义自审后交用户审阅；审阅修改期间沿用同一 Git 上下文，不重复 `prepare`、不提前 `checkpoint` 或 `finalize`，改动影响 wiki 时自行同步目标。
  4. 批准后回写 `> 状态：已批准 <YYYY-MM-DD>`，运行 `node <skill>/scripts/validate-spec.mjs <spec> --approved`，调 `git-workflow` `checkpoint` 仅处理当前 spec。
  5. 调 `implement`（`source_kind: approved-spec`、`source: <spec 路径>`、`wiki_target: <目标 | none>`、`git_state: prepared`），不二次确认 plan（仅当用户显式点名 `implement-with-sub-sessions` 时按相同四参转交）。若用户仅保留 spec 暂不实施或取消，调 `git-workflow` `finalize`（`awaiting_review` / `blocked`）。
- **B. 不落 spec**：
  1. 不写文件；按下方骨架输出对话精简版（目标、决策基线、设计视图、预估改动面、验收），语义自审后请用户确认。
  2. 确认后调 `implement`（`source_kind: confirmed-conversation`、`source: <完整对话契约>`、`wiki_target: <目标 | none>`、`git_state: unprepared`），不生成 `docs/scope/` 或 `docs/plans/`（仅当用户显式点名 `implement-with-sub-sessions` 时按相同四参转交，由其落盘任务基线）。

## wiki 落地判断

根据长期知识变化（而非任务规模或是否落 spec）自行决定目标，无需用户确认；必要时按 `docs/wiki/` 路径与首行摘要读取少量候选正文，不全库加载：
- **更新 `<path>`**：现有页面遗漏、过时或不准确。
- **新建 `<path>`**：新增长期知识无现有页面可承载。
- **不更新 wiki**（传 `implement` 时为 `none`）：无长期知识变化或已被完整覆盖。

由 `implement` 在实施验证后按实际结果同步。

## spec.md 骨架

仅保留约束实现或决定验收的结论，不记录访谈过程与废弃备选，不展开 plan 任务拆解；每项已确认结论仅一处权威定义（基线锁定结论与约束，功能设计写端到端行为，技术设计写系统协作与流程，验收写可观察结果与验证证据）；预估改动面按模块描述，不伪造精确文件。

```markdown
> 由 scope skill 于 <YYYY-MM-DD> 生成
> 状态：待批准
> 读者：实施 Agent 与审阅者

# <主题>

## 目标
<受影响对象、当前问题与预期结果>

## 决策基线

### 需求决策
<已确认范围、行为约束、完成标准与明确不做>

### 技术决策
<已确认选型、架构/接口约束、关键机制与取舍>

## 设计视图

### 功能设计
<端到端功能行为、入口、交互、状态与失败处理>

### 技术设计

#### 整体方案
<系统组成、组件职责、数据/状态所有权、接口边界与协作>

#### 关键结构（按需）
<影响实现的数据模型、状态或接口>

#### 实现流程
<入口到结果的主要调用、状态变化、异步与失败收敛>

### 预估改动面
<按模块/目录的预计变化、测试范围与 wiki 目标>

## 验收
- <场景或约束 → 可观察结果；验证证据>
```
