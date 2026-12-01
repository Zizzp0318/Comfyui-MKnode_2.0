"""MK 提示词拼接 V2（纯 V3 节点）

迁移自 Comfyui-MK_Tools 的 ``nodes/prompt_concat.py``
（其本身改编自 ComfyUI-Easy-Use 的 ``easy promptConcat``）。

把多个提示词按指定分隔符拼成一条字符串：输入端可动态增减，连满当前输入会自动补
一个空槽，最多 10 个；空值（未连接 / 空串）不参与拼接。

为什么能改成纯 V3
------------------
源插件用的是 V1，理由写在它自己的 docstring 里：``提示词_02``…``提示词_10`` 不在
``INPUT_TYPES`` 里，只由前端运行时 addInput 添加，而 V3 的 ``execute`` 会走
``get_finalized_class_inputs`` 做严格校验，未声明的输入会被丢掉。

当前 ComfyUI 提供了 ``io.Schema(accept_all_inputs=True)``（官方
``comfy_extras/nodes_logic.py`` 的 ``CustomComboNode`` 就在用），
``execution.py`` 里对应这一句：

    elif input_category is not None or (is_v3 and class_def.ACCEPT_ALL_INPUTS):
        input_data_all[x] = [input_data]

即未声明的连线输入同样会被收进来，解包后作为 kwargs 传给 ``execute``，
行为与 V1 等价。（同一个做法已经在「MK 任意切换 V2」上验证过。）

相对源包的改动
--------------
- node_id ``MK_PromptConcat`` → ``MK_PromptConcatV2``，显示名加 V2
- 内部输入 id 改成英文（``separator`` / ``prompt_01``…），中文只作为显示名。
  源包用中文 id 是为了兼容它自己已发布的工作流；本节点是新 id，没有历史包袱，
  英文 id 对 API 调用更友好。前端 ``web/prompt_concat.js`` 依赖同一套命名，改动需同步。
"""

from comfy_api.latest import io

# 动态输入端上限。前端 web/prompt_concat.js 的 MAX_INPUTS 必须与之一致。
MAX_PROMPT_INPUTS = 10

# 输入 id 前缀，前端同样依赖这个约定。
PROMPT_PREFIX = "prompt_"


def prompt_input_name(index: int) -> str:
    """序号 → 输入 id，如 1 -> 'prompt_01'。"""
    return f"{PROMPT_PREFIX}{str(index).zfill(2)}"


def _to_string(value) -> str:
    """把任意输入转成字符串；列表/元组递归展开后仍用逗号连接。"""
    if isinstance(value, (list, tuple)):
        return ", ".join(_to_string(v) for v in value)
    return str(value)


class MKPromptConcat(io.ComfyNode):
    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="MK_PromptConcatV2",
            display_name="MK 提示词拼接 V2",
            category="MK节点",
            description="把多个提示词用指定分隔符拼接成一条字符串，空输入自动跳过。"
                        "输入端可动态增减，最多 10 个。",
            search_aliases=[
                "prompt concat", "concat prompt", "join prompt", "combine prompt",
                "string join", "merge prompt", "提示词拼接", "拼接", "合并提示词",
            ],
            inputs=[
                io.String.Input(
                    "separator",
                    display_name="分隔符",
                    default=", ",
                    multiline=False,
                    tooltip="连接各段提示词的字符串，默认逗号加空格。",
                ),
                # 只有第一个提示词输入写进 schema，其余 02…10 由前端按需添加。
                # force_input：不生成文本框，只留一个连线槽。
                io.String.Input(
                    prompt_input_name(1),
                    display_name="提示词 01",
                    optional=True,
                    force_input=True,
                    tooltip="第 1 段提示词；连满当前输入端会自动补一个新空槽（最多 10 个）。",
                ),
            ],
            outputs=[
                io.String.Output(
                    "prompt",
                    display_name="提示词",
                    tooltip="拼接后的提示词。",
                ),
            ],
            accept_all_inputs=True,
        )

    @classmethod
    def execute(cls, separator=", ", prompt_01=None, **kwargs) -> io.NodeOutput:
        """按序拼接 prompt_01…prompt_10，跳过空值。

        未在 schema 声明的 ``prompt_02``…``prompt_10`` 由 accept_all_inputs 放行，
        原样进 kwargs；已声明的 ``prompt_01`` 走形参（未连接时是 None）。
        """
        values = dict(kwargs)
        if prompt_01 is not None:
            values[prompt_input_name(1)] = prompt_01

        prompts = []
        for i in range(1, MAX_PROMPT_INPUTS + 1):
            value = values.get(prompt_input_name(i))
            if not value:
                continue
            text = _to_string(value)
            if text:
                prompts.append(text)

        return io.NodeOutput(_to_string(separator).join(prompts))
