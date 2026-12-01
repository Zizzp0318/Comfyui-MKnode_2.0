"""MK 图像裁剪 V2（纯 V3 节点）

迁移自 Comfyui-MK_Tools 的 ``nodes/image_crop.py``
（其本身迁移自 ComfyUI_essentials 的 ``ImageCrop+`` / 🔧 Image Crop）。

按指定的宽度、高度、位置与偏移量裁剪图像，并输出实际裁剪起点的 x/y 坐标。
支持批量：同一组裁剪参数应用到批次里的每一张图。

相对源包的改动
--------------
- node_id ``MK_ImageCrop`` → ``MK_ImageCropV2``，显示名 ``MK-图像裁剪`` → ``MK 图像裁剪 V2``
- 内部输入 id 改成英文（``image`` / ``width`` / ``height`` / ``position`` /
  ``x_offset`` / ``y_offset``），中文只作为显示名。源包用中文 id 是为了兼容它
  自己已发布的工作流；本节点是新 id，没有历史包袱，英文对 API 调用更友好。
  ``位置`` 的**选项值**仍是中文（那是用户看到的取值，不属于内部 id）。

裁剪逻辑与坐标计算逐行照搬源包，未做任何改动，包括它的边界处理方式：

- 先把 ``width`` / ``height`` 收敛到不超过原图尺寸；
- 越界时把 ``x2`` / ``y2`` 夹到图像边界、把 ``x`` / ``y`` 夹到 0，
  **但不会据此重算 x2 / y2**。因此负偏移会让裁剪结果变小，而不是平移窗口。
  这与上游 ComfyUI_essentials 的行为一致，刻意保留，以免产出不一致。
"""

from comfy_api.latest import io
from nodes import MAX_RESOLUTION

# 位置选项（同时也是 COMBO 的选项值，保持中文——这是用户看到的取值）
POSITIONS = [
    "左上角",
    "上方居中",
    "右上角",
    "右侧居中",
    "右下角",
    "下方居中",
    "左下角",
    "左侧居中",
    "居中",
]

# 中文选项 → 内部方位关键字。关键字同时被多个判断命中时，
# 后判定的轴会覆盖先判定的（见 execute 里的注释）。
POSITION_KEYWORDS = {
    "左上角": "top-left",
    "上方居中": "top-center",
    "右上角": "top-right",
    "右侧居中": "right-center",
    "右下角": "bottom-right",
    "下方居中": "bottom-center",
    "左下角": "bottom-left",
    "左侧居中": "left-center",
    "居中": "center",
}


class MKImageCrop(io.ComfyNode):
    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="MK_ImageCropV2",
            display_name="MK 图像裁剪 V2",
            category="MK节点",
            description="按指定的宽度、高度、位置与偏移量裁剪图像，并输出实际裁剪起点的 x/y 坐标。"
                        "裁剪尺寸超过原图时会自动收敛到原图尺寸。",
            search_aliases=[
                "crop", "crop image", "image crop", "trim image", "cut image",
                "图像裁剪", "裁剪", "切图", "截图",
            ],
            inputs=[
                io.Image.Input(
                    "image",
                    display_name="图像",
                    tooltip="待裁剪的图像，支持批量；批次内每张图使用同一组裁剪参数。",
                ),
                io.Int.Input(
                    "width",
                    display_name="宽度",
                    default=256,
                    min=0,
                    max=MAX_RESOLUTION,
                    step=8,
                    tooltip="裁剪宽度，步长 8。超过原图宽度时自动收敛到原图宽度。",
                ),
                io.Int.Input(
                    "height",
                    display_name="高度",
                    default=256,
                    min=0,
                    max=MAX_RESOLUTION,
                    step=8,
                    tooltip="裁剪高度，步长 8。超过原图高度时自动收敛到原图高度。",
                ),
                io.Combo.Input(
                    "position",
                    display_name="位置",
                    options=POSITIONS,
                    default=POSITIONS[0],
                    tooltip="裁剪的基准位置，可用 X/Y 轴偏移继续微调。",
                ),
                io.Int.Input(
                    "x_offset",
                    display_name="X 轴偏移",
                    default=0,
                    min=-99999,
                    step=1,
                    tooltip="在基准位置之上再横向移动的距离，可为负。",
                ),
                io.Int.Input(
                    "y_offset",
                    display_name="Y 轴偏移",
                    default=0,
                    min=-99999,
                    step=1,
                    tooltip="在基准位置之上再纵向移动的距离，可为负。",
                ),
            ],
            outputs=[
                io.Image.Output("IMAGE", display_name="图像"),
                io.Int.Output("x", display_name="X 坐标"),
                io.Int.Output("y", display_name="Y 坐标"),
            ],
        )

    @classmethod
    def execute(cls, image, width, height, position, x_offset, y_offset) -> io.NodeOutput:
        """裁剪图像并返回 (裁剪结果, x, y)。"""
        _, oh, ow, _ = image.shape

        # 裁剪尺寸不能超过原图
        crop_w = min(ow, width)
        crop_h = min(oh, height)

        x = 0
        y = 0

        key = POSITION_KEYWORDS.get(position, position)

        # 先按 "center" 给两个轴都定一个基准，再由 top/bottom/left/right
        # 覆盖对应轴——顺序不能调换，否则 "top-center" 这类会被 center 覆盖回去。
        if "center" in key:
            x = round((ow - crop_w) / 2)
            y = round((oh - crop_h) / 2)
        if "top" in key:
            y = 0
        if "bottom" in key:
            y = oh - crop_h
        if "left" in key:
            x = 0
        if "right" in key:
            x = ow - crop_w

        x += x_offset
        y += y_offset

        x2 = x + crop_w
        y2 = y + crop_h

        # 边界保护：与上游一致，夹取 x2/y2 后不再回头重算 x/y 对应的尺寸
        if x2 > ow:
            x2 = ow
        if x < 0:
            x = 0
        if y2 > oh:
            y2 = oh
        if y < 0:
            y = 0

        return io.NodeOutput(image[:, y:y2, x:x2, :], x, y)
