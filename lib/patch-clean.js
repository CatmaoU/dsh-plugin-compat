// dsh-plugin-compat — cordis.patch.yml 文本自愈 (skin-market-protect 规则第 2 层)
//
// 职责:扫描所有 profile 的 cordis.patch.yml,删除受保护包的 `disabled: true`
//   (或 `disabled: null`) 覆盖行——这行由皮肤市场 reconcile 写入,作用=下次
//   重启禁用该插件。
//
// 规则(保守,绝不误伤其它内容):
//   - 顶层 override 块:`- id: <受保护>` 后跟 `disabled: true|null` 行 →
//     整块删除(该形态 = 覆盖 bundle 声明的 loader 行为,裸留无意义);
//     若块内没有 disabled 行则保留原样。
//   - insert 块:块内条目 `- id: <受保护>` 的 disabled:true|null 行 → 只删
//     那行,保留条目本身(insert 可能承担承兑入口,不能整条删)。
//   - 其余任何内容(其它 id、注释、缩进、换行风格)一字不动。
//   - 首次写回前生成 `<file>.dsh-plugin-compat-prebak` 备份。
//
// 由 index.js 在启动时执行一次,并挂 15s 定时 + fs.watch(去抖 3s)巡检,
// 覆盖「其它实例/其它进程在运行期间再次写入」的竞态窗口。

import { readFileSync, writeFileSync, copyFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { PROTECT } from './rules.js';

const BACKUP_SUFFIX = '.dsh-plugin-compat-prebak';

const isProtected = (id) => PROTECT.some((p) => p.rowId === id || p.package === id);
const isDisabledValue = (line) => /^\s*disabled\s*:\s*(true|null)\s*$/.test(line);

/** 所有 profile 目录的 cordis.patch.yml 绝对路径。 */
export function patchFileCandidates() {
  const roots = new Set();
  if (process.env.DSH_HOME) roots.add(path.join(process.env.DSH_HOME, 'profiles'));
  roots.add(path.join(os.homedir(), '.dsh', 'profiles'));
  const out = new Set();
  for (const profiles of roots) {
    if (!existsSync(profiles)) continue;
    let names = [];
    try { names = readdirSync(profiles, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { continue; }
    for (const name of names) {
      const f = path.join(profiles, name, 'cordis.patch.yml');
      if (existsSync(f)) out.add(f);
    }
  }
  return [...out];
}

/**
 * 清理一份 patch 文件;返回 {file, changed, removedBlocks, removedLines}。
 */
export function cleanPatchFile(file) {
  const raw = readFileSync(file, 'utf8');
  // 混合行尾稳处理:按 \r?\n 拆行,按主导行尾写回(该文件历史上被事故重写,
  // 可能为 CRLF;市场/人工追加的行可能是 LF)。
  const crlfCount = (raw.match(/\r\n/g) || []).length;
  const allLf = raw.split('\n').length - 1;
  const eol = crlfCount > 0 && crlfCount >= allLf / 2 ? '\r\n' : '\n';
  const lines = raw.split(/\r?\n/);
  const out = [];
  let removedBlocks = 0;
  let removedLines = 0;

  // 当前顶层块的收集(先攒起来,到下一个顶层行再决定保留/删除)
  let block = null; // { head, body: [], rowover: boolean }

  const flush = () => {
    if (block === null) return;
    const { head, body } = block;
    const idMatch = head.match(/^- id:\s*(\S+)\s*$/);
    const isOverride = idMatch !== null && isProtected(idMatch[1]) &&
      body.some((l) => isDisabledValue(l));
    if (isOverride) {
      removedBlocks++;
      removedLines += 1 + body.length;
      block = null;
      return;
    }
    // 顶层 insert 块:逐行经行级规则过滤
    if (head.startsWith('- insert:')) {
      out.push(head);
      let entryId = null;
      for (const line of body) {
        const entryMatch = line.match(/^\s*- id:\s*(\S+)\s*$/);
        if (entryMatch !== null) entryId = entryMatch[1];
        if (entryId !== null && isProtected(entryId) && isDisabledValue(line)) {
          removedLines++;
          continue;
        }
        out.push(line);
      }
      block = null;
      return;
    }
    out.push(head, ...body);
    block = null;
  };

  for (const line of lines) {
    if (/^-\s/.test(line)) {
      flush();
      block = { head: line, body: [] };
    } else if (block !== null) {
      block.body.push(line);
    } else {
      out.push(line);
    }
  }
  flush();

  if (out.length === lines.length && removedLines === 0 && removedBlocks === 0) {
    return { file, changed: false, removedBlocks: 0, removedLines: 0 };
  }
  const text = out.join(eol);
  if (!existsSync(file + BACKUP_SUFFIX)) copyFileSync(file, file + BACKUP_SUFFIX);
  writeFileSync(file, text, 'utf8');
  return { file, changed: true, removedBlocks, removedLines };
}

/** 全部 patch 文件巡检;返回汇总。 */
export function sweepAllPatches(log) {
  const files = patchFileCandidates();
  if (files.length === 0) { log('clean: 未发现任何 cordis.patch.yml'); return { files: 0, results: [] }; }
  const results = [];
  for (const file of files) {
    try {
      const r = cleanPatchFile(file);
      results.push(r);
      if (r.changed) log(`clean: ${file} 移除 disabled 覆盖 ${r.removedBlocks} 块 / ${r.removedLines} 行`);
    } catch (error) {
      log(`clean: [skip] ${file} — ${error.message}`);
      results.push({ file, changed: false, error: error.message });
    }
  }
  return { files: files.length, results };
}