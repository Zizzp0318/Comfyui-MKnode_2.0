"""MK 图像合并（遮罩） V2（纯 V3 节点）

迁移自 Comfyui-MKnode 的 ``nodes/image_merge_mask.py``
（其本身迁移自 Goohaitools-comfyui 的「孤海-图像合并（遮罩）」）。

把「覆盖图」按遮罩合成到「背景图」上。遮罩支持扩展（负值＝收缩）、
高斯模糊羽化，透明度会乘进遮罩里；覆盖图可以选择拉伸到背景图大小，
或者按原尺寸居中放置。

相对源包的改动
--------------
- 注册方式 V1 → V3（``io.ComfyNode`` + ``define_schema``）
- node_id ``MK_ImageMergeMask`` → ``MK_ImageMergeMaskV2``
- 显示名 ``MK-图像合并（遮罩）`` → ``MK 图像合并（遮罩） V2``
- 内部输入 id 改成英文（``background`` / ``overlay`` / ``opacity`` /
  ``mask_expand`` / ``mask_blur`` / ``match_size`` / ``mask``），中文只作为显示名。
  本节点是新 id，没有历史工作流包袱，英文对 API 调用更友好。

合成算法逐行照搬源包，未做任何改动：

- 内部全程 RGBA 合成，**输出是 4 通道**图像。接到只认 3 通道的节点
  （例如 VAE 编码）前，先用「分离图像通道」之类的节点丢掉 alpha。
- 遮罩扩展用反复的 ``MaxFilter(3)`` / ``MinFilter(3)`` 实现，扩展量大时较慢，
  这是上游行为，刻意保留以免产出不一致。
- ``match_size`` 关闭时，覆盖图先贴到一张全透明画布上再居中，所以四周会变成
  透明；不接遮罩时整块画布都会被替换，建议始终接遮罩。
"""

import numpy as np
import torch
from PIL import Image, ImageFilter

from comfy_api.latest import io


def _tensor_to_pil(tensor: torch.Tensor) -> Image.Image:
    """把 IMAGE 张量（取批次第 1 张）转成 PIL 图像。"""
    if len(tensor.shape) == 4:
        tensor = tensor[0]
    tensor = tensor.clone().detach() * 255.0
    tensor = tensor.clamp(0, 255).to(torch.uint8).cpu().numpy()
    return Image.fromarray(tensor)


def _pil_to_tensor(image: Image.Image) -> torch.Tensor:
    """把 PIL 图像转成 ``[1, H, W, C]`` 张量；RGBA 保留 4 通道。"""
    image = image.convert("RGBA") if image.mode == "RGBA" else image.convert("RGB")
    arr = np.array(image).astype(np.float32) / 255.0
    tensor = torch.from_numpy(arr)
    if len(tensor.shape) == 3:
        tensor = tensor.unsqueeze(0)
    return tensor


def _expand_mask(mask: Image.Image, expand_pixels: int) -> Image.Image:
    """膨胀（正值）或腐蚀（负值）遮罩，单位像素。"""
    if expand_pixels == 0:
        return mask

    if expand_pixels > 0:
        for _ in range(expand_pixels):
            mask = mask.filter(ImageFilter.MaxFilter(3))
    else:
        for _ in range(abs(expand_pixels)):
            mask = mask.filter(ImageFilter.MinFilter(3))

    return mask


def _center_overlay(background: Image.Image, overlay: Image.Image) -> Image.Image:
    """把覆盖图居中贴到背景图上；超出范围时裁掉溢出部分。"""
    bg_width, bg_height = background.size
    ov_width, ov_height = overlay.size

    result = background.copy()

    x = (bg_width - ov_width) // 2
    y = (bg_height - ov_height) // 2

    # 确保覆盖图落在背景图范围内
    if x < 0:
        x = 0
    if y < 0:
        y = 0
    if x + ov_width > bg_width:
        ov_width = bg_width - x
    if y + ov_height > bg_height:
        ov_height = bg_height - y

    if ov_width != overlay.width or ov_height != overlay.height:
        overlay = overlay.crop((0, 0, ov_width, ov_height))

    if overlay.mode == "RGBA":
        result.paste(overlay, (x, y), overlay)
    else:
        result.paste(overlay, (x, y))

    return result


class MKImageMergeMask(io.ComfyNode):
    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="MK_ImageMergeMaskV2",
            display_name="MK 图像合并（遮罩） V2",
            category="MK节点",
            description="把覆盖图按遮罩叠到背景图上：遮罩可扩展/收缩、可高斯羽化，"
                        "透明度会乘进遮罩；覆盖图能拉伸到背景尺寸或原尺寸居中。"
                        "注意输出是 4 通道（带 alpha）。",
            search_aliases=[
                "merge image", "composite image", "paste with mask", "overlay",
                "图像合并", "图像合成", "遮罩合并", "叠加", "贴图",
            ],
            inputs=[
                io.Image.Input(
                    "background",
                    display_name="背景图",
                    tooltip="底图，决定输出尺寸。",
                ),
                io.Image.Input(
                    "overlay",
                    display_name="覆盖图",
                    tooltip="要叠上去的图，按遮罩与底图合成。",
                ),
                io.Float.Input(
                    "opacity",
                    display_name="透明度",
                    default=1.0,
                    min=0.0,
                    max=1.0,
                    step=0.01,
                    display_mode=io.NumberDisplay.slider,
                    tooltip="整体不透明度，乘进遮罩里；0 = 完全不合并，直接输出背景图。",
                ),
                io.Int.Input(
                    "mask_expand",
                    display_name="遮罩扩展",
                    default=0,
                    min=-100,
                    max=100,
                    step=1,
                    tooltip="正数把遮罩向外扩（像素），负数向内收。",
                ),
                io.Int.Input(
                    "mask_blur",
                    display_name="模糊半径",
                    default=0,
                    min=0,
                    max=100,
                    step=1,
                    tooltip="对遮罩做高斯模糊，用来软化拼接边缘。",
                ),
                io.Boolean.Input(
                    "match_size",
                    display_name="匹配图像大小",
                    default=False,
                    tooltip="开＝把覆盖图拉伸到背景图大小；关＝保持覆盖图原始尺寸、"
                            "居中放置（只替换遮罩区域）。不接遮罩时关掉会让四周变透明，"
                            "建议始终接遮罩。",
                ),
                io.Mask.Input(
                    "mask",
                    display_name="遮罩",
                    tooltip="决定覆盖图贴到哪些位置；不接则整块覆盖图都参与合成。",
                    optional=True,
                ),
            ],
            outputs=[
                io.Image.Output("IMAGE", display_name="图像"),
            ],
        )

    @classmethod
    def execute(
        cls,
        background,
        overlay,
        opacity,
        mask_expand,
        mask_blur,
        match_size,
        mask=None,
    ) -> io.NodeOutput:
        bg_pil = _tensor_to_pil(background)
        ov_pil = _tensor_to_pil(overlay)

        if bg_pil.mode != "RGBA":
            bg_pil = bg_pil.convert("RGBA")
        if ov_pil.mode != "RGBA":
            ov_pil = ov_pil.convert("RGBA")

        # 遮罩：未接则用整张全白（PIL 的 size 是 (宽, 高)，numpy 是 (高, 宽)）
        if mask is None:
            mask_np = np.ones(bg_pil.size[::-1], dtype=np.uint8) * 255
            mask_pil = Image.fromarray(mask_np, mode="L")
        else:
            if len(mask.shape) == 4:
                mask = mask[0]
            if len(mask.shape) == 3:
                mask = mask[0]

            mask_np = (mask.cpu().numpy() * 255).astype(np.uint8)
            mask_pil = Image.fromarray(mask_np, mode="L")
            # 遮罩尺寸对齐到背景图
            mask_pil = mask_pil.resize(bg_pil.size, Image.LANCZOS)

        if mask_expand != 0:
            mask_pil = _expand_mask(mask_pil, mask_expand)

        if mask_blur > 0:
            mask_pil = mask_pil.filter(ImageFilter.GaussianBlur(mask_blur))

        # 覆盖图：拉伸到背景尺寸，或原尺寸居中贴到透明画布上
        if match_size:
            ov_pil = ov_pil.resize(bg_pil.size, Image.LANCZOS)
        else:
            temp_bg = Image.new("RGBA", bg_pil.size, (0, 0, 0, 0))
            ov_pil = _center_overlay(temp_bg, ov_pil)

        # 透明度乘进遮罩
        if opacity < 1.0:
            mask_array = np.array(mask_pil).astype(np.float32) * opacity
            mask_pil = Image.fromarray(mask_array.astype(np.uint8), mode="L")

        # 透明度为 0：直接返回背景图
        if opacity == 0:
            return io.NodeOutput(_pil_to_tensor(bg_pil))

        result = bg_pil.copy()

        if mask_pil.size != result.size:
            mask_pil = mask_pil.resize(result.size, Image.LANCZOS)
        if ov_pil.size != result.size:
            ov_pil = ov_pil.resize(result.size, Image.LANCZOS)

        result = Image.composite(ov_pil, result, mask_pil)

        return io.NodeOutput(_pil_to_tensor(result))
