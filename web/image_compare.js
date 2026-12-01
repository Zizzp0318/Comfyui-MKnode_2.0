// MK 图像对比 V2 —— 前端（仅 Nodes 2.0 / DOM 渲染）
//
// 对应后端 nodes/image_compare.py。执行时后端把两张图存成临时文件，
// 通过 ui.a_images / ui.b_images 回传；这里把它们叠加显示：
//   - 底层：图像B（after）
//   - 上层：图像A（before），用 clip-path 从左往右裁到鼠标位置
//   - 分割线 + 圆形把手跟随鼠标横坐标
// 交互与官方 ImageCompare 节点一致（鼠标在预览区内移动即移动分割线）。
//
// 本文件不含任何 LiteGraph canvas 兼容代码——旧界面那套「把滚轮/中键喂给
// canvas.processMouse*」的转发分支、以及 isVueNode() 判断都已删除。
//
// 之所以不用官方那个 imagecompare widget：核心扩展 Comfy.ImageCompare 只对
// comfyClass === "ImageCompare" 的节点接线，自建节点拿不到它的 onExecuted 逻辑。

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const NODE_TYPE = "MK_ImageCompareV2";
const STYLE_ID = "mk-ic-style";

const MIN_PANEL_HEIGHT = 200;
const MIN_NODE_SIZE = [360, 340];
const DEFAULT_NODE_SIZE = [420, 380];

// 放大镜：圆直径（CSS px）与倍率范围
const LENS_SIZE = 130;
const LENS_ZOOM_MIN = 1.5;
const LENS_ZOOM_MAX = 8;
const LENS_ZOOM_DEFAULT = 3;
const LENS_ZOOM_STEP = 0.5;

const CSS = `
.mk-ic-wrap {
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    min-height: 200px;
    display: flex;
    flex-direction: column;
    padding: 6px;
    background: var(--mk-ic-panel);
    border: 1px solid var(--mk-ic-border);
    border-radius: 6px;
    font: 12px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", Arial, sans-serif;
    color: var(--mk-ic-text);
    overflow: hidden;
}
.mk-ic-batch {
    flex: none;
    /* 三列网格：左导航 / 中间工具条 / 右导航。
       用 1fr auto 1fr 而不是 space-between，中间那组才会真正居中，
       不会因为左右导航文字长短不同而左右漂 */
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 8px;
    padding: 0 2px 4px;
    font-size: 11px;
    color: var(--mk-ic-dim);
}
.mk-ic-batchnav { display: flex; align-items: center; gap: 4px; }
.mk-ic-batchnav.is-left { justify-self: start; }
.mk-ic-batchnav.is-right { justify-self: end; }

/* ===== 放大镜工具条（放大镜按钮 + 倍率滑块） ===== */
.mk-ic-tools {
    display: flex;
    align-items: center;
    gap: 6px;
    justify-self: center;
}
.mk-ic-zoom-btn {
    width: 18px;
    height: 18px;
    padding: 0;
    display: grid;
    place-items: center;
    border: 1px solid var(--mk-ic-btn-line);
    border-radius: 3px;
    background: var(--mk-ic-btn);
    color: var(--mk-ic-text-2);
    cursor: pointer;
}
.mk-ic-zoom-btn svg { width: 11px; height: 11px; display: block; }
.mk-ic-zoom-btn:hover { background: var(--mk-ic-btn-hover); }
.mk-ic-zoom-btn.is-on {
    border-color: var(--mk-ic-accent);
    background: var(--mk-ic-accent-soft);
    color: var(--mk-ic-accent);
}
.mk-ic-zoom-range {
    width: 64px;
    height: 14px;
    margin: 0;
    accent-color: var(--mk-ic-accent);
    cursor: pointer;
}
.mk-ic-batchnav.is-hidden { visibility: hidden; }
.mk-ic-batchnav button {
    width: 18px;
    height: 18px;
    padding: 0;
    line-height: 1;
    border: 1px solid var(--mk-ic-btn-line);
    border-radius: 3px;
    background: var(--mk-ic-btn);
    color: var(--mk-ic-text-2);
    font: 11px Arial, sans-serif;
    cursor: pointer;
}
.mk-ic-batchnav button:hover:not(:disabled) { background: var(--mk-ic-btn-hover); }
.mk-ic-batchnav button:disabled { opacity: .35; cursor: default; }
.mk-ic-index {
    min-width: 30px;
    text-align: center;
    color: var(--mk-ic-accent);
    font-variant-numeric: tabular-nums;
}
.mk-ic-view {
    position: relative;
    flex: 1 1 0%;
    min-height: 0;
    overflow: hidden;
    border-radius: 5px;
    background: var(--mk-ic-deep);
    cursor: ew-resize;
}
.mk-ic-view img {
    /* 绝对定位：图片尺寸不参与布局，节点高度只由用户拖拽决定 */
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
    pointer-events: none;
    user-select: none;
}
.mk-ic-handle {
    position: absolute;
    top: 0;
    height: 100%;
    width: 24px;
    margin-left: -12px;
    pointer-events: none;
    z-index: 10;
}
.mk-ic-line {
    position: absolute;
    left: 50%;
    width: 1px;
    margin-left: -0.5px;
    background: var(--mk-ic-split);
}
.mk-ic-line-top { top: 0; height: calc(50% - 14px); }
.mk-ic-line-bottom { bottom: 0; height: calc(50% - 14px); }
.mk-ic-knob {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 22px;
    height: 22px;
    transform: translate(-50%, -50%);
    border-radius: 50%;
    border: 2px solid var(--mk-ic-knob-line);
    background: var(--mk-ic-knob-bg);
    box-shadow: var(--mk-ic-shadow);
    backdrop-filter: blur(2px);
}
/* ===== 放大镜 =====
   结构：圆形容器（裁切）> 场景层（与预览区同尺寸，被 scale 放大）> 两张 img。
   场景层用 transform-origin 钉住光标所在点，缩放后该点仍留在圆心，
   于是圆里看到的就是光标附近被放大的同一块画面（含 A/B 分割）。 */
.mk-ic-lens {
    position: absolute;
    display: none;
    border-radius: 50%;
    overflow: hidden;
    pointer-events: none;
    z-index: 20;
    /* 不用 border 画圆环：border 会挤掉内容区，让场景层偏移 1px，
       圆心就对不上光标了。改用 ::after 盖一层 inset 阴影，不参与布局 */
    box-shadow: var(--mk-ic-lens-shadow);
    background: var(--mk-ic-deep);
}
.mk-ic-lens::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1px var(--mk-ic-lens-ring);
    pointer-events: none;
}
.mk-ic-lens-scene {
    position: absolute;
    transform-origin: 0 0;
}
.mk-ic-lens-scene img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
    pointer-events: none;
    user-select: none;
}
.mk-ic-empty {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    text-align: center;
    color: var(--mk-ic-dim-2);
    line-height: 1.7;
}
.mk-ic-empty[hidden] { display: none; }
`;

// ── 配色：与「图像选择器 / 多媒体素材加载」同一套设计语言 ──────────────────────
// 变量写到 :root，切主题时由 MutationObserver 重算；只在本包用 --mk-ic-* 前缀，
// 不会和别的插件互相覆盖。
//
// 注意分割线的两个变量：`--mk-ic-split` 是分割线本身，`--mk-ic-border` 是面板边框，
// 别混（CSS 里已有 .mk-ic-line 这个类名，变量再叫 line 会看不出来）。
const PALETTE = {
    // 变量名: [深色主题值, 浅色主题值]
    "--mk-ic-panel": ["#1b1b1d", "#fafbfd"],
    "--mk-ic-deep": ["#121214", "#eceff4"],
    "--mk-ic-border": ["#333333", "rgba(18,25,38,.12)"],
    "--mk-ic-text": ["#dddddd", "#1a1e26"],
    "--mk-ic-text-2": ["#cfd3d8", "#3f4654"],
    "--mk-ic-dim": ["#9aa0a6", "#5f6774"],
    "--mk-ic-dim-2": ["#7d848c", "#6f7887"],
    "--mk-ic-btn": ["#2a2d31", "#eef1f6"],
    "--mk-ic-btn-hover": ["#3a3f46", "#e2e7ef"],
    "--mk-ic-btn-line": ["#4a4d52", "rgba(18,25,38,.18)"],
    // 批量序号：深色下用亮琥珀，浅色下压深一档才够对比
    "--mk-ic-accent": ["#e7b94f", "#a9761a"],
    "--mk-ic-accent-soft": ["rgba(231,185,79,.16)", "rgba(169,118,26,.14)"],
    "--mk-ic-split": ["rgba(255,255,255,.45)", "rgba(18,25,38,.45)"],
    // 放大镜的圆环与投影：圆环要比分割线更实，否则在亮图上糊掉
    "--mk-ic-lens-ring": ["rgba(255,255,255,.6)", "rgba(18,25,38,.4)"],
    "--mk-ic-lens-shadow": ["0 6px 20px rgba(0,0,0,.6)", "0 6px 18px rgba(30,41,66,.25)"],
    // 把手：深色下白圈白底，浅色下改深圈白底（白圈压在浅色图上会看不见）
    "--mk-ic-knob-line": ["#ffffff", "rgba(18,25,38,.55)"],
    "--mk-ic-knob-bg": ["rgba(255,255,255,.22)", "rgba(255,255,255,.85)"],
    "--mk-ic-shadow": ["0 1px 6px rgba(0,0,0,.55)", "0 1px 6px rgba(30,41,66,.25)"],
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

function injectStyle() {
    installTheme();
    if (document.getElementById(STYLE_ID)) return;
    const el = document.createElement("style");
    el.id = STYLE_ID;
    el.textContent = CSS;
    document.head.appendChild(el);
}

/** 把后端回传的图片引用转成可显示的 URL（与官方扩展同一套参数） */
function imageUrl(item) {
    const params = new URLSearchParams(item);
    return api.apiURL(`/view?${params}&rand=${Math.random()}`);
}

const LENS_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.6"/><path d="M15.4 15.4 21 21"/></svg>';

app.registerExtension({
    name: "Comfyui_MKnode.ImageCompareV2",

    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== NODE_TYPE) return;
        injectStyle();

        const onNodeCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const result = onNodeCreated?.apply(this, arguments);

            this.mkBeforeImages = [];
            this.mkAfterImages = [];
            this.mkBeforeIndex = 0;
            this.mkAfterIndex = 0;
            this.mkPosition = 50;
            // 放大镜：开关 + 倍率 + 最后一次光标位置（view 内的 CSS px，用于拖动滑块后重算）
            this.mkLensOn = false;
            this.mkLensZoom = LENS_ZOOM_DEFAULT;
            this.mkLensCursor = null;

            this.buildComparePanel();

            if (!Array.isArray(this.size) || this.size[1] < MIN_NODE_SIZE[1]) {
                this.setSize([...DEFAULT_NODE_SIZE]);
            }

            return result;
        };

        const onResize = nodeType.prototype.onResize;
        nodeType.prototype.onResize = function () {
            const result = onResize?.apply(this, arguments);
            const sync = () => this.syncPanelHeight();
            if (typeof requestAnimationFrame === "function") requestAnimationFrame(sync);
            else sync();
            return result;
        };

        // 后端执行完把 a_images / b_images 塞进来
        const onExecuted = nodeType.prototype.onExecuted;
        nodeType.prototype.onExecuted = function (message) {
            onExecuted?.apply(this, arguments);

            const data = message || {};
            this.mkBeforeImages = (Array.isArray(data.a_images) ? data.a_images : []).map(
                imageUrl
            );
            this.mkAfterImages = (Array.isArray(data.b_images) ? data.b_images : []).map(
                imageUrl
            );

            // 与官方一致：有新一轮数据就回到第一张
            this.mkBeforeIndex = 0;
            this.mkAfterIndex = 0;

            this.renderCompare();
        };

        // ── 构建 DOM 面板 ──
        nodeType.prototype.buildComparePanel = function () {
            const wrap = document.createElement("div");
            wrap.className = "mk-ic-wrap";

            const batch = document.createElement("div");
            batch.className = "mk-ic-batch";

            const navA = this.createBatchNav("图像A", "before");
            const navB = this.createBatchNav("图像B", "after");
            navA.root.classList.add("is-left");
            navB.root.classList.add("is-right");
            batch.append(navA.root, this.createLensTools(), navB.root);

            const view = document.createElement("div");
            view.className = "mk-ic-view";

            const afterImg = document.createElement("img");
            afterImg.draggable = false;
            afterImg.alt = "图像B";

            const beforeImg = document.createElement("img");
            beforeImg.draggable = false;
            beforeImg.alt = "图像A";

            const handle = document.createElement("div");
            handle.className = "mk-ic-handle";
            const lineTop = document.createElement("div");
            lineTop.className = "mk-ic-line mk-ic-line-top";
            const lineBottom = document.createElement("div");
            lineBottom.className = "mk-ic-line mk-ic-line-bottom";
            const knob = document.createElement("div");
            knob.className = "mk-ic-knob";
            handle.append(lineTop, knob, lineBottom);

            const empty = document.createElement("div");
            empty.className = "mk-ic-empty";
            empty.textContent = "执行到本节点时，这里会显示图像A与图像B的对比。";

            // 放大镜：圆形裁切层里放一份「预览区的复制品」，靠 scale 放大
            const lens = document.createElement("div");
            lens.className = "mk-ic-lens";
            const lensScene = document.createElement("div");
            lensScene.className = "mk-ic-lens-scene";
            const lensAfter = document.createElement("img");
            lensAfter.draggable = false;
            lensAfter.alt = "";
            const lensBefore = document.createElement("img");
            lensBefore.draggable = false;
            lensBefore.alt = "";
            lensScene.append(lensAfter, lensBefore);
            lens.appendChild(lensScene);

            view.append(afterImg, beforeImg, handle, empty, lens);

            wrap.append(batch, view);

            this._wrapEl = wrap;
            this._viewEl = view;
            this._beforeImgEl = beforeImg;
            this._afterImgEl = afterImg;
            this._handleEl = handle;
            this._emptyEl = empty;
            this._batchEl = batch;
            this._navA = navA;
            this._navB = navB;
            this._lensEl = lens;
            this._lensSceneEl = lensScene;
            this._lensBeforeEl = lensBefore;
            this._lensAfterEl = lensAfter;

            // 鼠标在预览区内移动即驱动分割线与放大镜。
            //
            // 分割线默认「悬停跟随」（与官方 ImageCompare 一致），但**放大镜开着时不跟随**：
            // 看细节本来就要来回移动鼠标，如果线跟着跑，对比位置就被带偏了。
            // 放大镜开启期间，分割线只在按住拖动时移动（dragging=true）。
            const moveTo = (clientX, clientY, dragging) => {
                const rect = view.getBoundingClientRect();
                if (!rect.width) return;
                // 画布可以缩放，getBoundingClientRect 是屏幕 px，样式用的是 CSS px，
                // 换算系数 = 实际宽 / clientWidth
                const k = view.clientWidth ? rect.width / view.clientWidth : 1;
                const vx = (clientX - rect.left) / k;
                const vy = (clientY - rect.top) / k;

                if (!this.mkLensOn || dragging) {
                    // 分割线按比例算，与缩放无关
                    const pct = (vx / Math.max(1, view.clientWidth)) * 100;
                    this.mkPosition = Math.max(0.5, Math.min(99.5, pct));
                    this.applyPosition();
                }

                this.updateLens(vx, vy);
            };
            view.addEventListener("mousemove", (event) => moveTo(event.clientX, event.clientY, false));
            view.addEventListener("pointerdown", (event) => {
                moveTo(event.clientX, event.clientY, true);
                view.setPointerCapture?.(event.pointerId);
            });
            view.addEventListener("pointermove", (event) => {
                if (event.buttons) moveTo(event.clientX, event.clientY, true);
            });
            // 光标离开整个面板才收起放大镜。
            // 不能绑在 view 上：调倍率的滑块在顶部工具条里，鼠标往上一移就离开 view 了，
            // 那样滑块的实时预览就完全看不到。挂到 wrap 上，鼠标停在工具条时放大镜
            // 冻结在最后位置，拖滑块能直接看到倍率变化。
            wrap.addEventListener("mouseleave", () => {
                this.mkLensCursor = null;
                if (lens) lens.style.display = "none";
            });
            // 避免拖着分割线移动时拖动整个节点
            view.addEventListener("pointerdown", (event) => event.stopPropagation());
            view.addEventListener("mousedown", (event) => event.stopPropagation());

            this.renderCompare();

            if (typeof this.addDOMWidget !== "function") {
                console.warn("[MK] 当前前端不支持 addDOMWidget，图像对比面板无法挂载");
                return;
            }

            // 只给「最小高度」，不给固定高度：ComfyUI 会把它当成弹性 widget，
            // 面板自动占满节点本体剩余空间。
            const widget = this.addDOMWidget("mk_ic_panel", "mk_ic", wrap, {
                serialize: false,
                hideOnZoom: false,
                getValue: () => "",
                setValue: () => {},
                getMinHeight: () => MIN_PANEL_HEIGHT,
            });
            if (widget && widget.options) {
                widget.options.minNodeSize = [MIN_NODE_SIZE[0], MIN_NODE_SIZE[1]];
            }
            this._panelWidget = widget;

            this.syncPanelHeight();
            if (typeof requestAnimationFrame === "function") {
                requestAnimationFrame(() => this.syncPanelHeight());
                setTimeout(() => this.syncPanelHeight(), 80);
            }
        };

        /** 放大镜工具条：放大镜按钮 + 倍率滑块（夹在图像A / 图像B 两组导航中间） */
        nodeType.prototype.createLensTools = function () {
            const root = document.createElement("div");
            root.className = "mk-ic-tools";

            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "mk-ic-zoom-btn";
            btn.title = "放大镜：开启后光标处出现圆形放大视图";
            btn.innerHTML = LENS_SVG;
            btn.addEventListener("click", (event) => {
                event.stopPropagation();
                this.setLensEnabled(!this.mkLensOn);
            });

            const range = document.createElement("input");
            range.type = "range";
            range.className = "mk-ic-zoom-range";
            range.min = String(LENS_ZOOM_MIN);
            range.max = String(LENS_ZOOM_MAX);
            range.step = String(LENS_ZOOM_STEP);
            range.value = String(this.mkLensZoom ?? LENS_ZOOM_DEFAULT);
            range.title = `放大倍率 ${Number(range.value).toFixed(1)}×`;
            range.addEventListener("input", (event) => {
                const next = Number(event.target.value);
                this.mkLensZoom = Number.isFinite(next) ? next : LENS_ZOOM_DEFAULT;
                range.title = `放大倍率 ${this.mkLensZoom.toFixed(1)}×`;
                this.refreshLens();
            });

            // 拖滑块 / 点按钮时别让画布把整个节点一起拖走
            ["pointerdown", "mousedown"].forEach((name) => {
                root.addEventListener(name, (event) => event.stopPropagation());
            });

            root.append(btn, range);
            this._lensBtn = btn;
            this._lensRange = range;
            return root;
        };

        nodeType.prototype.setLensEnabled = function (on) {
            this.mkLensOn = Boolean(on);
            if (this._lensBtn) {
                this._lensBtn.classList.toggle("is-on", this.mkLensOn);
                this._lensBtn.title = this.mkLensOn
                    ? "放大镜已开启：移动鼠标只放大局部，分割线要按住拖动才移动"
                    : "放大镜：开启后光标处出现圆形放大视图";
            }
            // 开启时悬停不再拖分割线，光标也从「左右拖」改成十字，避免误导
            if (this._viewEl) {
                this._viewEl.style.cursor = this.mkLensOn ? "crosshair" : "";
            }
            if (!this.mkLensOn && this._lensEl) {
                this._lensEl.style.display = "none";
                return;
            }
            // 开启时如果光标本来就在预览区里，立刻在当前位置显示
            this.refreshLens();
        };

        /** 用上一次的光标位置重算放大镜（改倍率、重排布局时用） */
        nodeType.prototype.refreshLens = function () {
            const c = this.mkLensCursor;
            if (!c) return;
            this.updateLens(c.x, c.y);
        };

        /**
         * 在预览区坐标 (px, py)（CSS px）处显示放大镜。
         *
         * 场景层与预览区同尺寸、同布局，所以里面那两张 img 的 object-fit: contain
         * 结果和预览区完全一致；把它的 transform-origin 钉在圆心对应的点上再 scale，
         * 该点原地不动 → 圆里看到的就是光标附近被放大的同一块画面。
         */
        nodeType.prototype.updateLens = function (px, py) {
            const lens = this._lensEl;
            const scene = this._lensSceneEl;
            const view = this._viewEl;
            if (!lens || !scene || !view) return;

            const hasAny = Boolean(
                this.mkBeforeImages[this.mkBeforeIndex] || this.mkAfterImages[this.mkAfterIndex]
            );
            if (!hasAny) {
                lens.style.display = "none";
                this.mkLensCursor = null;
                return;
            }

            // 开关关着也记位置：这样点开按钮时能立刻停在光标最后所在处
            this.mkLensCursor = { x: px, y: py };
            if (!this.mkLensOn) {
                lens.style.display = "none";
                return;
            }

            const vw = view.clientWidth;
            const vh = view.clientHeight;
            if (vw < 2 || vh < 2) return;

            const r = LENS_SIZE / 2;
            // 圆心夹在预览区内，圆不会被 .mk-ic-view 的 overflow 裁掉一半
            const cx = Math.min(Math.max(px, r), Math.max(r, vw - r));
            const cy = Math.min(Math.max(py, r), Math.max(r, vh - r));

            lens.style.display = "block";
            lens.style.width = LENS_SIZE + "px";
            lens.style.height = LENS_SIZE + "px";
            lens.style.left = (cx - r) + "px";
            lens.style.top = (cy - r) + "px";

            // 场景层左上角对齐「圆的左上角」，于是场景内坐标 == 预览区坐标
            scene.style.width = vw + "px";
            scene.style.height = vh + "px";
            scene.style.left = -(cx - r) + "px";
            scene.style.top = -(cy - r) + "px";
            scene.style.transformOrigin = cx + "px " + cy + "px";
            scene.style.transform = `scale(${this.mkLensZoom})`;
        };

        /** 批量导航（A/B 各自 >1 张时才显示） */
        nodeType.prototype.createBatchNav = function (label, kind) {
            const root = document.createElement("div");
            root.className = "mk-ic-batchnav is-hidden";

            const text = document.createElement("span");
            text.textContent = label;

            const prev = document.createElement("button");
            prev.type = "button";
            prev.textContent = "‹";
            prev.title = "上一张";

            const index = document.createElement("span");
            index.className = "mk-ic-index";

            const next = document.createElement("button");
            next.type = "button";
            next.textContent = "›";
            next.title = "下一张";

            prev.addEventListener("click", (event) => {
                event.stopPropagation();
                this.stepBatch(kind, -1);
            });
            next.addEventListener("click", (event) => {
                event.stopPropagation();
                this.stepBatch(kind, 1);
            });

            root.append(text, prev, index, next);
            return { root, index, prev, next };
        };

        nodeType.prototype.stepBatch = function (kind, delta) {
            const list = kind === "before" ? this.mkBeforeImages : this.mkAfterImages;
            const key = kind === "before" ? "mkBeforeIndex" : "mkAfterIndex";
            if (!Array.isArray(list) || list.length < 2) return;
            this[key] = (this[key] + delta + list.length) % list.length;
            this.renderCompare();
        };

        /** 面板高度跟随节点（图片是绝对定位，不会反过来撑大节点） */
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
        };

        nodeType.prototype.applyPosition = function () {
            const handle = this._handleEl;
            const before = this._beforeImgEl;
            if (!handle || !before) return;

            const pos = this.mkPosition;
            // 只有两张图都在时才做分割对比；单图时整张显示、不裁切
            const hasBoth = Boolean(
                this.mkBeforeImages[this.mkBeforeIndex] && this.mkAfterImages[this.mkAfterIndex]
            );

            handle.style.display = hasBoth ? "block" : "none";
            handle.style.left = pos + "%";
            before.style.clipPath = hasBoth ? `inset(0 ${100 - pos}% 0 0)` : "none";

            // 放大镜里那份图像A要跟着用同样的裁切，圆内外的分割位置才对得上
            if (this._lensBeforeEl) {
                this._lensBeforeEl.style.clipPath = before.style.clipPath;
            }
        };

        nodeType.prototype.updateBatchUI = function () {
            const apply = (nav, list, index) => {
                const show = Array.isArray(list) && list.length > 1;
                nav.root.classList.toggle("is-hidden", !show);
                if (!show) return;
                nav.index.textContent = `${index + 1} / ${list.length}`;
                nav.prev.disabled = index <= 0;
                nav.next.disabled = index >= list.length - 1;
            };
            apply(this._navA, this.mkBeforeImages, this.mkBeforeIndex);
            apply(this._navB, this.mkAfterImages, this.mkAfterIndex);
        };

        nodeType.prototype.renderCompare = function () {
            if (!this._viewEl) return;

            const before = this.mkBeforeImages[this.mkBeforeIndex] || "";
            const after = this.mkAfterImages[this.mkAfterIndex] || "";

            this._beforeImgEl.src = before;
            this._beforeImgEl.style.display = before ? "block" : "none";
            this._afterImgEl.src = after;
            this._afterImgEl.style.display = after ? "block" : "none";

            // 放大镜里的两份图跟主体保持同一来源（同一 URL，浏览器直接用缓存）
            if (this._lensBeforeEl) {
                this._lensBeforeEl.src = before;
                this._lensBeforeEl.style.display = before ? "block" : "none";
            }
            if (this._lensAfterEl) {
                this._lensAfterEl.src = after;
                this._lensAfterEl.style.display = after ? "block" : "none";
            }

            const hasAny = Boolean(before || after);
            this._emptyEl.hidden = hasAny;
            if (!hasAny && this._lensEl) this._lensEl.style.display = "none";

            this.updateBatchUI();
            this.applyPosition();
        };
    },
});
