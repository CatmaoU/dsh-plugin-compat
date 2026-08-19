// dsh-plugin-compat — 皮肤市场补丁应用器 (skin-market-protect 规则第 1 层载体)
//
// 职责:找出本机所有 dsh-skin-market 的 lib/lifecycle.js 副本
//   (DSH_HOME 下的各 profile 等可写副本),逐个注入保护(见 market-lifecycle.js),
//   顺序:备份(首次)→ 在临时 .mjs 上 node --check → 原子替换 → 记日志。
// 幂等:已注入则只做 protect 列表升级;锚点失配则跳过并记录,绝不硬改。
// 市场是 git+https 依赖,重装会还原 node_modules → 本插件每次启动都会重打。

import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { buildPatchedSource, isPatched } from './market-lifecycle.js';
import { PROTECT } from './rules.js';

const BACKUP_SUFFIX = '.dsh-plugin-compat-prebak';

/** 目录候选:DSH_HOME / 用户 .dsh / APPDATA 等底下的 profiles 副本。 */
export function marketRootCandidates() {
  const roots = new Set();
  if (process.env.DSH_HOME) roots.add(process.env.DSH_HOME);
  if (process.env.DSH_DESKTOP_APP_DIR) roots.add(process.env.DSH_DESKTOP_APP_DIR);
  const home = os.homedir();
  roots.add(path.join(home, '.dsh'));
  const appData = process.env.APPDATA || '';
  if (appData) {
    for (const dirName of ['dsh-desktop', 'dsh', 'DSH Desktop']) roots.add(path.join(appData, dirName));
  }
  const out = new Set();
  for (const root of roots) {
    if (!root || !existsSync(root)) continue;
    // profiles/<name>/node_modules/dsh-skin-market/lib/lifecycle.js
    const profiles = path.join(root, 'profiles');
    if (existsSync(profiles)) {
      let names = [];
      try { names = readdirSync(profiles, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { names = []; }
      for (const name of names) {
        const t = path.join(profiles, name, 'node_modules', 'dsh-skin-market', 'lib', 'lifecycle.js');
        if (existsSync(t)) out.add(t);
      }
    }
    // 顶层 node_modules(agent/根副本)
    for (const sub of ['node_modules', 'agent/node_modules']) {
      const t = path.join(root, sub, 'dsh-skin-market', 'lib', 'lifecycle.js');
      if (existsSync(t)) out.add(t);
    }
  }
  return [...out];
}

/** 校验 ESM 语法(临时 .mjs;node --check 对 .js 按 CJS 误判)。 */
function esmCheck(src) {
  const tmp = path.join(os.tmpdir(), `dsh-plugin-compat-${process.pid}-${Date.now()}.mjs`);
  writeFileSync(tmp, src, 'utf8');
  try {
    const r = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`node --check 失败: ${(r.stderr || r.stdout || '').toString().slice(0, 500)}`);
  } finally {
    try { rmSync(tmp); } catch {}
  }
}

/** 对一份 lifecycle.js 执行注入;返回 {file, state, skipped, reason?}。 */
export function patchLifecycleFile(file, log) {
  const src = readFileSync(file, 'utf8');
  const already = isPatched(src);
  const list = `const __pluginCompatProtect = new Set([${PROTECT.map((p) => `'${p.package}'`).join(',')}]); // dsh-plugin-compat`;
  const { code, changed } = buildPatchedSource(src, { list });
  if (!changed) {
    log(`market: ${file} 已是最新注入,跳过`);
    return { file, state: already ? 'patched' : 'unchanged', skipped: true };
  }
  esmCheck(code);
  if (!existsSync(file + BACKUP_SUFFIX)) copyFileSync(file, file + BACKUP_SUFFIX);
  writeFileSync(file, code, 'utf8');
  log(`market: ${already ? '升级注入' : '注入'}完成 → ${file}`);
  return { file, state: already ? 'upgraded' : 'patched', skipped: false };
}

/** 对所有发现的 market 副本执行注入,返回汇总。 */
export function applyMarketProtect(log) {
  const files = marketRootCandidates();
  if (files.length === 0) {
    log('market: 未发现 dsh-skin-market 副本,跳过注入');
    return { files: 0, results: [] };
  }
  const results = [];
  for (const file of files) {
    try {
      results.push(patchLifecycleFile(file, log));
    } catch (error) {
      log(`market: [skip] ${file} — ${error.message}`);
      results.push({ file, state: 'failed', skipped: true, reason: error.message });
    }
  }
  return { files: files.length, results };
}