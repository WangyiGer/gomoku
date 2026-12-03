# 第三方组件与许可说明

本项目原创部分（前端、Python 后端、构建链、测试体系、FusionEngine 自研引擎）的版权归 **WangyiGe** 所有，适用根目录 [LICENSE](LICENSE) 中的 MIT 许可。

以下第三方组件仅作为可选的本地离线引擎随包分发，通过 Gomocup / Piskvork 文本协议以独立子进程方式调用；本项目不修改、不链接其源代码，也不将其声称为原创实现。

## 随包分发的 Gomocup 引擎

| 引擎 | 目录 | 归属与说明 |
|---|---|---|
| Rapfi / Rapfi 2025 | `engine_rapfi/`、`engine_rapfi25/` | 作者 Haobin Duan（dbloo）。Rapfi 家族使用 NNUE 评估，Rapfi 2025 为 Gomocup 冠军引擎；其上游文档中致谢 Stockfish / Pikafish 的搜索框架思想。 |
| Yixin 2018 / 弈心 2018 | `engine_yixin/` | 作者孙锴（Kai Sun）。2012–2017 年 Gomocup 六连冠引擎。 |
| FIGRID | `engine_figrid/` | 作者信息以引擎上游发布页为准。NNUE α-β 引擎。 |
| FusionEngine | `scripts/fusionlib/` | 本项目自研，不是第三方组件；纯 Python 标准库实现，运行时只跑本库，不启动外部引擎。 |

> 当前 `engine_*/` 目录用于本地运行，未附完整许可文本。使用、再分发或商用前，请以各引擎官方发布页或原始压缩包内的 LICENSE / README 为准。

## 算法思想参考

项目在公开资料与公开算法思想的基础上独立实现，未复制上述引擎或以下项目的源代码：

- AlphaZero 的对称数据增强思路（8 种棋盘对称变换）。
- Stockfish / Pikafish 公开的 killer、history、PVS、置换表等搜索技巧。
- Gomocup 官方协议文档与公开对局数据。

这些参考只影响算法设计，不改变本项目原创代码的版权归属。
