// dsh-plugin-compat — 兼容规则注册表 (v0.1.0)
//
// 每条兼容规则 = 一个条目;新增兼容项时在这里追加,并在 index.js 的
// apply 阶段注册对应的处理函数(见各规则 handler 注释)。规则彼此独立,
// 全部幂等,apply 可随时重跑。
//
// v0.1.0 唯一规则:skin-market-protect(皮肤市场误禁功能插件保护)
// ---------------------------------------------------------------
// 背景:dsh-skin-market 的 data/catalog.json 按「包名」登记皮肤,gal-view
//   (GAL 视窗会话视图)与 dsh-reasoning-effort(Codex 式推理档位选择器)作为
//   theme 类插件被收录;而市场语义 = 管理所有已安装目录皮肤,非当前激活皮肤
//   一律写 cordis.patch.yml 的 `disabled: true` 覆盖行 → 下次重启即被禁用
//   (2026-08-19 12811 测试实例实测写入,与历史「事故A:重置误禁三包」同型)。
//   另外市场自身也被目录登记(kingofsoysauce.dsh-skin-market),需要防止自禁。
// 手段:三层自愈(见 market-lifecycle.js / market-protect.js / patch-clean.js):
//   1) 源码注入 — 市场 lib/lifecycle.js 的 replay()/internal-plugin 事件/
//      begin() 三处注入保护判定,市场从此完全不再管理受保护包;
//   2) 文本自愈 — 定时 + fs.watch 扫描所有 profile 的 cordis.patch.yml,
//      删除受保护包的 disabled:true 覆盖行(顶层 override 整块删,insert 块内
//      只删 disabled 行,不动其他任何内容);
//   3) 装载器回拉 — loader 就绪后把已处于 disabled 的受保护 entry 原地
//      entry.update({disabled:null}) 拉回启用态。

/** 受保护条目:被皮肤市场误当皮肤管理、必须保持与市场共存的功能插件。 */
export const PROTECT = [
  {
    id: 'skin-market-protect-gal-view',
    package: 'gal-view',
    rowId: 'gal-view',
    why: 'GAL 视窗会话视图(功能插件,被目录误登记为 theme)',
  },
  {
    id: 'skin-market-protect-reasoning-effort',
    package: 'dsh-reasoning-effort',
    rowId: 'reasoning-effort',
    why: '推理档位/模型选择器(功能插件,被目录误登记为 theme)',
  },
  {
    id: 'skin-market-protect-self',
    package: 'dsh-skin-market',
    rowId: 'dsh-skin-market',
    why: '皮肤市场本体(目录含自身登记,防 reconcile 自禁)',
  },
];

/** 供源码注入用的 Set 字面量字符串(单行,可由 market-protect 整行替换升级)。 */
export function protectSetLiteral() {
  const names = PROTECT.map((p) => `'${p.package}'`).join(',');
  return `const __pluginCompatProtect = new Set([${names}]); // dsh-plugin-compat`;
}