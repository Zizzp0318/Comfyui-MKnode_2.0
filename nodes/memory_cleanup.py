"""MK 显存清理 V2 / MK 内存清理 V2（纯 V3 节点）

迁移自 Comfyui-Memory_Cleanup（``__init__.py``，节点 id ``VRAMCleanup`` / ``RAMCleanup``）。

两个节点都是「清一下、数据原样透传」，属于输出节点：即使不接下游也会被执行。
因为清理必须**每次都跑**，所以用 ``fingerprint_inputs`` 返回时间戳，等价于源插件的
``IS_CHANGED``，避免命中缓存被跳过。

相对源插件的改动
----------------
- 改成纯 V3：``io.ComfyNode`` + ``define_schema``，由包根 ``comfy_entrypoint`` 统一注册
- node_id ``VRAMCleanup`` / ``RAMCleanup`` → ``MK_VramCleanupV2`` / ``MK_RamCleanupV2``，
  显示名 ``MK 显存清理 V2`` / ``MK 内存清理 V2``
- 分类 ``Memory Management`` → ``MK节点``，与包内其余节点统一
- **只保留 Windows 实现**：删掉 ``platform.system()`` 判断和所有 Linux 分支
  （``libc.malloc_trim``）。作者只用 Windows，留着死代码只会让人误以为支持 Linux。
  依赖 ``psutil``（内存占用统计 + 进程遍历）。
"""

import ctypes
import gc
import time

import comfy.model_management
import psutil
from comfy_api.latest import io
from server import PromptServer

# OpenProcess 需要的权限：PROCESS_ALL_ACCESS（0x1F0FFF）。
# 对系统进程通常会失败，失败就跳过——清理本来就是个「尽力而为」的操作。
_PROCESS_ALL_ACCESS = 0x001F0FFF


# ───────────────────────── Windows 内存清理原语 ─────────────────────────

def _trim_file_cache():
    """收缩系统文件缓存（SetSystemFileCacheSize(-1, -1, 0)）。

    需要 SeIncreaseQuotaPrivilege，普通权限下可能抛 OSError，由调用方吞掉。
    """
    ctypes.windll.kernel32.SetSystemFileCacheSize(-1, -1, 0)


def _trim_process_working_sets():
    """遍历所有进程，清空各自的工作集（EmptyWorkingSet）。

    打不开的进程（系统进程、权限不足）直接跳过。
    """
    psapi = ctypes.windll.psapi
    kernel32 = ctypes.windll.kernel32
    for proc in psutil.process_iter(["pid"]):
        handle = None
        try:
            handle = kernel32.OpenProcess(_PROCESS_ALL_ACCESS, False, proc.info["pid"])
            if not handle:
                continue
            psapi.EmptyWorkingSet(handle)
        except Exception:
            continue
        finally:
            if handle:
                try:
                    kernel32.CloseHandle(handle)
                except Exception:
                    pass


def _trim_own_working_set():
    """收缩当前进程的工作集（SetProcessWorkingSetSize(-1, -1, -1)）。

    -1 表示当前进程；两个 -1 是尺寸参数，表示交给系统按需调整。
    """
    ctypes.windll.kernel32.SetProcessWorkingSetSize(-1, -1, -1)


def _ram_usage():
    """返回 (占用百分比, 可用内存 MB)。"""
    memory = psutil.virtual_memory()
    return memory.percent, memory.available / (1024 * 1024)


# ───────────────────────── 节点 ─────────────────────────

class MKVramCleanup(io.ComfyNode):
    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="MK_VramCleanupV2",
            display_name="MK 显存清理 V2",
            category="MK节点",
            description="卸载模型 / 清空显存缓存，数据原样透传给下游。"
                        "每次排队都会执行，不会被缓存跳过。",
            search_aliases=[
                "vram", "vram cleanup", "free vram", "unload models", "empty cache",
                "显存清理", "清理显存", "释放显存", "卸载模型", "清空缓存",
            ],
            inputs=[
                io.Boolean.Input(
                    "offload_model",
                    display_name="卸载模型",
                    default=True,
                    tooltip="调用 unload_all_models() 把所有模型从显存卸下来。",
                ),
                io.Boolean.Input(
                    "offload_cache",
                    display_name="清空缓存",
                    default=True,
                    tooltip="gc 回收 + soft_empty_cache() 清空显存缓存，并通知队列释放内存。",
                ),
                io.AnyType.Input(
                    "anything",
                    display_name="输入",
                    optional=True,
                    tooltip="原样透传给「输出」，可以不接。",
                ),
            ],
            outputs=[
                io.AnyType.Output(
                    "output",
                    display_name="输出",
                    tooltip="「输入」原样输出，方便插在流程中间。",
                ),
            ],
            is_output_node=True,
        )

    @classmethod
    def fingerprint_inputs(cls, **kwargs):
        # 与源插件的 IS_CHANGED 等价：返回时间戳，保证每次排队都真的执行
        return float(time.time())

    @classmethod
    def execute(cls, offload_model=True, offload_cache=True, anything=None) -> io.NodeOutput:
        try:
            if offload_model:
                comfy.model_management.unload_all_models()

            if offload_cache:
                gc.collect()
                comfy.model_management.soft_empty_cache()
                PromptServer.instance.prompt_queue.set_flag("free_memory", True)

            print(f"[MK 显存清理 V2] 完成 [卸载模型: {offload_model}, 清空缓存: {offload_cache}]")
        except Exception as exc:  # noqa: BLE001 - 清理失败不该中断整个工作流
            print(f"[MK 显存清理 V2] 失败: {exc}")

        return io.NodeOutput(anything)


class MKRamCleanup(io.ComfyNode):
    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="MK_RamCleanupV2",
            display_name="MK 内存清理 V2",
            category="MK节点",
            description="收缩文件缓存 / 各进程工作集 / 未使用 DLL，数据原样透传给下游。"
                        "仅支持 Windows。",
            search_aliases=[
                "ram", "ram cleanup", "free ram", "memory cleanup", "working set",
                "内存清理", "清理内存", "释放内存", "内存回收",
            ],
            inputs=[
                io.Boolean.Input(
                    "clean_file_cache",
                    display_name="清理文件缓存",
                    default=True,
                    tooltip="收缩系统文件缓存（SetSystemFileCacheSize）。",
                ),
                io.Boolean.Input(
                    "clean_processes",
                    display_name="清理进程内存",
                    default=True,
                    tooltip="遍历所有进程清空工作集（EmptyWorkingSet），打不开的进程自动跳过。",
                ),
                io.Boolean.Input(
                    "clean_dlls",
                    display_name="清理未使用 DLL",
                    default=True,
                    tooltip="收缩当前进程的工作集，把不再使用的 DLL 换出。",
                ),
                io.Int.Input(
                    "retry_times",
                    display_name="重试次数",
                    default=3,
                    min=1,
                    max=10,
                    step=1,
                    tooltip="重复执行几轮（每轮间隔 1 秒），次数越多释放得越干净，也越慢。",
                ),
                io.AnyType.Input(
                    "anything",
                    display_name="输入",
                    optional=True,
                    tooltip="原样透传给「输出」，可以不接。",
                ),
            ],
            outputs=[
                io.AnyType.Output(
                    "output",
                    display_name="输出",
                    tooltip="「输入」原样输出，方便插在流程中间。",
                ),
            ],
            is_output_node=True,
        )

    @classmethod
    def fingerprint_inputs(cls, **kwargs):
        return float(time.time())

    @classmethod
    def execute(cls, clean_file_cache=True, clean_processes=True, clean_dlls=True,
                retry_times=3, anything=None) -> io.NodeOutput:
        try:
            before_usage, before_available = _ram_usage()

            for _ in range(max(1, int(retry_times))):
                if clean_file_cache:
                    try:
                        _trim_file_cache()
                    except Exception:
                        pass

                if clean_processes:
                    _trim_process_working_sets()

                if clean_dlls:
                    try:
                        _trim_own_working_set()
                    except Exception:
                        pass

                time.sleep(1)

            after_usage, after_available = _ram_usage()
            freed_mb = after_available - before_available
            print(f"[MK 内存清理 V2] 完成 "
                  f"[{before_usage:.1f}% → {after_usage:.1f}%, 释放: {freed_mb:.0f}MB]")

        except Exception as exc:  # noqa: BLE001 - 清理失败不该中断整个工作流
            print(f"[MK 内存清理 V2] 失败: {exc}")

        return io.NodeOutput(anything)
