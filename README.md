# dsh-plugin-compat · DSH 插件兼容(Plugin Compat)

**DSH 插件兼容层**:把插件与插件之间(或插件与宿主语义之间)的兼容/共存问题,
统一以「兼容规则」形式收敛在这里管理。以后遇到任何插件兼容问题,修复补丁都
写进本插件的规则里,由插件在每次启动时幂等应用并自愈。

- 形态:host 半,cordis bundle 插件(纯 ESM,零运行时依赖)
- 兼容:dsh ≥ 0.1.0-rc.5,node ≥ 22.19.0
- 发布:https://github.com/CatmaoU/dsh-plugin-compat

---

## v0.2.1 调整(在 v0.2.0 布局修复基础上)

- 隐藏「展开工具调用」的说明文字「新到达的工具调用自动展开」
  (`.dshe-toolx-desc` `display: none`),开关行恢复单行 32px,与记忆系统同高;
- **位置互换**:「临时会话」在上、「展开工具调用」在下
  (wrapper children 顺序 = `[.dss-footer-icon, .dshe-toolx-toggle]`);
- 「临时会话」label 字体对齐记忆系统:13px / 400 / line-height normal
  (实测 `.NS3bAW_entryLabel` 即 13px 常规);
- 「展开工具调用」title 字体与大小**保持不变**(14px / 600);
- 其余 v0.2.0 机制(对齐 x=24/46、MutationObserver 守卫、client 半需完整重启
  生效)不变。

---

## v0.2.0 内置修复:sidebar 布局(展开工具调用 × 临时会话 冲突)

### 问题背景

「展开工具调用」开关(`dsh-tool-autoexpand` 注入的 `.dshe-toolx-toggle`)
与「临时会话」按钮(`dsh-session-manager` 注入的 `.dss-footer-icon`)都锚定在
侧边栏 footer 同一区域,实测相互重叠(`.dshe-toolx-toggle` y756 h58 vs
`.dss-footer-icon` y760 h34,水平 x30-274 同为 footer 常量布局)。

### 修复手段(client 半,`lib/client.js`)

- 新增 `dsh.client` 声明(`platform: web` / `immediately: true`),bundle 伺服
  于 `/plugins/dsh-plugin-compat/client.js`(注意:client 注册只在完整启动时
  构建,hot reload 不重建,需重启 DSH 生效)。
- `apply()` 在 DOM 中就绪后把两个控件**移动**到 `.dpc-toolbar` 包裹容器,
  插在「记忆系统」(`.NS3bAW_entry`)与「工作区」(`.qDHVXG_sectionHeader`)
  之间(v0.2.0 展开在前、临时在后;v0.2.1 起互换,临时会话在上)。
- 样式对齐「记忆系统」按钮:图标起 x=24(容器 padding-left 12px)、文字首字
  x=46(icon 14px + 8px gap),行高 32px,扁平无边框。
- `MutationObserver` 守卫:React 重渲染把元素移回 footer / wrapper 丢失时
  自动重新投影(500ms 节流)。
- DOM 移动安全:React 合成事件挂在 root 委托上,控件自带监听随节点迁移,
  不破坏原插件任何交互。

### 验证

```bash
# 12811 第二实例(完整启动)实测:
#  - wrapper .dpc-toolbar 位于记忆系统与工作区之间,children=[.dss-footer-icon, .dshe-toolx-toggle](v0.2.1)
#  - 展开开关 icon x=24 / title x=46;临时会话 svg x=24 / label x=46(与记忆系统一致)
#  - desc 说明文字隐藏,两行均为单行 32px,0 console error
```

---

## v0.1.0 内置规则:skin-market-protect(皮肤市场误禁功能插件)

### 问题背景

皮肤市场 `dsh-skin-market` 的 `data/catalog.json` 按**包名**登记皮肤。
以下功能插件被目录收录为 `theme` 类"皮肤":

| 插件 | 目录条目 | 作用 |
|---|---|---|
| `gal-view` | `ayase34.gal-view` | GAL 视窗会话视图(Galgame 风格) |
| `dsh-reasoning-effort` | `statem-li.dsh-reasoning-effort` | Codex 式模型/推理档位选择器 |
| `dsh-skin-market` | `kingofsoysauce.dsh-skin-market` | 皮肤市场本体(目录含自身) |

市场语义 = "管理所有已安装目录皮肤,同一时间只允许一个处于激活态":
`lib/lifecycle.js` 的 `replay()` 会把「非当前激活皮肤(activeSkinId)」写成
`cordis.patch.yml` 里的 `- id: <pkg> / disabled: true` 覆盖行 → **下次重启即
禁用这些功能插件**(2026-08-19 第二实例挂载时实测写入,与市场历史"重置误禁
三包"事故同型)。

### 兼容手段(三层,全部幂等)

1. **源码注入**(`lib/market-protect.js` → `lib/market-lifecycle.js`):
   把市场 `lib/lifecycle.js` 的 `replay()` / `internal/plugin` 事件 /
   `begin()` 三处注入保护判定,市场从此**完全不再管理**受保护包
   (不登记、不写禁用、不接受激活/卸载等市场操作)。锚点失配则跳过并记日志,
   绝不硬改。
2. **文本自愈**(`lib/patch-clean.js`):`apply()` 时全量巡检所有 profile 的
   `cordis.patch.yml`,删除受保护包的 `disabled: true/null` 覆盖行
   (顶层 override 整块删,insert 块内只删 disabled 行,其余内容一字不动)。
   另挂「尽力而为」的 15s 定时器与 `fs.watch` —— 实测宿主对插件模块的定时
   回调做打桩(`setInterval.toString()` 非 native,注册后不触发),因此
   **可靠的自愈时机 = 插件每次加载/重载/DSH 重启时的 apply 首轮**;
   定时器/watch 仅在可触发该回调的环境下作为额外保险。
3. **装载器回拉**(`lib/index.js`):loader 就绪后,把已处于 disabled 状态的
   受保护 entry 原地 `entry.update({disabled: null})` 拉回启用。

第 1 层管"将来不会再写",第 2/3 层管"已经写了/其它实例竞态窗口"。
真实皮肤(如 maid-atelier)的市场管理不受影响,照常激活/停用。

### 验证方法

```bash
# 插件日志
Get-Content "$env:USERPROFILE\.dsh\logs\dsh-plugin-compat.log" -Tail 20
# 受保护插件应始终 active
dsh plugin --profile web list | Select-String "gal-view|reasoning-effort|skin-market"
# patch 中不得存在受保护包的 disabled:true 覆盖行
Select-String -Path "$env:USERPROFILE\.dsh\profiles\web\cordis.patch.yml" -Pattern "gal-view|reasoning-effort" 
```

模拟事故(追加禁用行,插件在下次加载/重载/重启时自动清掉;定时器在宿主内可能
不派发,不要依赖运行期即时自愈):

```yaml
# 追加到 cordis.patch.yml 末尾:
- id: gal-view
  disabled: true
- id: reasoning-effort
  disabled: true
```

## 已知限制

- 宿主对插件模块的全局/ctx 定时回调(`setInterval`、`fs.watch`、部分事件)
  存在打桩(实测 `setInterval.toString()` 返回非 native),运行期「即时周期
  自愈」在部分环境不可用;已通过「市场源码注入免疫」消除主要污染源,并以
  apply 首轮巡检兜底,无需人工干预。
- 跨进程实例(如测试用的第二实例)写入的 patch 残留,在该实例下次
  加载/重载/重启时清除。

## 如何添加新的兼容项(重要)

以后任何插件兼容问题,按以下方式把补丁加进本插件:

1. **皮肤市场类(误禁/误管理)**:在 `lib/rules.js` 的 `PROTECT` 数组扩展条目
   (`{ id, package, rowId, why }`);
2. **其它 host 侧规则**:在 `lib/index.js` 的 `apply()` 注册一条新的规则分支,
   复杂规则独立成 `lib/<rule>-*.js`,规则内实现 apply/self-heal,全部幂等;
3. **UI 布局类**:
   - 在 `lib/client.js` 的 `apply()` 里按需扩展投影逻辑(
     找不到元素会等待;DOM 重排一律走 wrapper + MutationObserver 守卫);
   - `package.json` 保持 `dsh.client = { platform: 'web', inject: [], immediately: true }`
     与 `exports["./client"]`;
   - **client 半变更必须完整重启 DSH(或第二实例)才能生效**,hot reload 不重建
     client 注册;
   - `node --check` + `npm run check` + (`test-offline.mjs` 保持全绿);
4. 在 README 的本节登记新修复/规则。

## 安装

```bash
dsh plugin --profile web add github:CatmaoU/dsh-plugin-compat
# 或本地 tgz:
dsh plugin --profile web install ./dsh-plugin-compat-0.2.1.tgz
```

重启 DSH 后,插件在每次启动时自动完成:市场注入 + patch 巡检 + 装载器回拉
+ sidebar 布局投影(client 半,仅 web 端)。

## FAQ

- **重装/升级皮肤市场会还原我的注入吗?** 会还原(市场是 git 依赖,重装重置
  node_modules)。本插件每次启动都会重打注入,无需手动操作;市场升级后若
  锚点变化,插件会"跳过并记日志",届时升级本插件的 `market-lifecycle.js`
  锚点即可。
- **为什么入口 `begin()` 也被拦截?** 受保护包不属于"皮肤",市场对它们执行
  install/activate/deactivate/uninstall 都会产生错误的状态改写,直接拦截更安全。