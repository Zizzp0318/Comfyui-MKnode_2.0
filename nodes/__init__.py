"""MK 节点汇总。

新增节点时：
1. 在 nodes/ 下新建模块（如 nodes/my_node.py）
2. 从模块导入节点类
3. 把节点类加进 NODE_CLASSES

这里的节点均为 V3 节点（io.ComfyNode 子类），由根目录 __init__.py 的
comfy_entrypoint 统一注册，显示名取自各节点 Schema 的 display_name。
"""

from .adaptive_longest_edge import MKAdaptiveLongestEdge
from .adaptive_megapixels import MKAdaptiveMegapixels
from .any_switch import MKAnySwitch
from .batch_images import MKBatchImages
from .bg_remove import MKBgRemove
from .color_image import MKColorImage
from .ignore_groups import MKIgnoreGroupsYouth
from .image_compare import MKImageCompare
from .image_crop import MKImageCrop
from .image_merge_mask import MKImageMergeMask
from .image_selector import MKImageSelector
from .load_image import MKLoadImage
from .mask_crop import MKCropRestore, MKMaskCrop
from .mask_is_empty import MKMaskIsEmpty
from .memory_cleanup import MKRamCleanup, MKVramCleanup
from .minimax_h3_media_loader import MKMinimaxH3MediaLoader, MKMinimaxH3MediaUnpack
from .prompt_concat import MKPromptConcat
from .qwen_pe import MKQwenImage21PromptEnhancer
from .save_image import MKSaveImage
from .tiled_upscale import MKTiledUpscale, MKTiledUpscaleStitch

NODE_CLASSES = [
    MKLoadImage,
    MKImageSelector,
    MKImageCompare,
    MKImageCrop,
    MKImageMergeMask,
    MKBgRemove,
    MKColorImage,
    MKAdaptiveMegapixels,
    MKAdaptiveLongestEdge,
    MKMaskCrop,
    MKCropRestore,
    MKMaskIsEmpty,
    MKAnySwitch,
    MKBatchImages,
    MKPromptConcat,
    MKQwenImage21PromptEnhancer,
    MKIgnoreGroupsYouth,
    MKVramCleanup,
    MKRamCleanup,
    MKMinimaxH3MediaLoader,
    MKMinimaxH3MediaUnpack,
    MKSaveImage,
    MKTiledUpscale,
    MKTiledUpscaleStitch,
]

__all__ = [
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
