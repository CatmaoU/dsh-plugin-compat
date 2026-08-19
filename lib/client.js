/**
 * dsh-plugin-compat — browser half (client.js).
 *
 * Format: classic script registering a CJS-style factory with the shell module
 * loader (same contract as every `dsh.client` bundle). Zero imports: the
 * factory never calls `require`, so `dsh.client.inject` is empty.
 *
 * What it does (v0.2.1 layout fix):
 *   The「展开工具调用」toggle (.dshe-toolx-toggle, injected by dsh-tool-autoexpand)
 *   and the「临时会话」button (.dss-footer-icon, injected by dsh-session-manager)
 *   both anchored to the sidebar footer at the same spot and overlapped each
 *   other. This client half moves BOTH widgets out of the footer and re-inserts
 *   them between the「记忆系统」entry (.NS3bAW_entry) and the「工作区」section
 *   header (.qDHVXG_sectionHeader), restyling them to the memory entry's line
 *   template so the leading glyph aligns at x=24 and the first text char at
 *   x=46 (icon 14px + 8px gap, container padding-left 12px).
 *
 *   v0.2.1 adjustments: the toggle's description line (「新到达的工具调用自动
 *   展开」) is hidden;「临时会话」comes first,「展开工具调用」second; the
 *   temporary-chat label font matches the memory entry exactly (13px / 400 /
 *   line-height normal) while the expand-tool-calls title keeps its own
 *   type (14px / 600).
 *
 *   DOM moves are safe: React attaches synthetic events at the root, and the
 *   widgets' own listeners travel with the nodes. A MutationObserver re-projects
 *   if React re-renders and moves the nodes back to the footer / drops the
 *   wrapper.
 */
window.__ModuleLoader__.load({
	id: "dsh-plugin-compat",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		var DONE_KEY = "dsh-plugin-compat:toolbar-projected";
		var WRAPPER_CLS = "dpc-toolbar";
		var STYLE_ID = "dpc-toolbar-style";
		var lastGuardRun = 0;

		// ── style: memory-entry aligned line template ──
		function injectStyle() {
			if (document.getElementById(STYLE_ID)) return;
			var css = [
				"." + WRAPPER_CLS + " {",
				"  display: block;",
				"  width: 100%;",
				"  margin: 0;",
				"  padding: 0;",
				"  box-sizing: border-box;",
				"  font-size: 14px;",
				"}",
				// 展开工具调用 toggle:单行(说明文字已按需隐藏),标题行按记忆系统行模板对齐
				"." + WRAPPER_CLS + " .dshe-toolx-toggle {",
				"  display: flex;",
				"  flex-direction: column;",
				"  align-items: stretch;",
				"  width: 100%;",
				"  margin: 0;",
				"  padding: 0 12px;",
				"  box-sizing: border-box;",
				"  background: transparent;",
				"  border: 0;",
				"  box-shadow: none;",
				"  border-radius: 6px;",
				"  text-align: left;",
				"  cursor: pointer;",
				"}",
				"." + WRAPPER_CLS + " .dshe-toolx-head {",
				"  display: flex;",
				"  align-items: center;",
				"  height: 32px;",
				"  gap: 8px;",
				"  min-width: 0;",
				"}",
				"." + WRAPPER_CLS + " .dshe-toolx-icon {",
				"  display: inline-flex;",
				"  align-items: center;",
				"  justify-content: center;",
				"  flex: 0 0 14px;",
				"  width: 14px;",
				"  height: 14px;",
				"  line-height: 14px;",
				"  font-size: 14px;",
				"  text-align: center;",
				"}",
				"." + WRAPPER_CLS + " .dshe-toolx-title {",
				"  font-size: 14px;",
				"  white-space: nowrap;",
				"}",
				"." + WRAPPER_CLS + " .dshe-toolx-desc {",
				"  display: none;", /* 说明文字「新到达的工具调用自动展开」按需隐藏 */
				"}",
				// 临时会话按钮:单行,与记忆系统同模板
				"." + WRAPPER_CLS + " .dss-footer-icon {",
				"  display: flex;",
				"  align-items: center;",
				"  gap: 8px;",
				"  width: 100%;",
				"  height: 32px;",
				"  margin: 0;",
				"  padding: 0 12px;",
				"  box-sizing: border-box;",
				"  background: transparent;",
				"  border: 0;",
				"  box-shadow: none;",
				"  border-radius: 6px;",
				"  justify-content: flex-start;",
				"  text-align: left;",
				"  cursor: pointer;",
				"}",
				"." + WRAPPER_CLS + " .dss-footer-icon svg {",
				"  flex: 0 0 14px;",
				"  width: 14px;",
				"  height: 14px;",
				"}",
				"." + WRAPPER_CLS + " .dss-footer-label {",
				"  font-size: 13px;", /* 与「记忆系统」label 一致 */
				"  font-weight: 400;",
				"  line-height: normal;",
				"  white-space: nowrap;",
				"}",
				"." + WRAPPER_CLS + " .dshe-toolx-toggle:hover,",
				"." + WRAPPER_CLS + " .dss-footer-icon:hover {",
				"  background: rgba(127, 127, 127, 0.08);",
				"}"
			].join("\n");
			var style = document.createElement("style");
			style.id = STYLE_ID;
			style.textContent = css;
			(document.head || document.documentElement).appendChild(style);
		}

		// ── relocate the two widgets into the wrapper before「工作区」──
		function project() {
			if (window[DONE_KEY]) return;
			var memo = document.querySelector(".NS3bAW_entry"); // 记忆系统
			var ws = document.querySelector(".qDHVXG_sectionHeader"); // 工作区
			var toolx = document.querySelector(".dshe-toolx-toggle"); // 展开工具调用
			var dss = document.querySelector(".dss-footer-icon"); // 临时会话
			if (!memo || !ws || !toolx || !dss) return; // 等待下一次守卫
			// 元素仍在 footer 才搬;若已被别的投影搬走则跳过移动
			var wrapper = document.querySelector("." + WRAPPER_CLS);
			if (!wrapper) {
				wrapper = document.createElement("div");
				wrapper.className = WRAPPER_CLS;
				wrapper.setAttribute("data-dpc", "sidebar-layout");
				ws.parentNode.insertBefore(wrapper, ws);
			}
			if (dss.parentNode !== wrapper && dss.parentNode !== memo) {
				wrapper.appendChild(dss);
			}
			if (toolx.parentNode !== wrapper && toolx.parentNode !== memo) {
				wrapper.appendChild(toolx);
			}
			// 顺序:临时会话 在前、展开工具调用 在后
			if (wrapper.children.length > 1 && wrapper.children[0] !== dss) {
				wrapper.insertBefore(dss, wrapper.children[0]);
			}
			window[DONE_KEY] = true;
		}

		// ── guard: re-project when React re-renders and drops the projection ──
		function guard() {
			var now = Date.now();
			if (now - lastGuardRun < 500) return;
			lastGuardRun = now;
			var wrapper = document.querySelector("." + WRAPPER_CLS);
			var toolx = document.querySelector(".dshe-toolx-toggle");
			var dss = document.querySelector(".dss-footer-icon");
			var broken = !wrapper;
			if (!broken && toolx && toolx.parentNode !== wrapper) broken = true;
			if (!broken && dss && dss.parentNode !== wrapper) broken = true;
			if (broken && (toolx || dss)) {
				window[DONE_KEY] = false;
				project();
			}
		}

		function watch() {
			var mo = new MutationObserver(function () { guard(); });
			mo.observe(document.body || document.documentElement, {
				childList: true,
				subtree: true
			});
		}

		module.exports.apply = function () {
			injectStyle();
			// 先等官方区渲染出来再投影
			var mo = new MutationObserver(function (muts, self) {
				if (document.querySelector(".NS3bAW_entry")) {
					self.disconnect();
					project();
					watch();
				}
			});
			mo.observe(document.body || document.documentElement, {
				childList: true,
				subtree: true
			});
			if (document.querySelector(".NS3bAW_entry")) {
				mo.disconnect();
				project();
				watch();
			}
		};

		return module.exports;
	}
});