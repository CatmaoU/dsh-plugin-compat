// dsh-plugin-compat — 皮肤市场源码注入模板 (skin-market-protect 规则第 1 层)
//
// 对 dsh-skin-market 的 lib/lifecycle.js 做最小注入,使市场从源头不再管理
// 受保护包。锚点全部来自 2026-08-19 装机版 v0.1.25 lifecycl.js(含本地
// entriesFor 守卫);锚点失配 → 整份文件放弃(绝不硬改),等待升级适配。
//
// 注入三处(全部幂等,带 marker):
//   A. 模块顶层注入 `__pluginCompatProtect` 常量(单行,整行可替换升级);
//   B. replay() 的 installed 过滤加入 `&& !__pluginCompatProtect.has(skin.package)`
//      —— 市场不再把受保护包当作「已安装皮肤」去登记/禁用;
//   C. internal/plugin 事件回调加保护判定 —— 其他实例挂载插件时不再回写禁用;
//   D. begin() 入口拦截 —— 禁止对受保护包执行 install/update/activate/
//      deactivate/uninstall(它们改由用户/其他插件直接管理)。

import { protectSetLiteral } from './rules.js';

// marker 前缀:lifecycle.js 中只允许存在一行该前缀(用于幂等/升级替换)
const MARKER_PREFIX = 'const __pluginCompatProtect = new Set(';
export const MARKER_LINE = () => protectSetLiteral();

const PATCHES = [
  // A. 顶层常量:插在 errorMessage 工具函数之后(该行在 v0.1.25 唯一)。
  {
    kind: 'insertAfter',
    anchor: 'function errorMessage(error) { return error instanceof Error ? error.message : String(error); }',
    build: () => '\n' + MARKER_LINE(),
  },
  // B. replay() installed 过滤。
  {
    kind: 'replace',
    old: 'const installed = this.catalog.filter(skin => dependencies[skin.package] !== undefined);',
    new: 'const installed = this.catalog.filter(skin => dependencies[skin.package] !== undefined && !__pluginCompatProtect.has(skin.package));',
  },
  // C. internal/plugin 事件回调。
  {
    kind: 'replace',
    old: 'if (skin === undefined)\n                return;',
    new: 'if (skin === undefined || __pluginCompatProtect.has(skin.package))\n                return;',
  },
  // D. begin() 入口拦截(在 manual-only 检查之前)。
  {
    kind: 'insertAfter',
    anchor: '    begin(kind, skinId) {\n        const skin = this.skin(skinId);',
    build: () => '\n        if (__pluginCompatProtect.has(skin.package))\n            throw new Error(\'protected by dsh-plugin-compat: managed outside the skin market\');',
  },
];

/** 对一份 lifecycle.js 源码做「已打过补丁?」判断(仅检查 A 的 marker 行)。 */
export function isPatched(src) {
  return src.includes(MARKER_PREFIX) && src.includes('// dsh-plugin-compat');
}

/**
 * 生成 (或升级) 注入后的完整源码。
 * - 若尚未注入:应用全部补丁;任一锚点缺失/歧义即抛错(调用方放弃该文件)。
 * - 若已注入:把旧 `__pluginCompatProtect` 单行整体替换为最新 protect 列表,
 *   其余锚点若已是注入形态则跳过、否则按未注入处理(抛错放弃)。
 * @param {string} src 原始 lifecycle.js 源码
 * @param {{list:string}} opts
 * @returns {{code:string, changed:boolean}}
 */
export function buildPatchedSource(src, opts = {}) {
  const protectLine = opts.list ?? MARKER_LINE();
  // 真实文件可能是 CRLF(历史事故重写导致)。统一按 LF 匹配/注入,
  // 输出时按原文件主导行尾还原,确保除注入外一字不差。
  const crlfCount = (src.match(/\r\n/g) || []).length;
  const lfCount = (src.match(/\n/g) || []).length;
  const isCrlf = crlfCount > 0 && crlfCount >= lfCount / 2;
  const eol = (c) => (isCrlf ? c.replace(/\n/g, '\r\n') : c);
  let code = src.replace(/\r\n/g, '\n');
  let changed = false;
  const requireSingle = (text, label) => {
    const n = code.split(text).length - 1;
    if (n === 0) throw new Error(`锚点缺失: ${label}`);
    if (n > 1) throw new Error(`锚点歧义(${n} 次): ${label}`);
  };
  const ensure = (fn, label) => {
    requireSingle(fn.check, label);
    code = fn.apply(code);
    changed = true;
  };

  if (isPatched(code)) {
    // 升级路径:整体替换 marker 行(只允许一行)。
    const lines = code.split('\n');
    let replaced = false;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith(MARKER_PREFIX) && lines[i].includes('// dsh-plugin-compat')) {
        if (lines[i] !== protectLine) {
          lines[i] = protectLine;
          replaced = true;
        }
      }
    }
    code = lines.join('\n');
    if (replaced) changed = true;
    // 其余注入点无需变动(已在旧版注入时完成);若某注入点未完成(旧版部分
    // 注入的历史文件),按未注入处理兜底:
    if (!code.includes('&& !__pluginCompatProtect.has(skin.package)'))
      ensure({ check: PATCHES[1].old, apply: (c) => c.replace(PATCHES[1].old, PATCHES[1].new) }, 'replay installed 过滤器');
    if (!code.includes('skin === undefined || __pluginCompatProtect.has(skin.package)'))
      ensure({ check: PATCHES[2].old, apply: (c) => c.replace(PATCHES[2].old, PATCHES[2].new) }, '事件回调保护');
    if (!code.includes('throw new Error(\'protected by dsh-plugin-compat'))
      ensure({ check: PATCHES[3].anchor, apply: (c) => c.replace(PATCHES[3].anchor, PATCHES[3].anchor + PATCHES[3].build()) }, 'begin() 拦截');
    return { code: eol(code), changed };
  }

  for (const patch of PATCHES) {
    if (patch.kind === 'insertAfter') {
      const anchor = patch.anchor;
      const text = patch.build();
      ensure({ check: anchor, apply: (c) => c.replace(anchor, anchor + text) }, `insertAfter ${anchor.split('\n')[0].trim()}`);
    } else if (patch.kind === 'replace') {
      ensure({ check: patch.old, apply: (c) => c.replace(patch.old, patch.new) }, `replace ${patch.old.split('\n')[0].trim()}`);
    }
  }
  return { code: eol(code), changed };
}