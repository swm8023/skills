import assert from 'node:assert/strict';
import test from 'node:test';
import { validateSpecContent } from '../scripts/validate-spec.mjs';

const VALID_SPEC = `> 由 scope skill 于 2026-12-09 生成
> 状态：待批准
> 读者：实施 Agent 与审阅者

# 离线文本草稿

## 目标
为聊天输入框增加按会话隔离的本地文本草稿，避免页面刷新丢失未发送文本。

## 决策基线

### 需求决策
- 仅保存文本草稿；明确不做附件离线。
- 发送成功后删除对应会话草稿。

### 技术决策
- 使用 IndexedDB 由 App 本地持有；不改服务端协议。

## 设计视图

### 功能设计
用户输入文本后自动持久化，切换会话或刷新后自动恢复，发送成功后清理；存储失败时保留输入并提示。

### 技术设计

#### 整体方案
App 草稿服务封装 IndexedDB 读写，按 sessionId 分键存储，不触发网络同步。

#### 实现流程
输入防抖写入 IndexedDB；进入会话读取恢复；发送成功回调删除记录；写入异常降级为内存态并提示。

### 预估改动面
- app/web/src/chat/：草稿存储与恢复接入；测试覆盖正常读写、清理与存储异常；wiki_target：none。

## 验收
- 刷新后恢复同会话草稿 → 输入框还原未发送文本；单元测试验证读写与恢复
- 发送成功后清理草稿 → 重载后输入框为空；集成测试验证发送后删除
- IndexedDB 写入失败 → 用户可继续输入并看到非阻塞提示；单测模拟写入异常验证降级
`;

test('accepts a valid spec with default docs/scope filename', () => {
  const res = validateSpecContent(VALID_SPEC, {
    filePath: 'docs/scope/2026-12-09-offline-draft.md',
  });
  assert.equal(res.ok, true, res.errors.join('\n'));
});

test('rejects invalid filename under docs/scope/', () => {
  const res = validateSpecContent(VALID_SPEC, {
    filePath: 'docs/scope/Offline_Draft.md',
  });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.startsWith('filename:')));
});

test('rejects missing required sections and headers', () => {
  const broken = `# 标题\n\n## 目标\n说明\n`;
  const res = validateSpecContent(broken);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('## 决策基线')));
  assert.ok(res.errors.some((e) => e.includes('header: missing "> 状态')));
});

test('rejects placeholders and unreplaced angle-bracket template tokens', () => {
  const withPlaceholder = VALID_SPEC
    .replace('发送成功后删除对应会话草稿。', 'TBD 后续补充。')
    .replace('离线文本草稿', '<主题>');
  const res = validateSpecContent(withPlaceholder);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.startsWith('placeholder:') && e.includes('TBD')));
  assert.ok(res.errors.some((e) => e.startsWith('placeholder:') && e.includes('<主题>')));
});

test('rejects acceptance items missing arrow or verification evidence separator', () => {
  const badAccept = VALID_SPEC.replace(
    '- 刷新后恢复同会话草稿 → 输入框还原未发送文本；单元测试验证读写与恢复',
    '- 刷新后恢复同会话草稿',
  );
  const res = validateSpecContent(badAccept);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.startsWith('acceptance:')));
});

test('rejects plan-level task checklists inside spec', () => {
  const withPlan = `${VALID_SPEC}\n### Task 1: Add draft store\n- [ ] **Step 1: Write test**\n`;
  const res = validateSpecContent(withPlan);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.startsWith('plan-leak:')));
});

test('enforces approved status when requireApproved is true', () => {
  const pending = validateSpecContent(VALID_SPEC, { requireApproved: true });
  assert.equal(pending.ok, false);

  const approved = validateSpecContent(
    VALID_SPEC.replace('> 状态：待批准', '> 状态：已批准 2026-12-09'),
    { requireApproved: true },
  );
  assert.equal(approved.ok, true, approved.errors.join('\n'));
});
