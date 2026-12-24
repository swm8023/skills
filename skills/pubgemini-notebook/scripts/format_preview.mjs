import {text} from 'node:stream/consumers';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const statuses = {
  waitingForRemoval: '待移除旧来源',
  manualCleanup: '待清理',
  skipped: '已跳过',
  processing: '处理中',
  uncertain: '结果待核对',
};

const dependencyTypes = {
  'Embedded image': '已嵌入图片',
  'Omitted image': '未嵌入图片',
  'Image link': '远程图片链接',
  'Link only': '纯文本链接',
  'Omitted content': '已省略内容',
  'Dependency summary': '其他依赖',
};

function plain(value) {
  if (typeof value !== 'string') return '';
  // Keep source metadata on a single line and neutralize Markdown syntax.
  return value.replace(/[\s\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim()
    .replace(/[!-\/:-@\[-`{-~]/g, '\\$&');
}

function filled(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function notebookLink(value) {
  return typeof value === 'string' &&
    /^https:\/\/notebook(?:lm)?\.google\.com\/(?:notebook\/[a-zA-Z0-9_-]+)?$/u.test(value) ? value : '';
}

function sourceNotes(items) {
  const dependencies = [];
  const attention = [];
  for (const item of items) {
    const name = plain(item.displayName);
    for (const dependency of item.dependencies ?? []) {
      const label = plain(dependency.displayName);
      const detail = plain(dependency.description);
      const kind = Object.hasOwn(dependencyTypes, dependency.type) ?
        dependencyTypes[dependency.type] : plain(dependency.type);
      const row = `- ${name} · ${kind} · ${label}${detail ? `（${detail}）` : ''}`;
      (dependency.type === 'Omitted image' ? attention : dependencies).push(row);
    }
    if (Object.hasOwn(statuses, item.status)) {
      const notice = item.status === 'skipped' || item.status === 'processing';
      const status = item.status === 'waitingForRemoval' && item.detail === 'Could not check the previous source' ?
        '旧来源待核对' : statuses[item.status];
      const sourceId = notice ? '' : plain(item.sourceId);
      const detail = plain(item.detail);
      const extra = [sourceId && `来源 ID ${sourceId}`, detail].filter(Boolean).join('，');
      const row = `- ${name} · ${status}${extra ? `（${extra}）` : ''}`;
      (notice ? dependencies : attention).push(row);
    }
  }
  return {dependencies, attention};
}

function previewRows(plan) {
  if (typeof plan?.planId !== 'string' || !/^[a-f0-9]{32}$/u.test(plan.planId) ||
      plan.approvalReply !== `确认发布 ${plan.planId}` || typeof plan.email !== 'string' ||
      !filled(plan.notebookName) || !Array.isArray(plan.items) || plan.items.length === 0 ||
      (plan.newNotebook !== undefined && typeof plan.newNotebook !== 'boolean') ||
      (plan.newNotebook !== true &&
        (typeof plan.notebookId !== 'string' || !/^notebooks\/[a-zA-Z0-9_-]+$/u.test(plan.notebookId)))) return;
  if (!plan.items.every(item => filled(item?.displayName) && filled(item.type) && filled(item.status) &&
      (item.dependencies === undefined || Array.isArray(item.dependencies) &&
        item.dependencies.every(dependency => filled(dependency?.displayName) && filled(dependency.type))))) return;

  const target = plain(plan.notebookName);
  const targetKind = plan.newNotebook ? '新建' : '现有';
  const link = notebookLink(plan.notebookUrl);
  const targetDetails = [targetKind, plan.notebookId ? plain(plan.notebookId) : '',
    link ? `[打开 Notebook](${link})` : ''].filter(Boolean).join('，');
  const rows = [
    `Google 账号 ${plain(plan.email) || 'Hub 未提供邮箱'}`,
    `目标笔记本 ${target}（${targetDetails}）`,
    ...(filled(plan.directory) ? [`Wiki 目录 ${plain(plan.directory)}`] : []),
    ...(filled(plan.revision) ? [`Wiki 版本 ${plain(plan.revision)}`] : []),
    `计划 ID \`${plan.planId}\``,
    '',
    '| 名称 | 简介 | 类型 | 目标笔记本 |',
    '| --- | --- | --- | --- |',
    ...plan.items.map(item =>
      `| ${plain(item.displayName)} | ${plain(item.description) || '—'} | ${plain(item.type)} | ${target} |`),
  ];
  const {dependencies, attention} = sourceNotes(plan.items);
  if (dependencies.length) rows.push('', '**来源说明**', '', ...dependencies);
  if (attention.length) rows.push('', '**需要核对或处理**', '', ...attention);
  rows.push('', '核对清单后，请在原对话原样发送以下消息。', '', plan.approvalReply);
  return rows;
}

export function formatPreview(result) {
  const errorDetail = result?.ok === false ? result.error : (result?.ok === undefined ? result : undefined);
  if (filled(errorDetail?.code) && filled(errorDetail?.message)) {
    const {code, message} = errorDetail;
    const visibleCode = /^[a-zA-Z0-9_-]+$/u.test(code) ? `\`${code}\`` : plain(code);
    return {markdown: `预览失败（${visibleCode}）\n\n${plain(message)}`, exitCode: 1};
  }
  const plan = result?.ok === true ? result.data : (result?.ok === undefined ? result : undefined);
  const rows = previewRows(plan);
  return rows ? {markdown: rows.join('\n'), exitCode: 0} : {
    markdown: '预览失败（invalid_preview）\n\n输入须为 WheelMaker 返回的发布预览 JSON。', exitCode: 1,
  };
}

async function main() {
  let result;
  try {
    result = JSON.parse((await text(process.stdin)).replace(/^\uFEFF/u, ''));
  } catch {
    // An unreadable response is handled as an invalid preview.
  }
  const {markdown, exitCode} = formatPreview(result);
  console.log(markdown);
  process.exitCode = exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
