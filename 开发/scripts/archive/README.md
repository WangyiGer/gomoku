# scripts/archive

历史一次性工具与输出，**不参与构建、发版、E2E 或任何门禁**。

| 文件 | 说明 |
|---|---|
| `collect_human_games.py` | 早期真人对局收集脚本（交互式，已不再维护；当前训练数据走 `tests/` 与 `selfplay.py`） |
| `tuning/tune_output.txt` | 2026-10 参数调优一次性输出 |
| `tuning/tune_v2.txt` | 2026-10 参数调优一次性输出 |

需要恢复使用时，先确认它依赖的接口/文件仍然存在；不要直接把它重新接进 `release.bat`。
