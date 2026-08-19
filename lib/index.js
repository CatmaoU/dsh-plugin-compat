// dsh-plugin-compat — DSH 插件兼容层(host 半,纯 ESM,零运行时依赖)。
//
// 设计:规则驱动的兼容插件。规则注册表 = lib/rules.js;每层规则的处理实现
// 放 lib/<rule>-*.js。以后任何插件兼容/共存问题,追加一条规则即可。
//
// v0.1.0 内置规则 skin-market-protect(三层,全部幂等):
//   1) market-protect.js   — 源码注入:让皮肤市场不再管理受保护包;
//   2) patch-clean.js      — 文本自愈:删掉受保护包的 disabled:true 覆盖行;
//   3) entries-reenable    — 装载器回拉:把已被 disabled 的受保护 entry 拉回。
// 1 层管「将来不会再写」,2/3 层管「已经写了的(含其它实例/旧实例竞态窗口)」。
//
// 调度器为模块级单例(普通 Node timer+watch,不由 cordis 子上下文托管 ——
// 实测 ctx.inject 派生子上下文若被 dispose,其内部创建的定时器会一并消亡,
// 导致自愈静默失效;模块级单例独立于任何上下文生命周期)。
// 日志:~/.dsh/logs/dsh-plugin-compat.log。

import { appendFileSync, mkdirSync, watch } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { PROTECT } from './rules.js';
import { applyMarketProtect } from './market-protect.js';
import { sweepAllPatches, patchFileCandidates } from './patch-clean.js';

export const name = 'dsh-plugin-compat';
// 声明式服务注入(cordis):声明 'timer' 后,apply 的 ctx 才能解析
// ctx.setInterval(混入的 timer 服务)。与 super-injector daemon 模板一致
// (模板 export const inject = ['timer', 'llm'])。不声明会抛
// "cannot get property \"timer\" without inject"。
export const inject = ['timer'];

const HEAL_INTERVAL_MS = 15_000;
const WATCH_DEBOUNCE_MS = 3_000;
const HEARTBEAT_EVERY_MS = 300_000;

let logPath = '';
function log(...parts) {
  if (!logPath) {
    const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
    logPath = path.join(home, 'logs', 'dsh-plugin-compat.log');
  }
  const line = `[${new Date().toISOString()}] ${parts.join(' ')}\n`;
  try {
    mkdirSync(path.dirname(logPath), { recursive: true });
    appendFileSync(logPath, line, 'utf8');
  } catch { /* 日志不可写不阻塞主流程 */ }
  console.log('[dsh-plugin-compat]', parts.join(' '));
}

// ── 装载器回拉 ───────────────────────────────────────────────────────
async function reenableEntries(loader) {
  if (!loader) return 0;
  let entries = [];
  try { entries = [...loader.entries()]; } catch { return 0; }
  let fixed = 0;
  for (const p of PROTECT) {
    for (const entry of entries) {
      const opt = entry?.options || {};
      const hit = opt.name === p.rowId || opt.id === p.rowId || opt.name === p.package || opt.id === p.package;
      if (hit && opt.disabled === true) {
        try {
          await entry.update({ disabled: null }, false, true);
          log(`reload: ${p.package}(${opt.id || opt.name}) 已从 disabled 拉回启用`);
          fixed++;
        } catch (error) {
          log(`reload: ${p.package} 回拉失败 — ${error.message}`);
        }
      }
    }
  }
  return fixed;
}

/** 一轮完整巡检(可反复调用)。 */
function healRound() {
  try {
    const r = sweepAllPatches(log);
    if (r.results.some((x) => x.changed)) log(`clean: 本轮清理完成`);
  } catch (error) { log(`clean: 巡检异常 — ${error.message}`); }
  try {
    reenableEntries(scheduler?.loader).then((n) => { if (n > 0) log(`reload: 本轮拉回 ${n} 个 entry`); }).catch((e) => log(`reload: 异常 — ${e.message}`));
  } catch (error) { log(`reload: 异常 — ${error.message}`); }
}

// ── 模块级单例调度器 ─────────────────────────────────────────────────
// 时序来源:优先 ctx.setInterval(cordis 上下文托管,宿主内唯一可靠触发的
// 定时器 —— 实测本宿主对插件模块的全局 setInterval 不调度);CLI/无 ctx 时
// 兜底普通 Node timer。模块级单例:重载/重挂不叠加。
let scheduler = null;   // { loader, timer, ctxTimer, watchers, token }
let schedulerToken = 0;

function stopScheduler(token) {
  if (scheduler === null || scheduler.token !== token) return;
  try { if (typeof scheduler.timerDispose === 'function') scheduler.timerDispose(); } catch { /* noop */ }
  try { if (scheduler.timer) clearInterval(scheduler.timer); } catch { /* noop */ }
  try { if (typeof scheduler.eventDispose === 'function') scheduler.eventDispose(); } catch { /* noop */ }
  for (const w of scheduler.watchers) { try { w.close(); } catch { /* noop */ } }
  scheduler = null;
}

function startScheduler(ctx, loader) {
  const token = ++schedulerToken;
  if (scheduler !== null && scheduler.token === token - 1) {
    // 已有实例:只更新 loader 引用,不重复建定时器。
    scheduler.loader = loader ?? scheduler.loader;
    return;
  }
  const self = { loader: loader ?? null, timer: null, timerDispose: null, watchers: [], token, lastHeartbeat: 0, lastWatchSweep: 0, eventDispose: null };
  const tick = () => {
    const now = Date.now();
    if (now - self.lastHeartbeat >= HEARTBEAT_EVERY_MS) {
      self.lastHeartbeat = now;
      log('heartbeat: 巡检存活');
    }
    try { healRound(); } catch (error) { log(`巡检异常 — ${error.message}`); }
  };
  scheduler = self;
  let source = null;
  // 1) cordis timer 服务 —— 尽力而为的双保险(实测本宿主内 TimerService.interval
  //    底层就是全局 setInterval,宿主若给插件模块打桩空定时器则不会触发;
  //    真正可靠的自愈通道是 fs.watch 与 internal/plugin 事件,见下)。
  try {
    if (typeof ctx?.setInterval === 'function') {
      self.timerDispose = ctx.setInterval(tick, HEAL_INTERVAL_MS);
      source = 'timer service (ctx.setInterval)';
      log(`scheduler: 已启动 — 定时器=${source}, 每 ${HEAL_INTERVAL_MS}ms 巡检`);
    }
  } catch (error) {
    log(`scheduler: ctx.setInterval 调用失败 — ${error.message},降级全局`);
  }
  // 2) 全局 setInterval 兜底(CLI 直跑等无 timer 服务的场景)。
  if (source === null) {
    try {
      self.timer = setInterval(tick, HEAL_INTERVAL_MS);
      self.timer?.unref?.();
      source = 'global setInterval (兜底)';
      log(`scheduler: 已启动 — 定时器=${source}`);
    } catch (error) {
      log(`scheduler: 全局定时器失败 — ${error && error.message ? error.message : String(error)}`);
    }
  }
  log(`scheduler: diag typeof setTimeout=${typeof setTimeout} setInterval=${typeof setInterval} native=${String(setInterval).includes('[native code]')}`);
  // 3) fs.watch 主自愈通道:Windows 上直接 watch 单个文件可能只报 rename 漏掉
  //    modify,因此改为 watch 每个 patch 文件的父目录(去重),回调按 basename
  //    过滤后**直接同步** sweep(1s 节流),不依赖 JS 定时器。
  try {
    const files = patchFileCandidates();
    const byDir = new Map();
    for (const file of files) byDir.set(path.dirname(file), (byDir.get(path.dirname(file)) || []).concat(path.basename(file)));
    for (const [dir, names] of byDir) {
      const w = watch(dir, { persistent: true }, () => {
        const now = Date.now();
        if (now - self.lastWatchSweep < 1000) return;
        self.lastWatchSweep = now;
        try {
          const r = sweepAllPatches(log);
          if (r.results.some((x) => x.changed)) log(`watch: patch 变更 → 清理完成`);
          else log('watch: patch 变更 → 无受保护覆盖');
        } catch (error) { log(`watch: 清理异常 — ${error.message}`); }
      });
      self.watchers.push(w);
    }
    if (files.length > 0) log(`scheduler: watch 已挂 ${byDir.size} 个目录 (${files.length} 份 patch)`);
  } catch (error) { log(`watch: 监控建立异常 — ${error.message}`); }
  // 4) internal/plugin 事件钩子:皮肤市场的 replay/事件回调(写 disabled 覆盖的
  //    源头)都挂在同一个事件上;我们后注册一样收到,派发完毕后隔一拍自愈,
  //    覆盖「启动 reconcile / 换肤」等一切市场主动写路径。
  try {
    if (typeof ctx?.on === 'function') {
      self.eventDispose = ctx.on('internal/plugin', () => {
        void (async () => {
          await Promise.resolve(); // 让同一事件队列里先注册的 listener(含市场)先完成
          try { healRound(); } catch (error) { log(`event: 自愈异常 — ${error.message}`); }
        })();
      });
      log('scheduler: internal/plugin 事件钩子已注册');
    }
  } catch (error) { log(`event: 钩子注册异常 — ${error.message}`); }
}

/** 宿主入口。apply 每轮(首装/重载/重启):
 *  1) 对市场副本做源码注入;
 *  2) 立即巡检一轮(清已有覆盖 + 拉回装载器);
 *  3) 确保模块级调度器存活;loader 就绪后备注入引用。
 */
export function apply(ctx) {
  log('apply: 启动 (v0.1.0)');
  // 整体防崩溃:宿主 loader 要求 apply 绝不对外抛出,否则 fiber 记为 failed。
  try {
    try {
      const mr = applyMarketProtect(log);
      log(`apply: 市场注入完成 — 发现 ${mr.files} 份副本`);
    } catch (error) {
      log(`apply: 市场注入异常 — ${error.message}`);
    }
    startScheduler(ctx, null);
  } catch (error) {
    log(`apply: 调度器建立异常 — ${error && error.stack ? error.stack.split('\n').slice(0, 4).join(' | ') : error}`);
  }
  try { healRound(); } catch (error) { log(`apply: 首轮巡检异常 — ${error.message}`); }

  // loader 就绪后:更新调度器引用 + 立即回拉一次。
  const useLoader = (loader) => {
    if (scheduler) scheduler.loader = loader;
    reenableEntries(loader).then((n) => { if (n > 0) log(`reload: loader 就绪后拉回 ${n} 个 entry`); }).catch((e) => log(`reload: 异常 — ${e.message}`));
  };
  try {
    if (typeof ctx?.inject === 'function') ctx.inject(['loader'], (host) => useLoader(host?.loader));
    else useLoader(ctx?.loader);
  } catch (error) {
    log(`loader 注入失败(降级为纯文本自愈)— ${error.message}`);
  }

  // 上下文销毁时停调度器(带 token 防误杀新实例);模块级定时器本身不依赖
  // 上下文存活,这只负责优雅清理。
  try {
    const eff = ctx?.effect ?? ctx?.host?.effect;
    if (typeof eff === 'function') {
      const token = scheduler?.token;
      eff(() => { if (scheduler && scheduler.token === token) stopScheduler(token); }, 'dsh-plugin-compat: heal');
    }
  } catch { /* 无 effect 时不注册清理(单例继续存活) */ }
}