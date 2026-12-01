"""MK 图像选择器 V2（纯 V3 节点）

执行时暂停，把上游图像平铺在节点面板上，人工点选后继续执行。

迁移自 Comfyui_LG_Tools 的 ImageSelector，交互逻辑保持一致，
但按本项目的约定做了三件事：

1. **纯 V3 注册**：``io.ComfyNode`` + ``define_schema``，由根目录的
   ``comfy_entrypoint`` 统一注册，不再进 ``NODE_CLASS_MAPPINGS``。
   对应关系：
       INPUT_IS_LIST = True            -> io.Schema(is_input_list=True)
       OUTPUT_NODE = True              -> io.Schema(is_output_node=True)
       OUTPUT_IS_LIST = (True, False)  -> io.Image.Output(..., is_output_list=True)
       hidden = {prompt, unique_id}    -> io.Hidden.*，执行时用 cls.hidden.* 读取
       IS_CHANGED                      -> fingerprint_inputs
       return {"result": (...)}        -> return io.NodeOutput(...)

2. **命名隔离**：node_id 由 ``MK_ImageSelector`` 改为 ``MK_ImageSelectorV2``，
   路由与 WS 事件同样带 v2 后缀。新旧插件同装时不会抢事件、也不会重复注册
   同一条 aiohttp 路由（重复注册会直接抛错）。

3. **删除 keep_last_selection 模式**（原「自动使用上次选择」），连同其分支
   与配套的 last_selection 存储一起移除。

共享存储挂在 ``PromptServer.instance._mk_selector_v2_data`` 上，
与源插件的 ``_selector_node_data`` 互不可见。
"""

import logging
import time
from threading import Event

import torch
from aiohttp import web
from nodes import PreviewImage
from server import PromptServer

import comfy.model_management
from comfy_api.latest import io

ROUTE_SELECT = "/mk_isel_v2/select"
EVENT_UPDATE = "mk_image_selector_v2_update"

MODE_ALWAYS_PAUSE = "always_pause"
MODE_PASSTHROUGH = "passthrough"
MODE_OPTIONS = [MODE_ALWAYS_PAUSE, MODE_PASSTHROUGH]

# 一次选择会话的字段：取消/完成后只清这些，node_id 这个空条目要留着，
# 因为 execute 的等待循环用 `node_id in node_data` 判断会话是否还活着。
_SESSION_KEYS = ("event", "selected_indices", "images", "total_count", "cancelled")


class ImageSelectorCancelled(Exception):
    pass


def get_selector_storage() -> dict:
    """获取图像选择器的共享存储空间（按 PromptServer 实例隔离）。"""
    if not hasattr(PromptServer.instance, "_mk_selector_v2_data"):
        PromptServer.instance._mk_selector_v2_data = {}
    return PromptServer.instance._mk_selector_v2_data


def _cleanup_session_data(node_id):
    """清理会话字段，但保留 node_id 条目本身（见 _SESSION_KEYS 的注释）。"""
    node_data = get_selector_storage()
    if node_id in node_data:
        for key in _SESSION_KEYS:
            node_data[node_id].pop(key, None)


def _flatten_images(images):
    """把上游传入的 IMAGE 批次拆成单张 (1, H, W, C) 列表。

    列表里的非 Tensor 元素静默跳过；非法维度/类型抛 ValueError，
    由 execute 的兜底分支接管（返回第一张）。
    """
    image_list = []
    if isinstance(images, list):
        for img in images:
            if isinstance(img, torch.Tensor):
                if len(img.shape) == 4:
                    for i in range(img.shape[0]):
                        image_list.append(img[i:i + 1])
                elif len(img.shape) == 3:
                    image_list.append(img.unsqueeze(0))
    elif isinstance(images, torch.Tensor):
        if len(images.shape) == 4:
            for i in range(images.shape[0]):
                image_list.append(images[i:i + 1])
        elif len(images.shape) == 3:
            image_list.append(images.unsqueeze(0))
        else:
            raise ValueError(f"不支持的图像维度: {images.shape}")
    else:
        raise ValueError(f"不支持的输入类型: {type(images)}")
    return image_list


def _fallback(image_list):
    """选不出来时的兜底：有图给第一张 + 索引 "0"，没图给空。"""
    if image_list:
        return io.NodeOutput([image_list[0]], "0")
    return io.NodeOutput([], "")


class MKImageSelector(io.ComfyNode):
    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="MK_ImageSelectorV2",
            display_name="MK 图像选择器 V2",
            category="MK节点",
            description="把上游图像拆成多张，执行时暂停并在节点上点选，返回选中的图像与索引。",
            search_aliases=[
                "image selector", "pick image", "choose image", "select image",
                "图像选择", "选图", "选择图像",
            ],
            inputs=[
                io.Image.Input(
                    "images",
                    display_name="图像",
                    tooltip="待选择的图像。多张时会平铺显示在节点上，点击即可选中。",
                ),
                io.Combo.Input(
                    "mode",
                    display_name="模式",
                    options=MODE_OPTIONS,
                    default=MODE_ALWAYS_PAUSE,
                    tooltip="等待选择：执行时暂停，等你在节点上点选后点确认继续。"
                            "自动通过：不暂停，直接放行全部图像。",
                ),
            ],
            outputs=[
                io.Image.Output(
                    "selected_images",
                    display_name="选中图像",
                    tooltip="被选中的图像",
                    is_output_list=True,
                ),
                io.String.Output(
                    "selected_indices",
                    display_name="选中索引",
                    tooltip="被选中的图像序号，多个以英文逗号分隔",
                ),
            ],
            hidden=[io.Hidden.prompt, io.Hidden.unique_id],
            is_input_list=True,
            is_output_node=True,
        )

    @classmethod
    def fingerprint_inputs(cls, images, mode):
        # 与原 IS_CHANGED 一致：始终视为已变化，保证每次执行都停下来等选择。
        return float(time.time())

    @classmethod
    def execute(cls, images, mode):
        node_id = ""
        image_list = []

        try:
            node_id = str(cls.hidden.unique_id)
            # is_input_list=True：所有输入都是列表，模式取第一个
            actual_mode = mode[0] if isinstance(mode, list) else mode
            prompt = cls.hidden.prompt

            node_data = get_selector_storage()
            image_list = _flatten_images(images)
            total_count = len(image_list)

            # 存成临时预览图，把 URL 推给前端铺缩略图
            preview_images = []
            saver = PreviewImage()
            for img in image_list:
                try:
                    result = saver.save_images(images=img, prompt=prompt)
                    if "ui" in result and "images" in result["ui"]:
                        preview_images.extend(result["ui"]["images"])
                except Exception:
                    continue

            try:
                PromptServer.instance.send_sync(EVENT_UPDATE, {
                    "id": node_id,
                    "urls": preview_images,
                })
            except Exception:
                pass

            if actual_mode == MODE_PASSTHROUGH:
                _cleanup_session_data(node_id)
                all_indices = ",".join(str(i) for i in range(total_count))
                return io.NodeOutput(image_list, all_indices)

            # 建立会话，等前端 POST /mk_isel_v2/select 写回结果
            node_data.pop(node_id, None)
            node_data[node_id] = {
                "event": Event(),
                "selected_indices": None,
                "images": image_list,
                "total_count": total_count,
                "cancelled": False,
            }

            while node_id in node_data:
                node_info = node_data[node_id]
                if node_info.get("cancelled", False):
                    _cleanup_session_data(node_id)
                    raise ImageSelectorCancelled("用户取消选择")
                if node_info.get("selected_indices") is not None:
                    break
                time.sleep(0.1)

            if node_id not in node_data:
                return _fallback(image_list)

            selected_indices = node_data[node_id].get("selected_indices")
            valid_indices = [
                idx for idx in (selected_indices or [])
                if 0 <= idx < total_count
            ]
            if not valid_indices:
                _cleanup_session_data(node_id)
                return _fallback(image_list)

            selected_images = [image_list[idx] for idx in valid_indices]
            _cleanup_session_data(node_id)
            return io.NodeOutput(selected_images, ",".join(str(i) for i in valid_indices))

        except ImageSelectorCancelled:
            raise comfy.model_management.InterruptProcessingException()
        except Exception:
            _cleanup_session_data(node_id)
            return _fallback(image_list)


# ───────────────────────── 选择回传路由 ─────────────────────────

def _register_route(handler):
    """注册交互路由（import 即生效）。

    PromptServer 未初始化时只告警不抛异常——否则整个包导入失败，
    会把其它 MK 节点一起带下线。
    """
    instance = getattr(PromptServer, "instance", None)
    if instance is None:
        logging.warning("[MK] PromptServer 尚未初始化，MK 图像选择器的交互路由未注册")
        return handler
    instance.routes.post(ROUTE_SELECT)(handler)
    return handler


@_register_route
async def select_image_handler(request):
    try:
        data = await request.json()
        node_id = data.get("node_id")
        selected_indices = data.get("selected_indices", [])
        action = data.get("action")

        node_data = get_selector_storage()
        if node_id not in node_data:
            return web.json_response({"success": False, "error": "节点数据不存在"})

        node_info = node_data[node_id]
        if "total_count" not in node_info:
            return web.json_response({"success": False, "error": "节点已完成处理"})

        if action == "cancel":
            node_info["cancelled"] = True
            node_info["selected_indices"] = []
        elif action == "select" and isinstance(selected_indices, list):
            valid_indices = [
                idx for idx in selected_indices
                if isinstance(idx, int) and 0 <= idx < node_info["total_count"]
            ]
            if not valid_indices:
                return web.json_response({"success": False, "error": "选择索引无效"})
            node_info["selected_indices"] = valid_indices
            node_info["cancelled"] = False
        else:
            return web.json_response({"success": False, "error": "无效操作"})

        node_info["event"].set()
        return web.json_response({"success": True})

    except Exception:
        logging.exception("[MK] 图像选择器回传处理失败")
        # 出异常也要放行等待中的 execute，否则整个执行队列会卡死
        node_id = locals().get("node_id")
        node_data = get_selector_storage()
        if node_id in node_data and "event" in node_data[node_id]:
            node_data[node_id]["event"].set()
        return web.json_response({"success": False, "error": "处理失败"})
