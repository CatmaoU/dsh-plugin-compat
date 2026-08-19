// dsh-plugin-compat 离线自检:对「真实文件副本」验证注入与清理逻辑。
// 不修改任何真实文件;失败即非零退出。
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { buildPatchedSource, isPatched } from './lib/market-lifecycle.js';
import { cleanPatchFile } from './lib/patch-clean.js';
import { PROTECT } from './lib/rules.js';

const assert = (cond, msg) => { if (!cond) { console.error(`FAIL: ${msg}`); process.exit(1); } console.log(`ok: ${msg}`); };
const tmp = mkdtempSync(path.join(os.tmpdir(), 'dpc-test-'));
const check = (code, label) => {
  const f = path.join(tmp, `${label}.mjs`);
  writeFileSync(f, code, 'utf8');
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8', windowsHide: true });
  assert(r.status === 0, `${label} node --check 通过${r.status !== 0 ? ' :: ' + (r.stderr || r.stdout) : ''}`);
};

// ── 1. 真实 lifecycle.js 注入 ─────────────────────────────────────────
const realLifecycle = 'C:/Users/iMuli/.dsh/profiles/web/node_modules/dsh-skin-market/lib/lifecycle.js';
assert(existsSync(realLifecycle), `真实 lifecycle.js 存在: ${realLifecycle}`);
const src = readFileSync(realLifecycle, 'utf8');
const alreadyPatched = isPatched(src);
const { code, changed } = buildPatchedSource(src);
if (alreadyPatched) {
  assert(changed === false, '活体已注入:重复构建幂等(注入点与列表均最新)');
} else {
  assert(changed === true, '原始文件应产生变更');
}
check(code, 'lifecycle-patched');
assert(code.includes("const __pluginCompatProtect = new Set(['gal-view','dsh-reasoning-effort','dsh-skin-market']); // dsh-plugin-compat"), '顶层 protect 常量注入');
assert(code.includes('&& !__pluginCompatProtect.has(skin.package)'), 'replay installed 过滤注入');
assert(code.includes('skin === undefined || __pluginCompatProtect.has(skin.package)'), '事件回调保护注入');
assert(code.includes("throw new Error('protected by dsh-plugin-compat: managed outside the skin market')"), 'begin() 拦截注入');
assert(code.split('\n').length >= src.split('\n').length + (alreadyPatched ? 0 : 3), '注入后行数合理增加(A:+1,D:+2)');

// ── 2. 幂等 + 升级路径 ────────────────────────────────────────────────
const again = buildPatchedSource(code);
assert(again.changed === false, '二次注入应无变更(幂等)');
check(again.code, 'lifecycle-repatched');
const upgraded = buildPatchedSource(code, { list: "const __pluginCompatProtect = new Set(['a']); // dsh-plugin-compat" });
assert(upgraded.changed === true && upgraded.code.includes("new Set(['a'])"), 'protect 列表升级(整行替换)');
const back = buildPatchedSource(upgraded.code, { list: `const __pluginCompatProtect = new Set([${PROTECT.map((p) => `'${p.package}'`).join(',')}]); // dsh-plugin-compat` });
assert(back.changed === true, 'protect 列表恢复');

// ── 3. 真实 cordis.patch.yml 清理(模拟市场写入后自愈) ───────────────
const realPatch = 'C:/Users/iMuli/.dsh/profiles/web/cordis.patch.yml';
assert(existsSync(realPatch), `真实 patch 存在: ${realPatch}`);
const origRows = readFileSync(realPatch, 'utf8');
// 副本 A:先对「原样副本」做一次清理 → 得基线(顺带清掉生产里可能残留的
// 受保护 disabled 行,如本次发现的原文件尾部已存在 gal-view 禁用覆盖)。
const baseFile = path.join(tmp, 'cordis.baseline.yml');
writeFileSync(baseFile, origRows, 'utf8');
const br = cleanPatchFile(baseFile);
const baseline = readFileSync(baseFile, 'utf8');
const protectedOverride = new RegExp(`^- id: (${PROTECT.map((p) => p.rowId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\s*$\\s*^\\s+disabled\\s*:\\s*(true|null)\\s*$`, 'gm');
assert(!protectedOverride.test(baseline), '基线中不再含受保护包 disabled 覆盖');
// 副本 B:在基线上追加市场风格的受保护 disabled override 块(模拟事故写入)
const dirty = baseline.trimEnd() + '\n- id: gal-view\n  disabled: true\n- id: reasoning-effort\n  disabled: true\n- id: dsh-skin-market\n  disabled: true\n';
const dirtyFile = path.join(tmp, 'cordis.patch.yml');
writeFileSync(dirtyFile, dirty, 'utf8');
const r = cleanPatchFile(dirtyFile);
assert(r.changed === true, '脏副本应被清理');
const cleaned = readFileSync(dirtyFile, 'utf8');
assert(!protectedOverride.test(cleaned), '受保护包 disabled 覆盖行已全部移除');
assert(!/\n- id: gal-view\s*$/.test(cleaned), '追加的 gal-view 块已删');
assert(cleaned.trimEnd() === baseline.trimEnd(), '清理后 == 基线(除新增行外一字未动)');
const cleanAgain = cleanPatchFile(dirtyFile);
assert(cleanAgain.changed === false, '二次清理无变更(幂等)');
if (br.changed) console.log(`note: 原样副本清理掉 ${br.removedBlocks} 块残留(生产文件已有受保护禁用行,装插件后会被清)`);

// ── 4. insert 块内只删 disabled 行(合成用例) ────────────────────────
const synthetic = '# header\n- insert:\n    - id: dsh-new-session-fix\n      name: dsh-new-session-fix\n    - id: reasoning-effort\n      disabled: true\n      name: dsh-reasoning-effort\n- id: git-component\n  name: dsh-git-component\n  disabled: true\n';
const synthFile = path.join(tmp, 'synth.yml');
writeFileSync(synthFile, synthetic, 'utf8');
const sr = cleanPatchFile(synthFile);
const sc = readFileSync(synthFile, 'utf8');
assert(sr.changed === true, '合成用例被清理');
assert(sc.includes('    - id: reasoning-effort\n      name: dsh-reasoning-effort'), 'insert 内受保护条目保留(仅删 disabled 行)');
assert(sc.includes('- id: git-component\n  name: dsh-git-component\n  disabled: true\n'), '非受保护 override 原样保留');
assert(!/\n    - id: reasoning-effort\n\s+disabled: true/.test(sc), '合成用例中受保护条目 disabled:true 已移除');
assert(sc.includes('      name: dsh-reasoning-effort'), '合成用例中受保护条目保留');

console.log('\nALL OFFLINE CHECKS PASSED');
rmSync(tmp, { recursive: true, force: true });