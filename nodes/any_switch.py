"""MK 任意切换 V2（纯 V3 节点）

把多个任意类型的输入按顺序比较，输出第一个非空的值；接什么类型就变成什么类型。

迁移自 rgthree-comfy 的 ``Any Switch (rgthree)``（``py/any_switch.py`` +
``src_web/comfyui/any_switch.ts``），行为与上游逐行保持一致：

- 输入端数量由前端动态维护，命名 ``any_01``、``any_02``……
- 执行时按输入顺序找**第一个非空值**输出；全空则输出 ``None``
- 什么类型都能接、都能出（输出槽类型是 ``*``，实际类型由连进来的线决定）

为什么源插件用 V1，而这里能改成 V3
------------------------------------
源插件写那段代码时，V3 的 ``execute`` 会走 ``get_finalized_class_inputs`` 做严格校验，
未在 schema 里声明的 ``any_NN`` 会被丢掉，所以只能退回 V1 的 ``**kwargs``。

当前 ComfyUI 已经提供 ``io.Schema(accept_all_inputs=True)``（官方
``comfy_extras/nodes_logic.py`` 的 ``CustomComboNode`` 就是这么用的），
``execution.py`` 里对应这一句：

    elif input_category is not None or (is_v3 and class_def.ACCEPT_ALL_INPUTS):
        input_data_all[x] = [input_data]

即未声明的连线输入同样会被收进来，再经 ``slice_dict`` 解包后作为 kwargs
传给 ``execute``，行为与 V1 完全等价。所以本节点可以放心用 V3 表达。

注意：**输入端一个都不在 schema 里声明**，全部由前端 ``web/any_switch.js``
在运行时 ``addInput`` 添加；这里声明任何输入都会和前端补的槽位打架。
"""

from comfy_api.latest import io

INPUT_PREFIX = "any_"
# 输入端数量下限（含末尾那个空槽）。与前端 web/any_switch.js 的 MIN_INPUTS 保持一致。
MIN_INPUTS = 5
# 输入端数量上限，防止极端情况下无限加槽。与前端 MAX_INPUTS 保持一致。
MAX_INPUTS = 64


def _is_context_empty(ctx) -> bool:
    """判断 rgthree 的 CONTEXT 是否为空（所有值都是 None）。"""
    return not ctx or all(v is None for v in ctx.values())


def is_none(value) -> bool:
    """判断一个输入值是否算「空」。

    除 ``None`` 之外，还把 rgthree 的 CONTEXT（含 model/clip 的 dict）
    中全空的情况也视为空；这样上下文节点接进来时能正确跳过空上下文。
    """
    if value is not None:
        if isinstance(value, dict) and "model" in value and "clip" in value:
            return _is_context_empty(value)
    return value is None


def input_name(index: int) -> str:
    """序号 → 输入 id，如 1 -> 'any_01'。"""
    return f"{INPUT_PREFIX}{str(index).zfill(2)}"


class MKAnySwitch(io.ComfyNode):
    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="MK_AnySwitchV2",
            display_name="MK 任意切换 V2",
            category="MK节点",
            description="把多个任意类型的输入按顺序比较，输出第一个非空的值。"
                        "输入端可动态增减：连满当前输入后会自动补一个空槽。",
            search_aliases=[
                "any switch", "switch", "any", "first non empty", "fallback",
                "任意切换", "切换", "选择", "多路切换", "任意",
            ],
            # 故意留空：any_01…any_NN 全部由前端 addInput 动态添加
            inputs=[],
            outputs=[
                io.AnyType.Output(
                    "any",
                    display_name="任意",
                    tooltip="第一个非空输入的值；全为空时输出空。",
                ),
            ],
            accept_all_inputs=True,
        )

    @classmethod
    def execute(cls, **kwargs) -> io.NodeOutput:
        """挑第一个非空的输入输出。

        未在 schema 声明的 ``any_NN`` 由 accept_all_inputs 放行，原样进 kwargs。
        按输入名排序而不是直接吃 kwargs 的顺序：正常情况两者一致，但手工改过的
        prompt JSON 里键的顺序不保证，排序后「按输入顺序取第一个非空」才是确定的。
        """
        any_value = None
        for key in sorted(k for k in kwargs if k.startswith(INPUT_PREFIX)):
            if not is_none(kwargs[key]):
                any_value = kwargs[key]
                break
        return io.NodeOutput(any_value)
