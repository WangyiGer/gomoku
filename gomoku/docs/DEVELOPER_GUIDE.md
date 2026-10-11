# 五子棋开发者指南

> 版本：1.0  
> 最后更新：2026-10-10

---

## 1. 开发环境搭建

### 1.1 系统要求

| 项目 | 要求 |
|------|------|
| 操作系统 | Windows 10/11 |
| Python | 3.8+ |
| Node.js | 18+（测试用） |
| 编辑器 | VS Code 推荐 |

### 1.2 环境配置

```bash
# 1. 克隆项目
git clone <repo-url>
cd gomoku

# 2. 启动本地代理
python gomoku_llm_server.py

# 3. 运行测试
node tests/run_all.js

# 4. 构建
python build.py
```

---

## 2. 项目结构

```
gomoku/
├── index.html          # 构建产物（单文件，禁止手改）
├── build.py            # 构建脚本
├── gomoku_llm_server.py # Python 代理
├── gomoku_games.db     # SQLite 对局库
├── src/                # 源码（唯一修改入口）
│   ├── template.html   # 页面骨架
│   ├── styles.css      # 样式
│   ├── core/           # 核心规则
│   ├── ai/             # AI 逻辑
│   ├── features/       # 功能模块
│   ├── ui/             # UI 组件
│   └── app/            # 应用入口
├── tests/              # 测试
├── docs/               # 文档
├── engine_*/           # 离线引擎
└── _backup/            # 历史基准（禁止改删）
```

---

## 3. 开发流程

### 3.1 代码修改

1. **只改 src/ 目录**，不要改 index.html
2. **改完必须 build**：python build.py
3. **改完必须测试**：node tests/run_all.js

### 3.2 构建流程

```bash
# 开发版
python build.py

# 压缩版
python build.py --minify
```

### 3.3 测试流程

```bash
# 全部测试
node tests/run_all.js

# 单测
node --test tests/unit/*.test.js

# 一致性测试
node tests/test_consistency.js

# 代理测试
python tests/test_llm_server.py
```

---

## 4. 架构说明

### 4.1 前端架构

```
┌─────────────────────────────────────┐
│            index.html                │
├─────────────────────────────────────┤
│  template.html (HTML 骨架)           │
│  styles.css (样式)                   │
│  core/ (核心规则)                    │
│  ai/ (AI 逻辑)                       │
│  features/ (功能模块)                │
│  ui/ (UI 组件)                       │
│  app/ (应用入口)                     │
└─────────────────────────────────────┘
```

### 4.2 AI 架构

```
┌─────────────────────────────────────┐
│            AI 系统                    │
├─────────────────────────────────────┤
│  Worker (本地 AI)                    │
│  ├── 威胁检测                        │
│  ├── 棋型评估                        │
│  ├── minimax + αβ 剪枝              │
│  └── VCF/VCT 算杀                    │
├─────────────────────────────────────┤
│  外部引擎 (离线)                     │
│  ├── rapfi / rapfi25                │
│  ├── figrid / yixin / yixin18       │
│  └── fusion (自研融合)              │
├─────────────────────────────────────┤
│  云端大模型 (在线)                   │
│  └── deepseek-v4-pro               │
└─────────────────────────────────────┘
```

### 4.3 数据存储

| 存储 | 用途 | 位置 |
|------|------|------|
| localStorage | 游戏记录、设置 | 浏览器 |
| SQLite | 对局存档、统计 | gomoku_games.db |
| llm_config.json | API 配置 | 根目录 |

---

## 5. 关键模块

### 5.1 core/rules.js

核心规则模块，包含：
- 胜负检测（checkWinAt）
- 禁手检测（isForbidden）
- 棋型评估（hasFourPat, hasLiveThreePat）
- 胜率计算（DIFF_CFG）

**注意**：此模块同时注入主线程和 Worker，修改需保持一致性。

### 5.2 ai/worker.js

AI Worker，包含：
- 威胁检测（_threatAt）
- 棋型评估（_patternScore）
- minimax 搜索（_minimax）
- VCF/VCT 算杀（_vcfSolve）

### 5.3 features/game.js

对局状态管理，包含：
- Game 对象（棋盘、历史、状态）
- placeStone（落子）
- undo（悔棋）
- endGame（终局）

### 5.4 features/progress.js

进度系统，包含：
- 段位计算
- 成就判定
- 棋力报告
- A/B 测试

---

## 6. 编码规范

### 6.1 命名规范

| 类型 | 规范 | 示例 |
|------|------|------|
| 变量 | camelCase | gameHistory |
| 函数 | camelCase | placeStone() |
| 常量 | UPPER_SNAKE_CASE | MAX_DEPTH |
| 类 | PascalCase | Game |
| 文件 | snake_case | game.js |

### 6.2 代码风格

- 使用 ES6+ 语法
- 不使用 TypeScript
- 不使用框架
- 注释使用中文
- 每行不超过 120 字符

### 6.3 禁止事项

- ❌ 不要修改 index.html（构建产物）
- ❌ 不要修改 _backup/ 目录
- ❌ 不要使用 npm 包（除测试外）
- ❌ 不要引入外部依赖
- ❌ 不要在 Worker 中访问 DOM

---

## 7. 调试技巧

### 7.1 浏览器调试

1. 打开 index.html
2. 按 F12 打开开发者工具
3. 查看 Console 错误
4. 使用 Network 面板调试 API

### 7.2 代理调试

```bash
# 查看代理日志
tail -f gomoku/server.log

# 测试接口
curl http://127.0.0.1:8766/health
```

### 7.3 Worker 调试

Worker 代码无法直接在浏览器调试，建议：
1. 使用 console.log 输出
2. 通过 postMessage 传递调试信息
3. 使用 Node.js 测试 Worker 逻辑

---

## 8. 性能优化

### 8.1 文件体积

| 版本 | 大小 | 说明 |
|------|------|------|
| 开发版 | ~500KB | index.html |
| 压缩版 | ~226KB | index.min.html |

### 8.2 优化策略

- Worker 代码去重
- CSS 清理
- 懒加载视图
- 缓存棋型评估

---

## 9. 常见问题

### Q: 修改代码后不生效？
A: 确认已运行 python build.py，检查 index.html 是否更新。

### Q: Worker 代码不一致？
A: 运行 node tests/test_consistency.js 检查一致性。

### Q: 测试失败？
A: 查看测试输出，定位具体失败项，优先修复核心规则测试。

### Q: 如何添加新功能？
A: 1. 在 src/ 对应模块添加代码 2. 运行 build.py 3. 运行测试 4. 更新文档。

---

## 10. 参考资料

- [架构文档](ARCHITECTURE.md)
- [路线图](ROADMAP.md)
- [评分标准](SCORING.md)
- [测试报告](TEST_REPORT_FULL_20261003.md)
- [部署指南](DEPLOYMENT.md)

---

**开发愉快！** 🎯
