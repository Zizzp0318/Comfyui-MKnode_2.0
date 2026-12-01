// Comfyui_MKnode —— Nodes 2.0 开关（ToggleGroup）配色
//
// 为什么要绕这一层：Nodes 2.0（Vue 渲染）下 Boolean / toggle widget 是 ToggleGroup 的
// 两个分段按钮，选中态写死在样式表里（data-[state=on]:bg-secondary-background），
// 不走 canvas 的 drawWidget，所以只能给节点补一段「只作用于本节点」的 CSS 覆盖。
//
// 目前的使用者：
//   web/ignore_groups.js  「MK 禁用（忽略）青春版 V2」的每组开关（颜色可在设置里改）
//   web/save_image.js     「MK 图像保存 V2」的「保存元数据」「仅预览」（固定色）
//
// 注意：只在 Nodes 2.0 界面（设置项 Comfy.VueNodes.Enabled）下生效，旧 canvas 界面无效。

/** 默认开关色（暗金），与「MK 禁用（忽略）青春版 V2」保持一致。 */
export const MK_SWITCH_COLOR = "#a89961";

/**
 * 颜色深浅决定前景文字用黑还是白（浅色底上白字看不清）。
 * 用 ITU-R BT.601 亮度加权，阈值 150 是在暗金/亮金之间试出来的分界。
 */
export function isLightColor(hex) {
    if (!hex || hex.length < 7) return false;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) > 150;
}

// node → { el, nodeId, key }。用 WeakMap 挂节点对象上，节点被回收时不拖累内存。
const _states = new WeakMap();

/**
 * 给某个节点的开关选中态上色。幂等：node.id 与颜色都没变时不重写样式表，
 * 所以可以在轮询里反复调用（不会每帧触发一次样式重算）。
 *
 * @param {object} node  LiteGraph 节点（需要已有 id）
 * @param {string} color #RRGGBB，非法值退回 MK_SWITCH_COLOR
 */
export function paintToggleColor(node, color = MK_SWITCH_COLOR) {
    if (!node || node.id == null) return;
    const hex = /^#[0-9a-fA-F]{6}$/.test(String(color)) ? String(color) : MK_SWITCH_COLOR;
    const nodeId = String(node.id);

    let state = _states.get(node);
    if (!state) {
        state = { el: null, nodeId: "", key: "" };
        _states.set(node, state);
    }

    const key = `${nodeId}|${hex}`;
    if (key === state.key && state.el && state.el.isConnected) return;
    state.key = key;

    // node.id 变了（复制粘贴 / 撤销后重新入图）：旧规则的选择器已经失效，重建 style 元素
    if (state.el && state.nodeId !== nodeId) {
        state.el.remove();
        state.el = null;
    }
    if (!state.el) {
        state.el = document.createElement("style");
        document.head.appendChild(state.el);
    }
    state.el.id = `mk-switch-color-${nodeId}`;
    state.nodeId = nodeId;

    const fg = isLightColor(hex) ? "#1b1b1b" : "#ffffff";
    const sel = `.lg-node[data-node-id="${CSS.escape(nodeId)}"]`;
    state.el.textContent =
        `${sel} [data-state="on"] {` +
        ` background-color: ${hex} !important; color: ${fg} !important; }` +
        `${sel} [data-state="on"]:hover { background-color: ${hex} !important; }`;
}

/** 节点被删除时清掉它的样式表，避免 style 元素越积越多。 */
export function clearToggleColor(node) {
    const state = node ? _states.get(node) : null;
    if (!state) return;
    state.el?.remove();
    _states.delete(node);
}
