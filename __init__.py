"""Comfyui-MKnode —— MK 系列节点包。

采用官方 V3 注册方式：``comfy_entrypoint`` 返回 ``ComfyExtension``，
节点显示名由各节点 Schema 的 ``display_name`` 提供，因此不再维护
``NODE_CLASS_MAPPINGS`` / ``NODE_DISPLAY_NAME_MAPPINGS`` 两份字典。

注意：ComfyUI 的加载器对两者是 if/elif 二选一（见 ComfyUI/nodes.py
``load_custom_node``）。若将来加入无法用 V3 表达的 V1 节点（例如需要
未在 schema 声明的动态输入、或交互式 UI 输出的节点），必须整体改回
``NODE_CLASS_MAPPINGS`` 注册——执行器按 ``_ComfyNodeInternal`` 判定版本，
V3 节点类放进 ``NODE_CLASS_MAPPINGS`` 同样可以正常工作。

目录约定：
    nodes/   节点实现，每个节点一个模块
    web/     前端扩展 JS，由 WEB_DIRECTORY 自动注册
"""

from comfy_api.latest import ComfyExtension, io

from .nodes import (
    NODE_CLASSES,
    MKAdaptiveLongestEdge,
    MKAdaptiveMegapixels,
    MKAnySwitch,
    MKBatchImages,
    MKBgRemove,
    MKColorImage,
    MKCropRestore,
    MKIgnoreGroupsYouth,
    MKImageCompare,
    MKImageCrop,
    MKImageMergeMask,
    MKImageSelector,
    MKLoadImage,
    MKMaskCrop,
    MKMaskIsEmpty,
    MKMinimaxH3MediaLoader,
    MKMinimaxH3MediaUnpack,
    MKPromptConcat,
    MKQwenImage21PromptEnhancer,
    MKRamCleanup,
    MKSaveImage,
    MKTiledUpscale,
    MKTiledUpscaleStitch,
    MKVramCleanup,
)

WEB_DIRECTORY = "./web"

# 素材上传 / 预览路由（/mk_h3_v2/*），import 即注册
from . import mk_h3_media_store  # noqa: E402,F401

__all__ = [
    "comfy_entrypoint",
    "WEB_DIRECTORY",
    "NODE_CLASSES",
    "MKLoadImage",
    "MKImageSelector",
    "MKImageCompare",
    "MKImageCrop",
    "MKImageMergeMask",
    "MKBgRemove",
    "MKColorImage",
    "MKAdaptiveMegapixels",
    "MKAdaptiveLongestEdge",
    "MKMaskCrop",
    "MKCropRestore",
    "MKMaskIsEmpty",
    "MKAnySwitch",
    "MKBatchImages",
    "MKPromptConcat",
    "MKQwenImage21PromptEnhancer",
    "MKIgnoreGroupsYouth",
    "MKVramCleanup",
    "MKRamCleanup",
    "MKMinimaxH3MediaLoader",
    "MKMinimaxH3MediaUnpack",
    "MKSaveImage",
    "MKTiledUpscale",
    "MKTiledUpscaleStitch",
]


class MKExtension(ComfyExtension):
    async def get_node_list(self) -> list[type[io.ComfyNode]]:
        return list(NODE_CLASSES)


async def comfy_entrypoint() -> MKExtension:
    return MKExtension()
