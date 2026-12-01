# web/ —— 前端扩展

由根目录 `__init__.py` 的 `WEB_DIRECTORY = "./web"` 自动注册，
ComfyUI 启动时会加载本目录下所有 `.js`。

## 当前状态

| 文件 | 对应节点 | 说明 |
| --- | --- | --- |
| `image_selector.js` | `MK_ImageSelectorV2`（MK 图像选择器 V2） | 节点面板是一块 DOM widget（缩略图网格 + 确认/取消），仅支持 Nodes 2.0 |
| `image_compare.js` | `MK_ImageCompareV2`（MK 图像对比 V2） | 拖动分割线对比 A/B 两张图，仅支持 Nodes 2.0 |
| `any_switch.js` | `MK_AnySwitchV2`（MK 任意切换 V2） | 动态增减输入端 + 槽位类型跟随 |
| `prompt_concat.js` | `MK_PromptConcatV2`（MK 提示词拼接 V2） | 动态增减提示词输入端 |
| `ignore_groups.js` | `MK_IgnoreGroupsYouthV2`（MK 禁用（忽略）青春版 V2） | 每组一个原生开关 + 设置按钮 |
| `save_image.js` | `MK_SaveImageV2`（MK 图像保存 V2） | 「保存元数据」「仅预览」两个开关换成暗金色（纯装饰，无功能改动） |
| `mk_switch_color.js` | —（纯函数模块） | Nodes 2.0 开关（ToggleGroup）配色，上面两个节点共用 |
| `mk_ignore_groups_core.js` | —（纯函数模块） | 编组扫描 / 状态判定 / 开关落点 |
| `h3_media_loader.js` | `MK_MinimaxH3MediaLoader`（MK 多媒体素材加载） | 素材槽位面板 |

`MK 加载图像 V2` **没有配套 JS**。它的图像上传按钮由 Schema 里的
`io.Combo.Input(..., upload=io.UploadType.image)` 声明，ComfyUI 前端
原生渲染上传/预览控件，无需自定义代码。

## 只支持 Nodes 2.0

本项目只兼容 ComfyUI 的 Nodes 2.0 界面（设置项 `Comfy.VueNodes.Enabled`），
**不写 LiteGraph canvas 兼容分支**：不挂 `onDrawBackground` / `onMouse*`、
不把滚轮/中键转发给 `app.canvas.processMouse*`、不用 `isVueNode()` 判断渲染模式。

## 新增 JS 时

1. 文件名建议与节点模块同名，便于对应，例如 `nodes/image_crop.py` ↔ `web/image_crop.js`
2. 直接放平铺在本目录即可，ComfyUI 会自动发现
3. 如需按节点分目录，在本目录下建子目录，入口文件名保持 `.js`

## 为什么这里放 README 而不放空文件

目录里没有 `.js` 时 ComfyUI 不会报错，但空目录在版本控制中容易被忽略。
本文件仅作占位与说明，不会被当作前端代码加载。
