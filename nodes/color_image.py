"""MK 纯色图像 V2（纯 V3 节点）

迁移自 ComfyUI_LayerStyle 的 ``py/color_image.py``（源节点 id
``LayerUtility: ColorImage``，分类 ``😺dzNodes/LayerUtility``）。

按指定宽高生成一张纯色图像，常见用途：

- 给「MK 图像合并（遮罩） V2」当背景底图；
- 拼图 / 扩图时补边、做留白；
- 需要一张固定尺寸空白图的场合（先占位，后续再被覆盖）。

颜色写法与源节点一致，直接交给 Pillow 解析，因此支持：

- 十六进制 ``#RRGGBB`` / ``#RGB``（也接受 8 位 ``#RRGGBBAA``，alpha 会被丢弃）；
- 颜色名 ``red`` / ``white`` / ``black`` 等 Pillow 内置名字
  （完整列表见 ``PIL.ImageColor.colormap``）；
- 函数式写法 ``rgb(255, 0, 0)`` / ``hsl(0, 100%, 50%)``。

相对源包的改动
--------------
- 注册方式 V1 → V3：源包靠包级 ``NODE_CLASS_MAPPINGS`` 注册，这里改成
  ``io.ComfyNode`` + ``define_schema``，由 ``nodes/__init__.py`` 的
  ``NODE_CLASSES`` 汇总、根目录 ``comfy_entrypoint`` 统一注册
- node_id ``LayerUtility: ColorImage`` → ``MK_ColorImageV2``
- 显示名 ``LayerUtility: ColorImage`` → ``MK 纯色图像 V2``
- 分类 ``😺dzNodes/LayerUtility`` → ``MK节点``
- 宽高上限 ``99999`` → ``MAX_RESOLUTION``（与本项目其它图像节点一致），
  下限仍是 4、步长仍是 1，默认仍是 512×512
- 不再走 ``PIL.Image.new`` + ``pil2tensor``，改为直接构造 ``[1,H,W,3]``
  浮点张量：省掉一次整图内存拷贝（大尺寸下差别明显），输出数值不变
  （仍是 0–1 的 float32，与 ``pil2tensor`` 的 ``/ 255.0`` 等价）
- 颜色写错 / 留空时抛出带节点名的中文报错，而不是 Pillow 原始的
  ``unknown color specifier``；8 位十六进制的 alpha 会被忽略（源节点在
  RGB 模式下遇到它会直接报错）
"""

import torch
from PIL import ImageColor

from comfy_api.latest import io
from nodes import MAX_RESOLUTION

# 最小边长：与源节点一致
MIN_SIZE = 4

# 颜色写法的提示文案，报错与 tooltip 共用
COLOR_HELP = ("#RRGGBB / #RGB 十六进制、red / white 等颜色名，"
              "或 rgb(255, 0, 0) / hsl(0, 100%, 50%) 写法")


def parse_color(color: str) -> tuple[int, int, int]:
    """把用户填的颜色字符串解析成 (r, g, b) 整数三元组。

    解析全部交给 Pillow（``ImageColor.getrgb``），保证支持范围与源节点
    完全一致；只在出错时换成更清楚的中文提示。
    """
    text = (color or "").strip()
    if not text:
        raise ValueError(
            "MK 纯色图像 V2：颜色不能为空。支持 %s。" % COLOR_HELP
        )

    try:
        rgb = ImageColor.getrgb(text)
    except ValueError:
        raise ValueError(
            "MK 纯色图像 V2：无法识别颜色 %r。支持 %s。" % (text, COLOR_HELP)
        ) from None

    # 8 位十六进制（#RRGGBBAA）在 RGB 模式下会返回 4 元组，这里丢掉 alpha
    return tuple(int(v) for v in rgb[:3])


class MKColorImage(io.ComfyNode):
    """生成指定宽高的纯色图像。"""

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="MK_ColorImageV2",
            display_name="MK 纯色图像 V2",
            category="MK节点",
            description="按指定宽高生成一张纯色图像，输出单张 [1,H,W,3]。"
                        "颜色支持十六进制、Pillow 颜色名与 rgb(...) 写法，"
                        "常用作底图、占位图或合并节点的背景。",
            search_aliases=[
                "color image", "solid color", "solid", "fill color",
                "blank image", "empty image", "background image",
                "纯色", "纯色图像", "纯色图", "色块", "背景图", "纯色背景",
                "空图", "占位图",
            ],
            inputs=[
                io.Int.Input(
                    "width",
                    display_name="宽度",
                    default=512,
                    min=MIN_SIZE,
                    max=MAX_RESOLUTION,
                    step=1,
                    tooltip="生成图像的宽度（像素），最小 %d。" % MIN_SIZE,
                ),
                io.Int.Input(
                    "height",
                    display_name="高度",
                    default=512,
                    min=MIN_SIZE,
                    max=MAX_RESOLUTION,
                    step=1,
                    tooltip="生成图像的高度（像素），最小 %d。" % MIN_SIZE,
                ),
                io.String.Input(
                    "color",
                    display_name="颜色",
                    default="#000000",
                    placeholder="#RRGGBB",
                    tooltip="纯色填充色。支持 %s。" % COLOR_HELP,
                ),
            ],
            outputs=[
                io.Image.Output(
                    "IMAGE",
                    display_name="图像",
                    tooltip="生成的纯色图像，单张、3 通道，取值 0–1。",
                ),
            ],
        )

    @classmethod
    def execute(cls, width, height, color) -> io.NodeOutput:
        width, height = int(width), int(height)
        if width < MIN_SIZE or height < MIN_SIZE:
            raise ValueError(
                "MK 纯色图像 V2：宽高都不能小于 %d，当前为 %d×%d。"
                % (MIN_SIZE, width, height)
            )

        r, g, b = parse_color(color)
        pixel = torch.tensor((r, g, b), dtype=torch.float32).div_(255.0)
        # expand 只改 stride 不复制数据，clone 一次拿到连续的 [1,H,W,3]，
        # 避免下游节点再触发隐式拷贝
        image = pixel.view(1, 1, 1, 3).expand(1, height, width, 3).clone()
        return io.NodeOutput(image)
