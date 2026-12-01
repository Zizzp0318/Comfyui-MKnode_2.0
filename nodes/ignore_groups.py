"""MK 禁用（忽略）青春版 V2（纯 V3 节点）

迁移自 GoohaiTools-comfyui 的「忽略多组 孤海」（``nodes/忽略多组.py`` +
``web/js/nodes pass.js``，节点 id ``忽略多组孤海``）。

节点本身没有输入输出，只是给前端一个挂载点：真正的面板由 ``web/ignore_groups.js``
画在节点上 —— 每个编组一个 ComfyUI 原生开关，顶部一个「设置」按钮，
把整组节点切到「启用 / 绕过(Bypass) / 禁用(Mute)」。

分组扫描与状态判定在 ``web/mk_ignore_groups_core.js``（纯函数）。

为什么能改成纯 V3
------------------
源插件用的是 V1，理由写在它自己的 docstring 里：「纯 UI 节点，没有 schema 可声明，
V3 的 io.Schema 只能写成空壳，反而多一层包装」。

其实空壳就是正确的表达：``io.Schema(inputs=[], outputs=[], is_output_node=True)``
＋ ``execute`` 返回 ``io.NodeOutput()``。``is_output_node=True`` 保证它一定会被执行
（不被任何下游引用也不会被剪掉），零输出在 ``get_output_from_returns`` 里走
``output = []`` 分支，不会出问题。这样包内就不必为它保留 V1 写法，
``comfy_entrypoint`` 可以统一注册全部节点。
"""

from comfy_api.latest import io


class MKIgnoreGroupsYouth(io.ComfyNode):
    """MK 禁用（忽略）青春版 V2 — 通过开关控制工作流中各编组的禁用/绕过状态"""

    @classmethod
    def define_schema(cls) -> io.Schema:
        return io.Schema(
            node_id="MK_IgnoreGroupsYouthV2",
            display_name="MK 禁用（忽略）青春版 V2",
            category="MK节点",
            description="把当前画布的所有编组列成开关，一键切换整组「启用 / 绕过 / 禁用」。"
                        "每组一个 ComfyUI 原生开关，紧凑不占地方。",
            search_aliases=[
                "ignore groups", "group switch", "bypass group", "mute group",
                "禁用分组", "忽略分组", "编组开关", "多组开关", "青春版",
            ],
            inputs=[],
            outputs=[],
            is_output_node=True,
        )

    @classmethod
    def execute(cls) -> io.NodeOutput:
        # 纯 UI 节点：不做任何事，只保证自己被排进执行队列（前端靠轮询同步状态）
        return io.NodeOutput()
