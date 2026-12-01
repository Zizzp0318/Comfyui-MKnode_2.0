// MK 图像选择器 V2 —— 前端（仅 Nodes 2.0 / DOM 渲染）
//
// 节点面板是一块 DOM widget：div/img 网格 + DOM 按钮，全部交互在 DOM 层完成。
// 本文件不含任何 LiteGraph canvas 兼容代码——旧界面的 onDrawBackground 画图、
// onMouseDown 命中检测、以及"把滚轮/中键喂给 canvas.processMouse*"的转发
// 分支都已删除（本项目只支持 Nodes 2.0）。
//
// 与后端约定的三样东西：
//   NODE_TYPE     MK_ImageSelectorV2
//   ROUTE_SELECT  POST /mk_isel_v2/select
//   EVENT_UPDATE  mk_image_selector_v2_update

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const NODE_TYPE = "MK_ImageSelectorV2";
const ROUTE_SELECT = "/mk_isel_v2/select";
const EVENT_UPDATE = "mk_image_selector_v2_update";
const STYLE_ID = "mk-isel-style";

// 面板是「弹性 widget」：高度跟随节点本体剩余空间，由用户拖拽决定
// （不要给 widget 设固定高度，否则节点高度会被锁死）
const MIN_PANEL_HEIGHT = 200;
const MIN_NODE_SIZE = [320, 320];
const DEFAULT_NODE_SIZE = [360, 560];

// 候选图 ≤ 该数量时优先「按原比例铺排」：卡片铺满整个预览区，节点越大卡片越大
// （12 张时 2048 种分行组合、单次约 1.3ms，拖拽缩放时也够快）
const MAX_FIT_COUNT = 12;
const CARD_GAP = 6;
// 卡片最小可读边长：铺排结果低于它（图太多 / 面板太小）就退回等比方格 + 滚动，
// 但方格边长同样由面板尺寸反推，所以放大节点依旧会变大
const MIN_CARD_SIZE = 44;
// 铺排方案轻微超高（整体缩小到 ≥ 该比例）时仍视为可用：
// 缩 6% 肉眼几乎无感，却能避免「差 2px 就换成一版更空的排布」
const MILD_OVERFLOW_SCALE = 0.94;

// 预览排布版本号，显示在状态栏里：改了前端后用它确认浏览器加载的是新脚本
const LAYOUT_VERSION = "fit-v3";

const MODE_ALWAYS_PAUSE = "always_pause";
const MODE_PASSTHROUGH = "passthrough";

const CSS = `
/* ===== 设计变量（深 / 浅两套，由 installTheme 写到 :root） ===== */
.mk-isel-wrap {
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    /* 兜底下限：极端情况下（父级高度不确定）也不至于塌成 0 */
    min-height: 200px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    background: var(--mk-isel-panel);
    border: 1px solid var(--mk-isel-line);
    border-radius: 9px;
    font: 12px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    color: var(--mk-isel-text);
    overflow: hidden;
    transition: border-color .2s;
    -webkit-font-smoothing: antialiased;
}
/* 等待用户选择：边框点亮（不再整块染绿） */
.mk-isel-wrap[data-executing="1"] { border-color: var(--mk-isel-accent-line); }
.mk-isel-wrap * { box-sizing: border-box; }
.mk-isel-wrap button { font-family: inherit; }

/* ===== 顶部状态栏 ===== */
.mk-isel-head {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 20px;
}
.mk-isel-chip {
    display: flex;
    align-items: center;
    gap: 5px;
    height: 20px;
    padding: 0 8px;
    border-radius: 6px;
    font-size: 10px;
    letter-spacing: .2px;
    border: 1px solid var(--mk-isel-line);
    background: var(--mk-isel-panel-2);
    color: var(--mk-isel-dim);
    transition: color .15s, background .15s, border-color .15s;
}
.mk-isel-chip > i {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: currentColor;
    flex: 0 0 auto;
}
.mk-isel-chip b { font-weight: 600; font-variant-numeric: tabular-nums; }
/* 等待选择：蓝色 + 小圆点呼吸 */
.mk-isel-chip.is-run {
    color: var(--mk-isel-blue);
    background: var(--mk-isel-blue-soft);
    border-color: var(--mk-isel-blue-line);
}
.mk-isel-chip.is-run > i { animation: mkIselPulse 1.8s ease-out infinite; }
@keyframes mkIselPulse {
    0% { box-shadow: 0 0 0 0 var(--mk-isel-pulse); }
    70% { box-shadow: 0 0 0 6px var(--mk-isel-pulse-0); }
    100% { box-shadow: 0 0 0 0 var(--mk-isel-pulse-0); }
}
/* 自动通过：绿色 */
.mk-isel-chip.is-auto {
    color: var(--mk-isel-ok);
    background: var(--mk-isel-ok-soft);
    border-color: var(--mk-isel-ok-line);
}
.mk-isel-count { margin-left: auto; font-variant-numeric: tabular-nums; }
.mk-isel-count b { color: var(--mk-isel-blue); }
.mk-isel-count.is-zero b { color: var(--mk-isel-dim); }

/* ===== 缩略图网格 ===== */
.mk-isel-grid {
    box-sizing: border-box;
    /* flex-basis 用 0（而不是 auto）：网格尺寸不再由图片内容撑开，
       否则单张大图会把 DOM 组件顶大，进而把节点高度顶大 */
    flex: 1 1 0%;
    min-height: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
    gap: 6px;
    align-content: start;
    overflow: auto;
    padding-right: 2px;
}
/* 细滚动条：深色系统滚动条在面板里太扎眼 */
.mk-isel-grid::-webkit-scrollbar { width: 6px; }
.mk-isel-grid::-webkit-scrollbar-thumb { background: var(--mk-isel-line-2); border-radius: 3px; }
.mk-isel-grid::-webkit-scrollbar-track { background: transparent; }
/* 候选图 ≤ MAX_FIT_COUNT 张：按图片原始比例排布（卡片宽高/位置由 JS 算好后写 px） */
.mk-isel-grid.is-fit {
    display: block;
    position: relative;
    align-content: normal;
    /* 用 visible 而不是 hidden：卡片坐标已由 JS 算在面板内，这里再裁一次
       会把边缘卡片的悬停外发光切掉一半。真正兜底的是外层 .mk-isel-wrap 的 overflow:hidden */
    overflow: visible;
    padding-right: 0;
}
.mk-isel-grid.is-fit .mk-isel-card {
    position: absolute;
    aspect-ratio: auto;
    min-width: 0;
    min-height: 0;
}

.mk-isel-card {
    box-sizing: border-box;
    position: relative;
    aspect-ratio: 1 / 1;
    border: 1px solid var(--mk-isel-line);
    border-radius: 8px;
    overflow: hidden;
    background: var(--mk-isel-deep);
    cursor: pointer;
    /* 只过渡颜色与阴影：悬停不做位移，卡片位置永远不动 */
    transition: border-color .14s ease, box-shadow .14s ease;
}
/* 悬停：边框点亮 + 外发光。刻意不用 transform: translateY——
   卡片一"飘起来"会和网格里其它卡片错位，看起来像在抖 */
.mk-isel-card:hover {
    border-color: var(--mk-isel-blue);
    box-shadow: 0 0 0 1px var(--mk-isel-blue), 0 0 12px 1px var(--mk-isel-glow);
}
.mk-isel-card img {
    /* 绝对定位：图片自身尺寸完全不参与布局计算，节点高度只由用户拖拽决定 */
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
    pointer-events: none;
}
/* 选中：蓝环 + 对勾 + 轻蒙版（蓝=选择，绿留给"通过/成功"） */
.mk-isel-card.is-selected {
    border-color: var(--mk-isel-blue);
    box-shadow: inset 0 0 0 1px var(--mk-isel-blue), 0 0 8px 0 var(--mk-isel-glow);
}
/* 选中的卡片被悬停时也要发光，且比未选中的更强（否则选中态的规则会把 hover 覆盖掉） */
.mk-isel-card.is-selected:hover {
    box-shadow: inset 0 0 0 1px var(--mk-isel-blue), 0 0 0 1px var(--mk-isel-blue),
                0 0 16px 2px var(--mk-isel-glow);
}
.mk-isel-card.is-selected::after {
    content: "";
    position: absolute;
    inset: 0;
    background: var(--mk-isel-sel-tint);
    pointer-events: none;
}
.mk-isel-badge {
    position: absolute;
    left: 5px;
    top: 5px;
    z-index: 3;
    min-width: 18px;
    height: 15px;
    padding: 0 4px;
    border-radius: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 9px;
    font-weight: 600;
    letter-spacing: .3px;
    color: rgba(255, 255, 255, .9);
    background: var(--mk-isel-glass);
    border: 1px solid var(--mk-isel-glass-line);
    backdrop-filter: blur(6px);
    pointer-events: none;
    font-variant-numeric: tabular-nums;
}
.mk-isel-card.is-selected .mk-isel-badge {
    background: var(--mk-isel-blue);
    border-color: rgba(255, 255, 255, .4);
    color: #fff;
}
.mk-isel-chk {
    position: absolute;
    right: 5px;
    top: 5px;
    z-index: 3;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    display: none;
    place-items: center;
    background: var(--mk-isel-blue);
    color: #fff;
    box-shadow: 0 2px 8px rgba(0, 0, 0, .45);
    pointer-events: none;
}
.mk-isel-chk svg { width: 9px; height: 9px; display: block; }
.mk-isel-card.is-selected .mk-isel-chk { display: grid; }
/* 预览失败：斜纹 + 文案，比单纯变淡更清楚 */
.mk-isel-card.is-broken img { display: none; }
.mk-isel-card.is-broken::before {
    content: "无法预览";
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-size: 9px;
    letter-spacing: .2px;
    color: var(--mk-isel-danger);
    background: repeating-linear-gradient(135deg, var(--mk-isel-danger-soft) 0 6px, transparent 6px 12px);
}

/* ===== 空状态 ===== */
.mk-isel-grid.is-empty { display: flex; align-items: stretch; }
.mk-isel-empty {
    flex: 1 1 auto;
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 18px;
    border-radius: 8px;
    border: 1px dashed var(--mk-isel-line-2);
    background: radial-gradient(circle at 50% 42%, var(--mk-isel-blue-soft), transparent 70%);
    text-align: center;
}
.mk-isel-empty svg { width: 24px; height: 24px; color: var(--mk-isel-dim-2); flex: 0 0 auto; }
.mk-isel-empty .t { font-size: 11.5px; color: var(--mk-isel-text-2); letter-spacing: .2px; }
.mk-isel-empty .s { font-size: 10px; color: var(--mk-isel-dim); line-height: 1.6; max-width: 240px; }

/* ===== 底部操作 ===== */
/* 两个按钮各占一半：用 grid 1fr 1fr，跟文字长度无关 */
.mk-isel-actions {
    flex: none;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
}
.mk-isel-btn {
    box-sizing: border-box;
    height: 32px;
    padding: 0 10px;
    border-radius: 8px;
    cursor: pointer;
    font-size: 12px;
    font-weight: 500;
    letter-spacing: .2px;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 1px solid transparent;
    transition: background .14s, border-color .14s, color .14s, transform .06s;
}
.mk-isel-btn:active:not(:disabled) { transform: translateY(1px); }
/* 主操作：纯色实心（不用渐变 + 大投影，那种"塑料感"和整体扁平风格不搭） */
.mk-isel-btn.is-primary {
    background: var(--mk-isel-btn);
    border-color: var(--mk-isel-btn);
    color: #fff;
}
.mk-isel-btn.is-primary:hover:not(:disabled) {
    background: var(--mk-isel-btn-hover);
    border-color: var(--mk-isel-btn-hover);
}
/* 次要操作：也是实心，只是用中性底色 —— 比"只有一圈描边"更完整 */
.mk-isel-btn.is-ghost {
    background: var(--mk-isel-panel-2);
    border-color: var(--mk-isel-line-2);
    color: var(--mk-isel-text-2);
}
.mk-isel-btn.is-ghost:hover:not(:disabled) {
    background: var(--mk-isel-raise);
    border-color: var(--mk-isel-line-2);
    color: var(--mk-isel-text);
}
.mk-isel-btn:disabled { cursor: default; }
.mk-isel-btn.is-primary:disabled {
    background: var(--mk-isel-raise);
    border-color: var(--mk-isel-line);
    color: var(--mk-isel-dim);
}
.mk-isel-btn.is-ghost:disabled {
    background: transparent;
    border-color: var(--mk-isel-line);
    color: var(--mk-isel-dim);
    opacity: .7;
}
`;

// ── 配色：与「多媒体素材加载 / 图像对比」同一套设计语言 ──────────────────────
// 变量写到 :root，切主题时由 MutationObserver 重算；只在本包用 --mk-isel-* 前缀，
// 不会和别的插件互相覆盖。
const PALETTE = {
    // 变量名: [深色主题值, 浅色主题值]
    "--mk-isel-panel": ["#15171c", "#fafbfd"],
    "--mk-isel-panel-2": ["#1b1e25", "#f2f4f8"],
    "--mk-isel-raise": ["#242833", "#e9edf4"],
    "--mk-isel-deep": ["#0b0c10", "#eceff4"],
    "--mk-isel-line": ["rgba(255,255,255,.075)", "rgba(18,25,38,.09)"],
    "--mk-isel-line-2": ["rgba(255,255,255,.14)", "rgba(18,25,38,.18)"],
    "--mk-isel-text": ["#e9ebf1", "#1a1e26"],
    "--mk-isel-text-2": ["#b6bcc9", "#3f4654"],
    "--mk-isel-dim": ["#818a9b", "#5f6774"],
    "--mk-isel-dim-2": ["#5d6574", "#6f7887"],
    "--mk-isel-blue": ["#5b9dff", "#2f7ddb"],
    "--mk-isel-blue-soft": ["rgba(91,157,255,.14)", "rgba(47,125,219,.11)"],
    "--mk-isel-blue-line": ["rgba(91,157,255,.32)", "rgba(47,125,219,.28)"],
    "--mk-isel-accent-line": ["rgba(91,157,255,.45)", "rgba(47,125,219,.4)"],
    // 悬停/选中的外发光：深色下要更亮才看得出，浅色下压低避免糊成一团
    "--mk-isel-glow": ["rgba(91,157,255,.55)", "rgba(47,125,219,.42)"],
    "--mk-isel-ok": ["#43d17c", "#16a34a"],
    "--mk-isel-ok-soft": ["rgba(67,209,124,.14)", "rgba(22,163,74,.11)"],
    "--mk-isel-ok-line": ["rgba(67,209,124,.3)", "rgba(22,163,74,.28)"],
    "--mk-isel-danger": ["#f0625c", "#d63a35"],
    "--mk-isel-danger-soft": ["rgba(240,98,92,.07)", "rgba(214,58,53,.06)"],
    "--mk-isel-sel-tint": ["rgba(91,157,255,.12)", "rgba(47,125,219,.10)"],
    "--mk-isel-btn": ["#3272d9", "#2f6fd0"],
    "--mk-isel-btn-hover": ["#3d80ea", "#3a7ee0"],
    "--mk-isel-glass": ["rgba(10,12,16,.66)", "rgba(10,14,20,.62)"],
    "--mk-isel-glass-line": ["rgba(255,255,255,.16)", "rgba(255,255,255,.2)"],
    "--mk-isel-pulse": ["rgba(91,157,255,.45)", "rgba(47,125,219,.4)"],
    "--mk-isel-pulse-0": ["rgba(91,157,255,0)", "rgba(47,125,219,0)"],
};

function prefersLightTheme() {
    const html = document.documentElement;
    const body = document.body;
    if (html?.classList?.contains("light-theme")) return true;
    if (html?.classList?.contains("dark-theme")) return false;
    if (body?.classList?.contains("light-theme")) return true;
    if (body?.classList?.contains("dark-theme")) return false;
    try {
        const palette = app?.ui?.settings?.getSettingValue?.("Comfy.ColorPalette");
        if (palette === "light") return true;
        if (palette === "dark") return false;
    } catch (_) { /* ignore */ }
    return false;
}

function applyTheme() {
    const light = prefersLightTheme();
    for (const [name, [dark, bright]] of Object.entries(PALETTE)) {
        document.documentElement.style.setProperty(name, light ? bright : dark);
    }
}

let themeObserver = null;
function installTheme() {
    applyTheme();
    if (themeObserver) return;
    themeObserver = new MutationObserver(applyTheme);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
    if (document.body) {
        themeObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    }
}

const CHK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4.5 4.5L19 7"/></svg>';
const EMPTY_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M21 16l-4.5-4.5L8 20"/></svg>';


function injectStyle() {
    installTheme();
    if (document.getElementById(STYLE_ID)) return;
    const el = document.createElement("style");
    el.id = STYLE_ID;
    el.textContent = CSS;
    document.head.appendChild(el);
}

function assetUrl(item) {
    const filename = encodeURIComponent(item.filename || "");
    const type = encodeURIComponent(item.type || "temp");
    const subfolder = encodeURIComponent(item.subfolder || "");
    return api.apiURL(
        `/view?filename=${filename}&type=${type}&subfolder=${subfolder}&rand=${Math.random()}`
    );
}

function findNodeById(id) {
    const graph = app?.graph;
    if (!graph) return null;
    return graph.getNodeById?.(id) || graph.getNodeById?.(Number(id)) || null;
}

// ── 自适应铺排布局（justified layout）─────────────────────────────────────────
// 固定切 N 等分格子的问题：格子形状与图片无关，一张 1440×1080 的横图被塞进
// 竖格，即使 object-fit: contain 不裁切，视觉上也只是"一根横条悬在竖框里"。
// 这里枚举所有「分行方式」，给每种方式算出行高 → 逐行按宽度铺满，
// 取图片总面积最大的那种，于是卡片形状 = 图片形状。

/** 枚举 n 张图的所有「连续分行」方式（n ≤ 4 时最多 8 种） */
function enumerateRows(n) {
    const out = [];
    const walk = (start, acc) => {
        if (start === n) {
            out.push(acc.slice());
            return;
        }
        for (let end = start + 1; end <= n; end += 1) {
            acc.push([start, end]);
            walk(end, acc);
            acc.pop();
        }
    };
    walk(0, []);
    return out;
}

/**
 * 评估一种分行方式。
 * 每一行按「铺满容器宽度」反推行高：h = 可用宽 / 该行宽高比之和。
 * 所有行都铺满宽度后若总高超过容器，则整体等比缩小（此时行会变窄并居中）。
 */
function evaluateRows(items, parts, width, height, gap) {
    const rows = parts.map(([start, end]) => {
        const slice = items.slice(start, end);
        const ratioSum = slice.reduce((sum, item) => sum + item.ar, 0);
        const availWidth = width - gap * (slice.length - 1);
        return { slice, ratioSum, h: availWidth / ratioSum };
    });

    const gapTotal = gap * (rows.length - 1);
    const rawHeight = rows.reduce((sum, row) => sum + row.h, 0) + gapTotal;

    // 需要靠整体缩小才装得下的方案会横向留白（行变窄后居中），
    // 记下 overflow 与缩放比：轻微超高的方案（缩 ≤ 6%）视觉上几乎无感，
    // 反而常常能把面板填得更满，所以允许它和「原尺寸装得下」的方案一起比。
    const overflow = rawHeight > height + 0.5;
    let scale = 1;
    if (overflow && rawHeight - gapTotal > 0) {
        scale = Math.max(0.01, (height - gapTotal) / (rawHeight - gapTotal));
        rows.forEach((row) => {
            row.h *= scale;
        });
    }

    const area = rows.reduce(
        (sum, row) => sum + row.slice.reduce((acc, item) => acc + item.ar * row.h * row.h, 0),
        0
    );

    // 只按面积选会挑出「3+1」这种突兀的分行（4 张时 3+1 与 2+2 面积几乎相同）。
    // 加一个行长度均衡惩罚，让 2+2 这类整齐排版优先。
    const counts = rows.map((row) => row.slice.length);
    const imbalance = Math.max(...counts) - Math.min(...counts);

    return { rows, area, score: area / (1 + 0.12 * imbalance * imbalance), overflow, scale };
}

/** 返回 { rows: [{ slice, h, x, y }] } 或 null */
function computeFitLayout(items, width, height, gap) {
    if (!items.length || width < 40 || height < 40) return null;

    let best = null;
    let bestOverflow = null;
    enumerateRows(items.length).forEach((parts) => {
        const candidate = evaluateRows(items, parts, width, height, gap);
        // 轻微溢出（缩 ≤ 6%）视为可用，和原尺寸装得下的方案一起按面积竞争
        if (!candidate.overflow || candidate.scale >= MILD_OVERFLOW_SCALE) {
            if (!best || candidate.score > best.score) best = candidate;
        } else if (!bestOverflow || candidate.score > bestOverflow.score) {
            bestOverflow = candidate;
        }
    });

    // 能原尺寸装下就用它；实在装不下才退回「整体缩小」的方案
    const chosen = best || bestOverflow;
    if (!chosen) return null;
    best = chosen;

    const totalHeight =
        best.rows.reduce((sum, row) => sum + row.h, 0) + gap * (best.rows.length - 1);

    let y = Math.max(0, (height - totalHeight) / 2);
    best.rows.forEach((row) => {
        const rowWidth =
            row.slice.reduce((sum, item) => sum + item.ar * row.h, 0) + gap * (row.slice.length - 1);
        let x = Math.max(0, (width - rowWidth) / 2);
        row.slice.forEach((item) => {
            item.w = item.ar * row.h;
            item.x = x;
            item.y = y;
            x += item.w + gap;
        });
        y += row.h + gap;
    });

    return best.rows;
}

/**
 * 方格模式的卡片尺寸。
 * 枚举列数，取「n 张等比卡片铺满 W×H 时卡片最大」的那种，
 * 再把边长夹到不小于 MIN_CARD_SIZE（真装不下才滚动）。
 * @param {number} count 图片数量
 * @param {number} width 预览区宽（px）
 * @param {number} height 预览区高（px）
 * @param {number} gap 卡片间距
 * @param {number} ar 卡片宽高比（取所有候选图的平均值）
 */
function computeGridPlan(count, width, height, gap, ar) {
    const ratio = ar > 0 ? ar : 1;
    let best = null;

    const maxCols = Math.min(count, 12);
    for (let cols = 1; cols <= maxCols; cols += 1) {
        const rows = Math.ceil(count / cols);
        const cellW = (width - gap * (cols - 1)) / cols;
        const cellH = (height - gap * (rows - 1)) / rows;
        if (cellW < 1 || cellH < 1) continue;

        // 卡片保持 ratio，缩进格子里
        const cardWidth = Math.min(cellW, cellH * ratio);
        if (!best || cardWidth > best.cardWidth + 0.5) {
            best = { cols, rows, cardWidth };
        }
    }

    if (!best) return { cardWidth: Math.min(MIN_CARD_SIZE, Math.floor(width)), ar: ratio };
    return {
        // 下限保证可读，上限不超过面板宽度（否则会横向滚动条抖动）
        cardWidth: Math.min(
            Math.max(MIN_CARD_SIZE, Math.floor(best.cardWidth)),
            Math.max(MIN_CARD_SIZE, Math.floor(width))
        ),
        ar: ratio,
    };
}

app.registerExtension({
    name: "Comfyui_MKnode.ImageSelectorV2",

    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== NODE_TYPE) return;
        injectStyle();

        const onNodeCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const result = onNodeCreated?.apply(this, arguments);

            this.isChooser = true;
            this.selected_images = new Set();
            this.imageData = [];
            this.currentMode = MODE_ALWAYS_PAUSE;
            this.isWaitingSelection = false;
            this.isCancelling = false;
            this.isExecuting = false;

            this.buildSelectorPanel();

            if (!Array.isArray(this.size) || this.size[1] < MIN_NODE_SIZE[1]) {
                this.setSize([...DEFAULT_NODE_SIZE]);
            }

            return result;
        };

        // 节点被拖动缩放大小时，同步面板高度（在 arrange 之后，computedHeight 已更新）
        const onResize = nodeType.prototype.onResize;
        nodeType.prototype.onResize = function () {
            const result = onResize?.apply(this, arguments);
            const sync = () => this.syncPanelHeight();
            if (typeof requestAnimationFrame === "function") requestAnimationFrame(sync);
            else sync();
            return result;
        };

        // 节点删除时断开尺寸观察器，避免残留引用
        const onRemoved = nodeType.prototype.onRemoved;
        nodeType.prototype.onRemoved = function () {
            this._gridResizeObserver?.disconnect?.();
            this._gridResizeObserver = null;
            return onRemoved?.apply(this, arguments);
        };

        // ── 构建 DOM 面板 ──
        nodeType.prototype.buildSelectorPanel = function () {
            const wrap = document.createElement("div");
            wrap.className = "mk-isel-wrap";
            wrap.dataset.executing = "0";

            const head = document.createElement("div");
            head.className = "mk-isel-head";

            const status = document.createElement("span");
            status.className = "mk-isel-chip is-run";
            status.title = `预览排布版本：${LAYOUT_VERSION}（用于确认前端脚本已是最新）`;
            const statusTxt = document.createElement("span");
            statusTxt.textContent = "等待选择";
            status.appendChild(document.createElement("i"));
            status.appendChild(statusTxt);

            const count = document.createElement("span");
            count.className = "mk-isel-chip mk-isel-count";

            head.appendChild(status);
            head.appendChild(count);

            const grid = document.createElement("div");
            grid.className = "mk-isel-grid";

            const actions = document.createElement("div");
            actions.className = "mk-isel-actions";

            const confirmBtn = document.createElement("button");
            confirmBtn.type = "button";
            confirmBtn.className = "mk-isel-btn is-primary";
            confirmBtn.dataset.act = "confirm";
            confirmBtn.textContent = "确认选择";
            confirmBtn.disabled = true;
            confirmBtn.addEventListener("click", (event) => {
                event.stopPropagation();
                this.executeSelection();
            });

            const cancelBtn = document.createElement("button");
            cancelBtn.type = "button";
            cancelBtn.className = "mk-isel-btn is-ghost";
            cancelBtn.dataset.act = "cancel";
            cancelBtn.textContent = "取消";
            cancelBtn.disabled = true;
            cancelBtn.addEventListener("click", (event) => {
                event.stopPropagation();
                this.cancelSelection();
            });

            actions.appendChild(confirmBtn);
            actions.appendChild(cancelBtn);

            wrap.appendChild(head);
            wrap.appendChild(grid);
            wrap.appendChild(actions);

            this._wrapEl = wrap;
            this._gridEl = grid;
            this._statusEl = status;
            this._statusTxt = statusTxt;
            this._countEl = count;
            this._confirmBtn = confirmBtn;
            this._cancelBtn = cancelBtn;

            this.renderGrid();

            if (typeof this.addDOMWidget !== "function") {
                console.warn("[MK] 当前前端不支持 addDOMWidget，图像选择器面板无法挂载");
                return;
            }

            // 只给「最小高度」，不给固定高度：ComfyUI 会把它当成弹性 widget，
            // 面板自动占满节点本体剩余空间，用户拖节点下边缘时面板跟着变高变矮。
            const widget = this.addDOMWidget("mk_isel_panel", "mk_isel", wrap, {
                serialize: false,
                hideOnZoom: false,
                getValue: () => "",
                setValue: () => {},
                getMinHeight: () => MIN_PANEL_HEIGHT,
            });

            if (widget && widget.options) {
                // 节点最小尺寸（宽, 高），避免拖到面板不可见
                widget.options.minNodeSize = [MIN_NODE_SIZE[0], MIN_NODE_SIZE[1]];
            }
            this._panelWidget = widget;

            // 预览区尺寸变化（节点缩放 / 侧栏开合）时重排卡片，卡片是绝对定位，不会引发循环
            if (typeof ResizeObserver === "function" && !this._gridResizeObserver) {
                this._gridResizeObserver = new ResizeObserver(() => this.layoutCards());
                this._gridResizeObserver.observe(grid);
            }

            this.syncPanelHeight();
            // 首帧布局可能还没算完，稍后再对齐两次
            if (typeof requestAnimationFrame === "function") {
                requestAnimationFrame(() => this.syncPanelHeight());
                setTimeout(() => this.syncPanelHeight(), 80);
            }

            this.updateUI();
        };

        // ── 面板高度跟随节点 ──
        // 面板高度只由节点尺寸决定，绝不反过来由图片撑开：
        //   1) 优先用 ComfyUI 算好的 widget.computedHeight（节点本体剩余空间）；
        //   2) 拿不到就按节点高度估算（顶部标题/槽位约 90px）。
        // 同时写 height 与 minHeight —— 在 Vue 渲染下 flex 会忽略 height，
        // 但 minHeight 一定生效，这样面板既能铺满、又不会跟着图片变大。
        nodeType.prototype.syncPanelHeight = function () {
            const wrap = this._wrapEl;
            const widget = this._panelWidget;
            if (!wrap || !widget || !Array.isArray(this.size)) return;

            let h = widget.computedHeight;
            if (!(typeof h === "number" && h > 0)) {
                const top = Number.isFinite(widget.y) ? widget.y : 90;
                h = this.size[1] - top - 6;
            }

            const px = Math.max(MIN_PANEL_HEIGHT, Math.round(h - 4));
            wrap.style.height = px + "px";
            wrap.style.minHeight = px + "px";

            // 面板一变高变矮，预览区尺寸就变了，需要重排卡片
            if (typeof requestAnimationFrame === "function") {
                requestAnimationFrame(() => this.layoutCards());
            } else {
                this.layoutCards();
            }
        };

        // ── 渲染缩略图网格 ──
        nodeType.prototype.renderGrid = function () {
            const grid = this._gridEl;
            if (!grid) return;

            grid.replaceChildren();

            const data = Array.isArray(this.imageData) ? this.imageData : [];

            // 用哪种排布（按比例铺满 / 等比方格 + 滚动）由 layoutCards 按当前面板尺寸决定，
            // 这里只清空上一次的内联样式，避免旧布局残留
            grid.classList.remove("is-fit");
            grid.classList.remove("is-empty");
            grid.style.gridTemplateColumns = "";
            grid.style.gridTemplateRows = "";

            if (!data.length) {
                grid.classList.add("is-empty");
                const empty = document.createElement("div");
                empty.className = "mk-isel-empty";
                empty.insertAdjacentHTML("beforeend", EMPTY_SVG);
                const title = document.createElement("div");
                title.className = "t";
                title.textContent = "还没有候选图像";
                const sub = document.createElement("div");
                sub.className = "s";
                sub.textContent = "执行到本节点时，候选图会铺在这里，点选后确认";
                empty.appendChild(title);
                empty.appendChild(sub);
                grid.appendChild(empty);
                return;
            }

            data.forEach((item, index) => {
                const card = document.createElement("div");
                card.className =
                    "mk-isel-card" + (this.selected_images.has(index) ? " is-selected" : "");
                card.dataset.index = String(index);
                card.title = `第 ${index + 1} 张`;

                const img = document.createElement("img");
                img.draggable = false;
                img.alt = `image ${index + 1}`;
                img.src = assetUrl(item);
                img.addEventListener("error", () => card.classList.add("is-broken"));
                // 图片加载完成后才知道真实宽高比，重新排一次版
                if (!img.complete) {
                    img.addEventListener("load", () => this.layoutCards());
                }

                const badge = document.createElement("span");
                badge.className = "mk-isel-badge";
                badge.textContent = String(index + 1).padStart(2, "0");

                const chk = document.createElement("span");
                chk.className = "mk-isel-chk";
                chk.innerHTML = CHK_SVG;

                card.appendChild(img);
                card.appendChild(badge);
                card.appendChild(chk);
                card.addEventListener("click", (event) => {
                    event.stopPropagation();
                    event.preventDefault();
                    this.toggleImageSelection(index);
                });

                grid.appendChild(card);
            });

            this.layoutCards();
            if (typeof requestAnimationFrame === "function") {
                requestAnimationFrame(() => this.layoutCards());
            }
        };

        // ── 按当前预览区尺寸排布卡片 ──
        // 每次节点缩放 / 面板尺寸变化都会重跑：卡片尺寸永远由「面板宽×高」反推，
        // 所以把节点拉大，预览图必然跟着变大。
        // 两种模式：
        //   A. is-fit：≤ MAX_FIT_COUNT 张且卡片够大 —— 绝对定位，按图片比例铺满面板；
        //   B. 方格：图太多 / 面板太小 —— CSS 网格 + 滚动，边长同样由面板反推。
        nodeType.prototype.layoutCards = function () {
            const grid = this._gridEl;
            if (!grid) return;

            const cards = Array.from(grid.querySelectorAll(".mk-isel-card"));
            if (!cards.length) return;

            const width = grid.clientWidth;
            const height = grid.clientHeight;
            if (width < 40 || height < 40) return;

            const items = cards.map((card) => {
                const img = card.querySelector("img");
                const nw = img?.naturalWidth || 0;
                const nh = img?.naturalHeight || 0;
                const ar = nw > 0 && nh > 0 ? nw / nh : 1;
                return { card, ar };
            });

            // 先试「按比例铺满」；铺出来太碎（图多或面板小）就退回方格
            let rows = null;
            if (items.length <= MAX_FIT_COUNT) {
                const candidate = computeFitLayout(items, width, height, CARD_GAP);
                if (candidate) {
                    const legible = candidate.every(
                        (row) =>
                            row.h >= MIN_CARD_SIZE &&
                            row.slice.every((item) => item.w >= MIN_CARD_SIZE)
                    );
                    if (legible) rows = candidate;
                }
            }

            if (!rows) {
                // 方格模式：清掉绝对定位残留，边长按面板反推后交给 CSS 网格铺开
                cards.forEach((card) => {
                    card.style.left = "";
                    card.style.top = "";
                    card.style.width = "";
                    card.style.height = "";
                });
                grid.classList.remove("is-fit");

                const avgAr =
                    items.reduce((sum, item) => sum + item.ar, 0) / Math.max(1, items.length);
                const plan = computeGridPlan(items.length, width, height, CARD_GAP, avgAr);
                grid.style.gridTemplateColumns = `repeat(auto-fill, minmax(${plan.cardWidth}px, 1fr))`;
                cards.forEach((card) => {
                    card.style.aspectRatio = String(plan.ar);
                });
                return;
            }

            grid.classList.add("is-fit");
            cards.forEach((card) => {
                card.style.aspectRatio = "";
            });

            rows.forEach((row) => {
                row.slice.forEach((item) => {
                    item.card.style.left = Math.round(item.x) + "px";
                    item.card.style.top = Math.round(item.y) + "px";
                    item.card.style.width = Math.max(1, Math.round(item.w)) + "px";
                    item.card.style.height = Math.max(1, Math.round(row.h)) + "px";
                });
            });
        };

        // ── 只刷新选中态，不重建 DOM（避免图片重新加载闪烁） ──
        nodeType.prototype.syncSelectionUI = function () {
            const grid = this._gridEl;
            if (grid) {
                grid.querySelectorAll(".mk-isel-card").forEach((card) => {
                    const index = Number(card.dataset.index);
                    card.classList.toggle("is-selected", this.selected_images.has(index));
                });
            }
            this.updateUI();
        };

        nodeType.prototype.ensurePropertiesValid = function () {
            if (!(this.selected_images instanceof Set)) {
                this.selected_images = new Set();
            }
        };

        nodeType.prototype.toggleImageSelection = function (index) {
            this.ensurePropertiesValid();

            if (this.selected_images.has(index)) {
                this.selected_images.delete(index);
            } else {
                this.selected_images.add(index);
            }

            this.syncSelectionUI();
        };

        // ── 状态栏与按钮 ──
        // 状态做成胶囊（等待=蓝 + 呼吸点 / 自动通过=绿 / 其它=中性），
        // 计数单独一枚，确认按钮带上已选数量。
        nodeType.prototype.updateUI = function () {
            if (!this._statusEl) return;

            this.ensurePropertiesValid();

            const selectedCount = this.selected_images.size;
            const totalCount = Array.isArray(this.imageData) ? this.imageData.length : 0;
            const confirmBtn = this._confirmBtn;
            const cancelBtn = this._cancelBtn;
            const statusTxt = this._statusTxt || this._statusEl;

            const setStatus = (text, tone) => {
                this._statusEl.className = "mk-isel-chip" + (tone ? ` is-${tone}` : "");
                statusTxt.textContent = text;
            };
            const setCount = (html, zero) => {
                this._countEl.innerHTML = html;
                this._countEl.classList.toggle("is-zero", Boolean(zero));
                // 没内容时整枚隐藏，别留一个空胶囊
                this._countEl.style.display = html ? "" : "none";
            };
            const setConfirm = (text, disabled) => {
                confirmBtn.textContent = text;
                confirmBtn.disabled = disabled;
            };

            if (this.isCancelling) {
                setStatus("正在取消…", "");
                setCount("", true);
                setConfirm("确认选择", true);
                cancelBtn.textContent = "取消";
                cancelBtn.disabled = true;
            } else if (this.isWaitingSelection) {
                setStatus("等待选择", "run");
                setCount(totalCount ? `已选 <b>${selectedCount}</b> / ${totalCount}` : "",
                         selectedCount === 0);
                setConfirm(selectedCount > 0 ? `确认选择 · ${selectedCount}` : "确认选择",
                           selectedCount === 0);
                cancelBtn.textContent = "取消运行";
                cancelBtn.disabled = false;
            } else {
                const modeText =
                    { [MODE_ALWAYS_PAUSE]: "等待选择", [MODE_PASSTHROUGH]: "自动通过" }[
                        this.currentMode
                    ] || "未知模式";
                setStatus(modeText, modeText === "自动通过" ? "auto" : "");
                setCount(totalCount ? `候选 <b>${totalCount}</b> 张` : "", false);
                setConfirm("确认选择", true);
                cancelBtn.textContent = "取消";
                cancelBtn.disabled = true;
            }
        };

        nodeType.prototype.setExecutingState = function (isExecuting) {
            this.isExecuting = Boolean(isExecuting);
            if (this._wrapEl) {
                this._wrapEl.dataset.executing = this.isExecuting ? "1" : "0";
            }
            this.updateUI();
        };

        // ── 提交 / 取消 ──
        nodeType.prototype.executeSelection = function () {
            if (!this.isWaitingSelection) return;

            this.ensurePropertiesValid();

            const selectedIndices = Array.from(this.selected_images);

            fetch(ROUTE_SELECT, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    node_id: this.id.toString(),
                    action: "select",
                    selected_indices: selectedIndices,
                }),
            })
                .then((response) => response.json())
                .then((data) => {
                    if (!data.success) {
                        console.error("[MK] 选择请求失败:", data.error);
                    }
                })
                .catch((error) => {
                    console.error("[MK] 选择请求异常:", error);
                });

            this.isWaitingSelection = false;
            this.setExecutingState(false);
        };

        nodeType.prototype.cancelSelection = function () {
            if (!this.isWaitingSelection) return;

            this.isCancelling = true;
            this.updateUI();

            fetch(ROUTE_SELECT, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    node_id: this.id.toString(),
                    action: "cancel",
                    selected_indices: [],
                }),
            })
                .then((response) => response.json())
                .then((data) => {
                    if (!data.success) {
                        console.error("[MK] 取消请求失败:", data.error);
                    }
                })
                .catch((error) => {
                    console.error("[MK] 取消请求异常:", error);
                })
                .finally(() => {
                    this.isCancelling = false;
                    this.setExecutingState(false);
                });
        };
    },

    setup() {
        console.info(`[MK] MK 图像选择器 V2 已加载，预览排布版本 ${LAYOUT_VERSION}`);
        const originalInterrupt = api.interrupt;

        // 中断执行时把还挂着的选择会话一起取消，否则后端 execute 会一直等下去
        api.interrupt = function () {
            const graph = app?.graph;
            if (graph?._nodes_by_id) {
                Object.values(graph._nodes_by_id).forEach((node) => {
                    if (node?.isChooser && node.isWaitingSelection) {
                        node.cancelSelection("interrupt");
                    }
                });
            }

            return originalInterrupt.apply(this, arguments);
        };

        api.addEventListener(EVENT_UPDATE, (event) => {
            const data = event.detail || {};
            const node = findNodeById(data.id);

            if (!node || !node.isChooser) return;

            node.setExecutingState(false);

            const urls = Array.isArray(data.urls) ? data.urls : [];
            node.imageData = urls.map((url, index) => ({
                index,
                filename: url.filename,
                subfolder: url.subfolder,
                type: url.type,
            }));

            const modeWidget = node.widgets?.find((w) => w.name === "mode");
            const currentMode = modeWidget ? modeWidget.value : MODE_ALWAYS_PAUSE;

            node.currentMode = currentMode;
            node.isWaitingSelection = currentMode === MODE_ALWAYS_PAUSE;
            node.isCancelling = false;

            node.ensurePropertiesValid();
            node.selected_images.clear();

            node.renderGrid();
            node.updateUI();

            if (currentMode === MODE_ALWAYS_PAUSE) {
                node.setExecutingState(true);
            }
        });
    },
});
