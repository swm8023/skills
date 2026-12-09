---
name: debug
description: 调查 bug、测试失败、异常、错误行为、偶发问题、性能退化、构建失败、集成失败或其他非预期行为；复现并确定根因，提交修复方案等待用户批准，获批后把 approved-fix 交给 implement 实施。
---

# debug

处理 bug 的调查与决策入口；非 bug 的功能、设计或需求澄清走 `scope`。代码实施、验证和 Git 收尾统一交给 `implement`。

## 硬性闸门

**先复现 → 追根因 → 给方案 → 等确认 → 交 `implement` 修复。**

满足全部四项前禁止修改生产代码：已用验证信号复现/锁定现象；有证据支撑根因；已提交完整诊断结论与修复计划；用户看到该计划后明确同意继续。
- 用户最初的“修一下”或“继续看看”均不等于批准修复方案。
- 禁止看症状直改、未复现猜测、用临时绕过冒充根因修复、一次改多个变量、在失败修复上叠补丁。用户质疑猜测或证据（如“Stop guessing”“Is that not happening?”）时立即回到根因调查。

## 诊断阶段 Git 边界

- 只读调查、运行现有测试和不落盘实验不调用 `git-workflow`。
- 需将复现测试、脚本、日志配置或临时埋点写入仓库时，首次写入前调用 `git-workflow` `prepare`；后续调查与等待批准沿用同一 Git 生命周期，不重复 `prepare`、不提前 `finalize`。
- 取消、阻塞、验证失败或外部 handoff 时，按真实结果调用 `git-workflow` `finalize`；不得把诊断产物当成已完成修复提交。
- 批准后将 `diagnostic_artifacts` 列入修复契约；写过仓库传 `git_state: prepared`，纯只读诊断传 `git_state: unprepared`。

## 工作流

1. **明确问题与验证信号**：确认实际/预期行为、触发条件、影响范围与近期变化，选择最便宜可靠的验证信号（失败测试、命令/脚本、真实材料、临时脚手架、A/B 对照、人工步骤）。无信号则停下，说明已尝试并向用户要环境、材料或临时埋点许可；需人工复现时写清步骤、要捕获的输出与判断标准。
2. **复现并锁定现象**：用验证信号观察 bug 稳定复现（非确定性 bug 达足够复现率），捕获精确错误消息、输出、状态、时序、截图或 trace。
3. **追根因与对照正常模式**：沿数据流和控制流查完整报错/调用栈、近期 diff/配置变化与跨组件边界，追到坏值最初产生与上游放行处（不修表层症状点）；对照相邻正常实现比较调用顺序、初始化、状态与错误处理差异，不预设小差异无影响。
4. **验证假设**：列出 3–5 个排序后的可证伪假设及预测（“若 X 是原因，改 Y 消失 / 改 Z 更明显”），展示给用户（用户不在则按序推进）。每轮只测 top 1、一次只改一个变量。临时埋点须服务具体预测，优先调试器/REPL/profiler/二分，日志打在边界并带唯一标记（如 `[DEBUG-a4f2]`）。
   - **flaky / race / timeout**：等待真实条件（事件、ready、计数、队列空、请求完成），不猜 `sleep`。
   - **纵深防御**：非法数据、危险状态或错误环境根因须沿数据流补入口/业务/环境守卫。
5. **提交诊断结论与修复计划**：包含**根因**、**证据**、**修复方案**（含修改位置、理由与排除替代方案）、**验证计划**、**Git 计划**（确认后由 `implement` 继承或 `prepare` 并负责 `checkpoint`/`finalize`）与**风险**。根因仍是猜测时明确说“还不能修”，回第 4 步。
6. **等待批准并交接 `implement`**：用户看到第 5 步完整结论后明确同意，形成修复契约并用 `node <skill>/scripts/validate-fix-contract.mjs --stdin --git-state <prepared|unprepared>` 校验无缺失或猜测词：
   ```yaml
   root_cause: 已证实的根因
   evidence: 复现、日志、trace、diff 或实验
   repro: 可重复验证信号
   fix_scope: 准备修改的文件、行为和排除项
   acceptance: 修复完成必须满足的可观察结果
   verification: 原始 repro、回归测试和相关测试
   risks: 影响路径和回归风险
   diagnostic_artifacts: 已写入仓库的诊断文件或临时埋点（无则写 无）
   ```
   调用 `implement`，传入 `source_kind: approved-fix`、`source: <完整修复契约>`、`wiki_target: <AI 自行确定的目标或 none>`、`git_state: prepared | unprepared`。不在 `debug` 内实施修复、checkpoint 或最终汇报；实施中根因被推翻时由 `implement` 退回 `debug`。
