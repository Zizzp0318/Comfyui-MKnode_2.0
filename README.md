# Comfyui-MKnode_2.0

MK 系列 ComfyUI 自定义节点（Nodes 2.0 / 纯 V3 API）。

> 全部节点使用 `io.ComfyNode` + `define_schema` 定义，由 `comfy_entrypoint`
> 统一注册，不维护 `NODE_CLASS_MAPPINGS`。

## 节点

| 显示名 | node_id | 说明 |
| --- | --- | --- |
| MK 加载图像 V2 | `MK_LoadImageV2` | 加载图像，可按目标总像素等比缩放（算法与官方「缩放图像（像素）」一致） |
| MK 图像选择器 V2 | `MK_ImageSelectorV2` | 执行时暂停，在节点面板上手动挑选图像后再继续 |
| MK 图像对比 V2 | `MK_ImageCompareV2` | 两张图叠放，拖动分割线对比；图像A原样透传输出 |
| MK 任意切换 V2 | `MK_AnySwitchV2` | 多个任意类型输入，输出第一个非空值；输入槽自动增减 |
| MK 批量图像 V2 | `MK_BatchImagesV2` | 最多 9 路图像拼成一条 batch，空输入自动跳过 |
| MK 多媒体素材加载 V2 | `MK_MinimaxH3MediaLoaderV2` | 图片/音频/视频素材槽位，上传后随工作流走 `input/MKnode/h3/` |
| MK 多媒体素材解包 V2 | `MK_MinimaxH3MediaUnpackV2` | 把素材总线拆成独立的 IMAGE / AUDIO / FLOAT 输出 |

## 安装

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/Zizzp0318/Comfyui-MKnode_2.0.git
```

重启 ComfyUI。节点出现在「添加节点 → MK节点」分类下。

无第三方依赖（只用到 ComfyUI 自带的 torch / aiohttp / av / Pillow）。

## 兼容性

**只支持 ComfyUI 的 Nodes 2.0 界面**（设置项 `Comfy.VueNodes.Enabled`，
即 "Modern Node Design"，基于 DOM/Vue 的节点渲染）。

前端不使用 LiteGraph canvas 绘制，也没有为新旧渲染层写双兼容分支——
在旧版 canvas 界面下，图像选择器和图像对比的面板不会显示。

## 交互说明

### MK 图像选择器 V2

1. 上游图像接到「图像」输入，模式选「等待选择」
2. 执行到本节点时暂停，候选图平铺在节点面板上
3. 点击选中（可多选），点「确认选择」继续；点「取消运行」中断
4. 输出「选中图像」（列表）与「选中索引」（逗号分隔字符串）

模式选「自动通过」时不暂停，直接放行全部图像。

### MK 图像对比 V2

两个输入都可选。执行后图像A与图像B叠在节点面板上，鼠标在预览区横向移动即可
拖动分割线；A、B 各自是多张时，面板顶部出现批量切换按钮。

面板顶部中间有放大镜工具：点放大镜图标开启，光标在预览区移动时会出现一个
圆形放大视图，跟随光标显示该处局部（含 A/B 分割位置）；旁边的滑块调倍率
（1.5×～8×）。

圆里看到的是「当前对比结果」的局部：竖线左边是图像A、右边是图像B。
放大镜开启期间，移动鼠标只驱动放大镜，**分割线要按住拖动才移动**，
这样定点看细节时对比位置不会被带跑。

### MK 任意切换 V2

什么类型都能接、都能出。输入端默认 5 个空槽，连满当前最后一个就自动再补一个；
末尾多余的未连接空槽会自动折叠回去。执行时按 `any_01` → `any_NN` 的顺序
找**第一个非空值**输出，全空则输出空。

槽位类型会跟着接进来的线走（接 IMAGE 显示图像色，接 MODEL 显示模型色），
断开后会退回 `*`。

### MK 批量图像 V2

官方「图像批处理」的复制版，**唯一改动是能容忍空输入**。

9 个可选、常驻的 IMAGE 插槽（与「MK 多媒体素材加载 V2」的 9 个图片槽位一一对应），
不连线或素材槽位未装载都直接跳过；全部为空时给出明确错误提示，而不是让下游炸在
`NoneType` 的 `.shape` 上。

批处理算法与官方逐行一致：通道数补齐到最大值（不足的补一列常量 `1.0`，即 alpha
当不透明）、尺寸对齐到**第一张**图像的宽高（双线性 + center 裁剪），输出单条
`[B, H, W, C]`。不同尺寸的图会被缩到第一张的尺寸，这是官方行为。

## 目录结构

```
__init__.py          comfy_entrypoint 入口
nodes/               节点实现，一节点一模块
web/                 前端扩展（DOM widget 面板）
mk_h3_media_store.py 素材上传/预览路由（/mk_h3_v2/*），import 即注册
```

## License

MIT
