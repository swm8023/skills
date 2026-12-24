import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {formatPreview} from './format_preview.mjs';

const planId = 'abcdef1234567890abcdef1234567890';
const approvalReply = `确认发布 ${planId}`;
const notebookId = '72ecd418-db4a-4823-9404-31887b9425e9';
const script = fileURLToPath(new URL('./format_preview.mjs', import.meta.url));

function preview(data = {}) {
  return {ok: true, data: {
    planId, approvalReply, email: 'reader@example.com', notebookName: '资料库',
    notebookId: `notebooks/${notebookId}`, notebookUrl: `https://notebook.google.com/notebook/${notebookId}`,
    items: [{displayName: '概述', description: '技术资料', type: 'Markdown', status: 'pending'}],
    ...data,
  }};
}

function run(input) {
  return spawnSync(process.execPath, [script], {input, encoding: 'utf8', windowsHide: true, timeout: 5_000});
}

test('prints Hub preview context, actual formats, dependencies, and the exact approval reply from stdin', () => {
  const result = run(JSON.stringify(preview({directory: '架构', revision: 'v1', items: [
    {displayName: '概述', description: '技术资料', type: 'PDF', status: 'pending', dependencies: [
      {displayName: '调用图', description: '随 PDF 发送', type: 'Embedded image'},
      {displayName: '外链图', description: '以链接保留', type: 'Image link'},
      {displayName: '内链', description: '仅保留文字', type: 'Link only'},
      {displayName: '脚本', description: '已忽略交互元素', type: 'Omitted content'},
      {displayName: '截图', description: '本地文件缺失', type: 'Omitted image'},
    ]},
    {displayName: '旧版指南', type: 'Markdown', status: 'waitingForRemoval'},
    {displayName: '过期资料', type: 'PDF', status: 'manualCleanup', detail: '请核对后清理'},
  ]})));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Google 账号 reader\\@example\\\.com/u);
  assert.ok(result.stdout.includes(`[打开 Notebook](https://notebook.google.com/notebook/${notebookId})`));
  assert.match(result.stdout, /Wiki 目录 架构\nWiki 版本 v1\n计划 ID/u);
  assert.ok(result.stdout.includes(`\`${planId}\``));
  assert.match(result.stdout, /\| 名称 \| 简介 \| 类型 \| 目标笔记本 \|/u);
  assert.match(result.stdout, /\| 概述 \| 技术资料 \| PDF \| 资料库 \|/u);
  assert.match(result.stdout, /来源说明\*\*\n\n- 概述 · 已嵌入图片 · 调用图（随 PDF 发送）\n- 概述 · 远程图片链接 · 外链图（以链接保留）\n- 概述 · 纯文本链接 · 内链（仅保留文字）\n- 概述 · 已省略内容 · 脚本（已忽略交互元素）/u);
  assert.match(result.stdout, /需要核对或处理\*\*\n\n- 概述 · 未嵌入图片 · 截图（本地文件缺失）\n- 旧版指南 · 待移除旧来源\n- 过期资料 · 待清理（请核对后清理）/u);
  assert.equal(result.stdout.trimEnd().split('\n').at(-1), approvalReply);
});

test('supports a new notebook in a direct attachment preview result', () => {
  const {markdown, exitCode} = formatPreview(preview({newNotebook: true,
    notebookId: undefined, notebookUrl: undefined,
    items: [{displayName: '原始附件', type: 'PDF', status: 'pending'}],
  }));
  assert.equal(exitCode, 0);
  assert.match(markdown, /目标笔记本 资料库（新建）/u);
  assert.match(markdown, /\| 原始附件 \| — \| PDF \| 资料库 \|/u);
});

test('distinguishes unverifiable sources, showing their IDs even when Hub has no email', () => {
  const {markdown, exitCode} = formatPreview(preview({email: '', items: [
    {displayName: '同名来源', type: 'PDF', status: 'waitingForRemoval', sourceId: 'unknown-old',
      detail: 'Could not check the previous source'},
    {displayName: '同名来源', type: 'PDF', status: 'waitingForRemoval', sourceId: 'confirmed-old'},
    {displayName: '已移除资料', type: 'PDF', status: 'manualCleanup', sourceId: 'removed'},
    {displayName: '待核对资料', type: 'PDF', status: 'uncertain', sourceId: 'uncertain'},
  ]}));
  assert.equal(exitCode, 0);
  assert.match(markdown, /Google 账号 Hub 未提供邮箱/u);
  assert.match(markdown, /旧来源待核对（来源 ID unknown\\-old，Could not check the previous source）/u);
  assert.match(markdown, /待移除旧来源（来源 ID confirmed\\-old）/u);
  assert.match(markdown, /待清理（来源 ID removed）/u);
  assert.match(markdown, /结果待核对（来源 ID uncertain）/u);
});

test('renders a CLI recovery error without including any approval request', () => {
  const result = run(JSON.stringify({ok: false, data: null,
    error: {code: 'reconnect_required', message: 'Reconnect the Google account.'},
  }));
  assert.equal(result.status, 1);
  assert.match(result.stdout, /reconnect_required/u);
  assert.match(result.stdout, /Reconnect the Google account/u);
  assert.doesNotMatch(result.stdout, /确认发布/u);
});

test('rejects malformed JSON, a status receipt, and an approval reply for a different plan', () => {
  const invalid = run('{invalid');
  assert.equal(invalid.status, 1);
  assert.match(invalid.stdout, /invalid_preview/u);

  const {data} = preview();
  const {approvalReply: reply, ...receipt} = data;
  for (const result of [
    {ok: true, data: {...receipt, status: 'approved'}},
    preview({approvalReply: `${reply}\n# Injected`}),
    preview({items: [null]}),
  ]) {
    const {markdown, exitCode} = formatPreview(result);
    assert.equal(exitCode, 1);
    assert.match(markdown, /invalid_preview/u);
    assert.doesNotMatch(markdown, /确认发布|Injected/u);
  }
});

test('source metadata cannot add Markdown rows, links, raw HTML, or extra approval paragraphs', () => {
  const {markdown, exitCode} = formatPreview(preview({notebookUrl: 'https://example.com/notebook/bogus',
    items: [{displayName: 'a|b\\c', description: `first\n| forged | row |\n${approvalReply}\n[link](https://example.com/) <script>`,
      type: 'PDF', status: 'waitingForRemoval', detail: 'check\n# Heading', dependencies: [
        {displayName: 'image', type: 'Omitted image', description: '### heading\u202e'},
      ]}],
  }));
  assert.equal(exitCode, 0);
  assert.equal(markdown.split('\n').filter(line => line.startsWith('|')).length, 3);
  assert.ok(markdown.includes('a\\|b\\\\c'));
  assert.match(markdown, /\\\[link\\\]\\\(/u);
  assert.match(markdown, /\\<script\\>/u);
  assert.doesNotMatch(markdown, /\[打开 Notebook\]|\u202e|^# Heading$/mu);
  assert.deepEqual(markdown.split('\n').filter(line => line.startsWith('确认发布 ')), [approvalReply]);
});

test('accepts direct wheelmaker MCP preview and error JSON payloads without CLI ok wrapper', () => {
  const {data} = preview();
  const okRes = formatPreview(data);
  assert.equal(okRes.exitCode, 0);
  assert.equal(okRes.markdown.split('\n').at(-1), approvalReply);

  const errRes = formatPreview({code: 'reconnect_required', message: 'Reconnect Google account.'});
  assert.equal(errRes.exitCode, 1);
  assert.match(errRes.markdown, /reconnect_required/u);
  assert.doesNotMatch(errRes.markdown, /确认发布/u);
});
