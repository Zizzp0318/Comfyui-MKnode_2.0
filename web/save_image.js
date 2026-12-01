// Comfyui_MKnode —— MK 图像保存 V2 前端
//
// 只做一件事：把「保存元数据」「仅预览」两个开关的选中态换成暗金色（#a89961），
// 与「MK 禁用（忽略）青春版 V2」的开关配色保持一致。
//
// 这两个开关在 Schema 里是 io.Boolean.Input(..., label_on="开", label_off="关")，
// Nodes 2.0 下渲染成 ToggleGroup 的两段按钮，选中态由样式表写死
// （data-[state=on]:bg-secondary-background），不走 canvas 的 drawWidget，
// 所以只能给节点注入一段只作用于自己的 CSS —— 实现见 web/mk_switch_color.js。
//
// 只支持 Nodes 2.0：旧 canvas 界面下这段 CSS 不会命中，开关保持原生样式，功能不受影响。

import { app } from "../../scripts/app.js";
import { clearToggleColor, paintToggleColor } from "./mk_switch_color.js";

const NODE_TYPE = "MK_SaveImageV2";

// 配色统一在 web/mk_switch_color.js 里维护，这里只负责挑时机调用
function paint(node) {
    try {
        paintToggleColor(node);
    } catch (err) {
        // 配色是纯装饰，出错也不能影响节点本身
        console.error("[MK] 图像保存开关配色失败", err);
    }
}

// 选择器依赖 node.id，而 node.id 要等节点真正挂进 graph 才分配（拖入瞬间可能是 -1）。
// 这里逐帧等到 id 可用再上色，最多等约 2 秒，超时就放弃（不影响功能）。
function paintWhenReady(node, frames = 120) {
    if (node.id != null && node.id >= 0) {
        paint(node);
        return;
    }
    if (frames <= 0) return;
    requestAnimationFrame(() => paintWhenReady(node, frames - 1));
}

app.registerExtension({
    name: "Comfyui_MKnode.SaveImageV2",

    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== NODE_TYPE) return;

        const origCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            origCreated?.apply(this, arguments);
            paintWhenReady(this);
        };

        // 载入工作流 / 粘贴 / 撤销恢复都走 onConfigure，此时 node.id 已经确定
        const origConfigure = nodeType.prototype.onConfigure;
        nodeType.prototype.onConfigure = function () {
            origConfigure?.apply(this, arguments);
            paint(this);
        };

        // 节点删掉后把注入的 <style> 一并清掉，避免样式表越积越多
        const origRemoved = nodeType.prototype.onRemoved;
        nodeType.prototype.onRemoved = function () {
            origRemoved?.apply(this, arguments);
            clearToggleColor(this);
        };
    },
});
