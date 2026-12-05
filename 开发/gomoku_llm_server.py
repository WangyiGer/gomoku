# -*- coding: utf-8 -*-
"""
gomoku_llm_server.py — 五子棋大模型本地代理（OpenAI 兼容接口，玩家自配服务）
============================================================
Author: WangyiGer
Project: 五子棋 AI（从零实现）

作用：给 gomoku/index.html 的「大模型」难度档与 AI 复盘点评提供本地转发服务，
      解决浏览器跨域（CORS）与 API Key 泄露问题。

协议（与前端 index.html 完全兼容，v2 增强）：
  GET  /health           → {"ok": true, "model": "...", "key_ready": true|false,
                            "api_ok": null}
  GET  /health?probe=1   → 真实连通性探测，返回 {"api_ok": true|false, "err": "..."}
  POST /ask              → 入参 {"moves": [[r,c],...] | [{r,c},...], "with_think": bool}
                           → 成功 {"ok": true, "move": {"r":..,"c":..}, "think": "..."}
                           → 失败 {"ok": false, "err": "..."}（重试仍失败）
  POST /review           → 入参 {"history":[{r,c,color}...],"me":1|2,"isWin":bool,"diff":"..."}
                         → 返回 {"ok": true, "text": "专业复盘点评"}
  POST /save_game        → 入参 {"moves":[[r,c,color]...],"win_probs":[...],"black_ai":"dsp|eng|local",
                           "white_ai":"...","result":"win|lose|draw","winner":1|2|0,
                           "timeout_ms":int,"meta":{}} → {"ok":true,"id":N}（SQLite 存一局）
  POST /list_games       → 入参 {"limit":20,"offset":0} → {"ok":true,"list":[对局摘要...]}
  POST /get_game         → 入参 {"id":N} → {"ok":true,"game":{完整对局含 moves/win_probs}}
  POST /export_games     → 入参 {"format":"jsonl|csv","source":"ai|dsp|engine|local|player",
                           "trace_source":"any|worker|line-eval|none","limit":500,
                           "weights":{"dsp":4,"engine":3,"local":2,"player":0}?}
                           → 训练样本导出；weights 仅在 source=ai 时启用，
                             按来源权重平滑轮询采样；记录带 trace_source
  GET  /config           → {"ok":true,"base_url","model","timeout","key_ready","key_masked"}
                           （永不返回明文 Key；供设置面板回填）
  POST /config           → 入参 {"base_url","model","api_key"?,"timeout"?}
                           → 校验后写 llm_config.local.json 并热更新内存（无需重启）
                           → 非法输入 400 + 中文错误；api_key 留空 = 不修改
  POST /config_test      → 用当前配置发一条最小 chat（8s 超时）测试连通性
                           → {"ok":true,"reply","base_url","model","ms"} 或 {"ok":false,"err","code"}
  POST /selfplay/start   → 入参 {"black_ai":"rapfi","white_ai":"yixin18","games":10,
                           "timeout_ms":2000,"forbid":0,"save_games":0,"trace":"none"}
                           → 创建后台引擎自对弈任务（save_games=1 时落库并生成 line-eval）
  POST /selfplay/jobs    → 入参 {"limit":20} → {"ok":true,"list":[...]}
  POST /selfplay/job     → 入参 {"id":N} → {"ok":true,"job":{...}}
  POST /selfplay/cancel  → 入参 {"id":N} → 取消 queued/running 任务
                           （只支持离线引擎；line-eval 不是 Worker 深搜轨迹）
  POST /winprob          → 入参 {"moves":[[r,c]...],"me":1|2}
                           → {"ok":true,"probs":[...],"source":"line-eval"}
                           （rules.js winProbRaw 的 Python 同口径移植，轻量非深搜）

配置来源（P2i：玩家自配，无环境变量覆盖、无内置服务商默认）：
  1. llm_config.local.json —— 设置面板保存（唯一可写配置，优先级最高）
  2. llm_config.json      —— 分发包/首次启动的初始配置（make_dist 由 example 模板生成）
  两者都没有时 base_url / model / api_key 均为空，页面显示「未配置」，由玩家在面板填写。
  设置面板保存后写入 local 并热更新内存，立即生效（无需重启）。

依赖：Python 3.8+，标准库即可（urllib），无需 pip 安装。
启动：python gomoku_llm_server.py，或双击 五子棋.bat
"""
import json
import math
import os
import queue
import sqlite3
import re
import socket
import subprocess
import sys
import threading
import time
import csv
import io
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# ---------- 配置 ----------
# 分发(exe)/源码(.py)两种定位：
#   - 源码运行（.py）：BASE_DIR = 本文件所在目录（gomoku/）；最外层设置文件优先。
#   - PyInstaller 冻结(exe)运行：BASE_DIR = exe 所在目录（分发根），引擎/配置/数据库/前端与其同级。
if getattr(sys, "frozen", False):
    BASE_DIR = os.path.dirname(os.path.abspath(sys.executable))
    OUTER_PROMPTS = os.path.join(BASE_DIR, "llm_prompts.json")
else:
    BASE_DIR = os.path.dirname(os.path.abspath(__file__))
    OUTER_PROMPTS = os.path.join(os.path.dirname(BASE_DIR), "llm_prompts.json")
CONFIG_FILE = os.path.join(BASE_DIR, "llm_config.json")     # 分发包/首次启动初始配置
LOCAL_CONFIG = os.path.join(BASE_DIR, "llm_config.local.json")  # 设置面板保存（玩家唯一配置）
# example 只作打包模板与文档示例，运行时不读（P2i）
EXAMPLE_CONFIG = os.path.join(BASE_DIR, "llm_config.example.json")
DB_PATH = os.path.join(BASE_DIR, "gomoku_games.db")   # SQLite 对局数据库（AI 对战/对局存档）
DB_LOCK = threading.Lock()                            # SQLite 写串行化


def _db_connect():
    """统一的 SQLite 连接：等待写锁最多 5s，避免并发请求偶发 database is locked。
    WAL 由 db_init() 一次性切换；这里只设置连接级参数，不改变已有数据库内容。"""
    conn = sqlite3.connect(DB_PATH, timeout=5.0)
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA synchronous=NORMAL")
    return conn
HOST = "127.0.0.1"
# P2h 模型自定义配置：Base URL 可在设置面板填写（存 llm_config.local.json），
# 归一化后不含 /chat/completions 后缀；真正请求时再拼 chat_url()。
CFG_LOCK = threading.RLock()   # /config 热更新与 llm_chat 读取的互斥锁（防半更新状态）
MAX_TOKENS = 512
MOVE_TOKENS = 512   # 走子输出：含 move + 2-3 个候选点 + 推演，需更大空间
MAX_RETRY = 3            # 429/5xx 时的额外重试次数（共 MAX_RETRY+1 次尝试）
RETRY_BASE_DELAY = 1.0   # 退避起始秒数（1s, 2s, 4s ...）
LLM_LOCK = threading.Lock()   # LLM 请求串行化：避免并发请求触发接口限流
PROBE_CACHE = {"time": 0.0, "ok": False, "err": ""}
PROBE_TTL = 30

SIZE = 15
EMPTY, BLACK, WHITE = 0, 1, 2
LABELS = "ABCDEFGHIJKLMNO"


_LOG_FH = None
_LOG_DIR = os.path.join(BASE_DIR, "logs")
_LOG_PATH = os.path.join(_LOG_DIR, "proxy.log")
_LOG_LIMIT = 2 * 1024 * 1024          # 日志超过 2MB 轮转（AI 对战批量会大量写日志）

def _rotate_log():
    """日志轮转：proxy.log → proxy.log.1（覆盖旧的），避免无限增长"""
    global _LOG_FH
    try:
        if _LOG_FH is not None:
            _LOG_FH.close()
            _LOG_FH = None
        if os.path.exists(_LOG_PATH):
            os.replace(_LOG_PATH, _LOG_PATH + ".1")
    except Exception:
        pass
    try:
        _LOG_FH = open(_LOG_PATH, "a", encoding="utf-8")
    except Exception:
        _LOG_FH = None


def log(msg):
    """写控制台 + 日志文件（pythonw 后台无控制台时也能留痕）。
    文件句柄模块级复用（不每次 open/close），超 2MB 自动轮转。"""
    line = "[gomoku-llm] " + str(msg)
    try:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()
    except Exception:
        pass
    try:
        global _LOG_FH
        if _LOG_FH is None:
            os.makedirs(_LOG_DIR, exist_ok=True)
            _LOG_FH = open(_LOG_PATH, "a", encoding="utf-8")
        _LOG_FH.write(line + "\n")
        _LOG_FH.flush()
        if _LOG_FH.tell() > _LOG_LIMIT:
            _rotate_log()
    except Exception:
        pass


# ---------- 运行生命周期自清理 ----------
# 页面计数 + 心跳：页面全部关闭 5s 后清理所有引擎进程并退出代理（含引擎等所有子进程）。
# 多标签/刷新安全：/hello +1、/bye -1，刷新时新页面 load 的 /hello 会在 5s 窗口内补上。
_pages = 0
_pages_lock = threading.Lock()
_last_seen = time.time()       # 任意请求刷新（心跳/调用）
_started_at = time.time()      # 启动时刻：启动后 STARTUP_GRACE 秒内即使无页面也不自杀
_last_bye = time.time()               # 最近一次页面数归零时刻（初始化为启动时刻，避免启动即自杀）
_shutdown_started = False
PAGE_BYE_GRACE = 300          # 页面全关后保留 5 分钟再退出（原 5s 太激进，用户切窗口/刷新后再开就连接不上）
STARTUP_GRACE = 15             # 启动宽限期：刚启动无页面接入时不自杀，等用户打开页面             # 页面全关后的宽限期（秒）
# 有页面登记（pages>0）但长时间无任何请求时的「页面崩溃」兜底超时。
# 不能设太短：浏览器对后台标签页会激进节流 setInterval（后台约 5 分钟后定时器最低
# 降到约 1 次/5 分钟），系统休眠/睡眠时定时器更是完全冻结。若此处只有几十秒，用户
# 切到别的窗口办事、看视频或电脑休眠片刻，代理就会误判页面崩溃而自杀，回到页面时
# 表现为「引擎连不上 / 对局存档失败」。正常关闭页面由 /bye→pages=0→PAGE_BYE_GRACE
# 在 5 分钟内释放内存；这里的 1800s 仅兜底「页面真崩溃 / 长时间挂起且没发 /bye」，
# 不影响正常关页面的内存释放。
HEARTBEAT_TIMEOUT = 1800       # 有页面但无请求的崩溃兜底超时（秒）= 30 分钟
GUARD_INTERVAL = 5
# 离线脚本 / 对弈台 / 蒸馏保活开关：设置环境变量 GOMOKU_KEEP_ALIVE=1 时，代理不因
# “无浏览器页面 / 心跳超时”自退出，供 engine_match、distill_openings 等 headless 长任务使用。
# 桌面启动的 bat 不设置此变量，仍保持“页面全关即清理引擎并退出、不常驻占内存”的行为。
KEEP_ALIVE = os.environ.get("GOMOKU_KEEP_ALIVE", "").strip() in ("1", "true", "TRUE", "yes")


def _touch():
    global _last_seen
    _last_seen = time.time()


def _kill_all_engines():
    """终止所有引擎子进程（_drop_engine 走 _kill：terminate → wait → taskkill 进程树）。
    无需全局锁：遍历的是不可变快照，_drop_engine 内部自行持结构锁摘除。"""
    for k in list(_engine_singletons):
        try:
            _drop_engine(k)
        except Exception:
            pass


def _shutdown_all(reason):
    """清理全部引擎并退出代理（幂等，仅一次）。"""
    global _shutdown_started
    if _shutdown_started:
        return
    _shutdown_started = True
    log("运行已关闭，清理所有引擎与代理进程：%s" % reason)
    try:
        _kill_all_engines()
    except Exception:
        pass
    try:
        os._exit(0)
    except Exception:
        pass


def _guard():
    """守护线程：页面全关（宽限 5s）或心跳超时 → 自清理退出。"""
    while True:
        time.sleep(GUARD_INTERVAL)
        try:
            with _pages_lock:
                pages = _pages
            now = time.time()
            # 后台自对弈任务在跑时，页面全关也不退出；任务结束后的下一个周期再按原规则清理。
            active_jobs = 0
            if "db_selfplay_active_count" in globals():
                try:
                    active_jobs = db_selfplay_active_count()
                except Exception:
                    active_jobs = 0
            if not KEEP_ALIVE and active_jobs > 0:
                continue
            # 启动宽限期内：即使无页面接入也不自杀（等用户打开页面）
            # KEEP_ALIVE（离线脚本）时两种自退出都跳过，由操作者手动结束进程。
            if (not KEEP_ALIVE and pages <= 0
                    and (now - _started_at > STARTUP_GRACE)
                    and (now - _last_bye > PAGE_BYE_GRACE)):
                _shutdown_all("页面全部关闭")
            elif not KEEP_ALIVE and pages > 0 and now - _last_seen > HEARTBEAT_TIMEOUT:
                _shutdown_all("页面心跳超时（可能已崩溃/强制关闭）")
        except Exception:
            pass


def _check_single_instance():
    """单实例检测：端口已被另一个健康代理占用时，本次启动直接退出（避免重复进程/端口冲突）。"""
    import urllib.request
    found = False
    try:
        r = urllib.request.urlopen("http://127.0.0.1:%d/health" % PORT, timeout=2)
        data = json.loads(r.read().decode("utf-8"))
        found = bool(data.get("ok"))
    except Exception:
        pass  # 端口未被健康代理占用，继续启动
    if found:
        try:
            log("检测到已有代理实例在运行（端口 %d），本次启动退出（单实例）。" % PORT)
        except Exception:
            pass
        os._exit(0)


def _atexit_cleanup():
    try:
        _kill_all_engines()
    except Exception:
        pass


def db_init():
    """初始化 SQLite 对局数据库（建表；旧库自动补 forbid 列）。"""
    try:
        conn = _db_connect()
        conn.execute("""
            CREATE TABLE IF NOT EXISTS games(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts INTEGER,
                black_ai TEXT, white_ai TEXT,
                timeout_ms INTEGER,
                prompt_version TEXT,
                result TEXT, winner INTEGER, total INTEGER,
                forbid INTEGER DEFAULT 0,
                moves TEXT, win_probs TEXT, meta TEXT
            )
        """)
        # 旧库升级：无 forbid 列则补列
        cols = [r[1] for r in conn.execute("PRAGMA table_info(games)").fetchall()]
        if "forbid" not in cols:
            conn.execute("ALTER TABLE games ADD COLUMN forbid INTEGER DEFAULT 0")
        # 旧库升级：prompt_version（A/B 聚合按此分组）
        if "prompt_version" not in cols:
            conn.execute("ALTER TABLE games ADD COLUMN prompt_version TEXT")
        # 旧库升级：moves_hash（去重键）与 deleted（软删除/污染标记）
        if "moves_hash" not in cols:
            conn.execute("ALTER TABLE games ADD COLUMN moves_hash TEXT")
        if "deleted" not in cols:
            conn.execute("ALTER TABLE games ADD COLUMN deleted INTEGER DEFAULT 0")
        # 旧库升级：user_id（本机存档标识，默认 local；为将来云端账户/多端同步预留）
        if "user_id" not in cols:
            conn.execute("ALTER TABLE games ADD COLUMN user_id TEXT DEFAULT 'local'")
        # 查询索引：列表按 deleted+id 倒序；保存去重按 moves_hash+deleted。
        # 旧库只有 324 行时影响不大，但批量自对弈/长期使用会线性变慢。
        conn.execute("CREATE INDEX IF NOT EXISTS idx_games_moves_hash"
                     " ON games(moves_hash, deleted)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_games_deleted_id"
                     " ON games(deleted, id DESC)")
        # 后台自对弈任务：队列状态持久化，页面关闭/进程重启后可查历史；
        # 进程重启不会恢复正在跑的局，启动时把残留 queued/running 标成 failed。
        conn.execute("""
            CREATE TABLE IF NOT EXISTS selfplay_jobs(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at INTEGER NOT NULL,
                started_at INTEGER,
                finished_at INTEGER,
                status TEXT NOT NULL,
                black_ai TEXT NOT NULL,
                white_ai TEXT NOT NULL,
                games INTEGER NOT NULL,
                timeout_ms INTEGER NOT NULL,
                forbid INTEGER NOT NULL DEFAULT 0,
                done INTEGER NOT NULL DEFAULT 0,
                total INTEGER NOT NULL,
                result_json TEXT,
                error TEXT,
                options_json TEXT
            )
        """)
        job_cols = [r[1] for r in conn.execute("PRAGMA table_info(selfplay_jobs)").fetchall()]
        if "options_json" not in job_cols:
            conn.execute("ALTER TABLE selfplay_jobs ADD COLUMN options_json TEXT")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_selfplay_jobs_status_id"
                     " ON selfplay_jobs(status, id DESC)")
        conn.execute(
            "UPDATE selfplay_jobs SET status='failed', finished_at=?,"
            " error='server restarted before job finished'"
            " WHERE status IN ('queued','running')",
            (int(time.time() * 1000),),
        )
        # WAL：读请求不阻塞写入（列表/统计与后台落库并发时更稳），失败不阻断初始化。
        # 注意：PRAGMA journal_mode=WAL 不能在未提交事务里执行；上面的 UPDATE 必须先 commit。
        conn.commit()
        try:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA optimize")
        except Exception:
            pass
        conn.commit()
        conn.close()
        return True
    except Exception as e:
        log("数据库初始化失败: %s" % e)
        return False

def moves_hash(moves):
    """对局去重键：完整落子序列（含黑白颜色）的 MD5。
    本地算法/离线引擎都是确定性决策——同局面必走同手，
    批量对局若不去重会整局重复入库（实测 42 局仅 7 个唯一对局）。"""
    import hashlib
    try:
        norm = [[int(m[0]), int(m[1]), int(m[2])] for m in moves]
    except Exception:
        return None
    return hashlib.md5(
        json.dumps(norm, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ).hexdigest()

def prompt_version():
    """当前生效的走子提示词版本（llm_prompts.json 的 version 字段，缺省为内置模板版本）。"""
    try:
        prompts = get_prompts()
        if isinstance(prompts, dict) and prompts.get("version"):
            return str(prompts["version"])
    except Exception:
        pass
    return "builtin-v3-rational"

def db_save_game(rec):
    """存一局完整对局记录到 SQLite；rec: dict（moves 为 [[r,c,color],...]）。
    去重：与已存对局落子序列完全一致时跳过插入，返回 (None, existing_id, True)。"""
    mh = moves_hash(rec.get("moves") or [])
    # meta 兼容 dict（HTTP body 经 JSON 解析后）与已是 JSON 文本两种形态，避免对字符串二次编码
    _meta_raw = rec.get("meta")
    _meta_json = _meta_raw if isinstance(_meta_raw, str) else json.dumps(_meta_raw or {}, ensure_ascii=False)
    with DB_LOCK:
        conn = _db_connect()
        try:
            if mh:
                dup = conn.execute(
                    "SELECT id FROM games WHERE moves_hash=? AND deleted=0 ORDER BY id LIMIT 1",
                    (mh,),
                ).fetchone()
                if dup:
                    return None, dup[0], True
            conn.execute(
                "INSERT INTO games(ts, black_ai, white_ai, timeout_ms, prompt_version,"
                " result, winner, total, forbid, moves, win_probs, meta, moves_hash, deleted, user_id)"
                " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)",
                (
                    int(rec.get("ts") or time.time() * 1000),
                    str(rec.get("black_ai") or ""),
                    str(rec.get("white_ai") or ""),
                    int(rec.get("timeout_ms") or 0),
                    str(rec.get("prompt_version") or prompt_version()),
                    str(rec.get("result") or "draw"),
                    int(rec.get("winner") or 0),
                    int(rec.get("total") or len(rec.get("moves") or [])),
                    int(rec.get("forbid") or 0),
                    json.dumps(rec.get("moves") or [], ensure_ascii=False),
                    json.dumps(rec.get("win_probs") or [], ensure_ascii=False),
                    _meta_json,
                    mh,
                    str(rec.get("user_id") or "local"),
                ),
            )
            conn.commit()
            gid = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
            return gid, None, False
        finally:
            conn.close()


# ---------- 后台自对弈任务：SQLite 持久化 ----------
SELFPLAY_MAX_GAMES = 81          # 中心 9×9 共 81 个不同首手，保证批量样本不重复
SELFPLAY_MIN_TIMEOUT = 100
SELFPLAY_MAX_TIMEOUT = 300000


def _selfplay_job_dict(row):
    """把 selfplay_jobs 行转成 API 结构；result 为 JSON 文本时自动解码。"""
    if not row:
        return None
    result = None
    if row[12]:
        try:
            result = json.loads(row[12])
        except Exception:
            result = {"raw": row[12]}
    options = {"save_games": False, "trace": "none"}
    if row[14]:
        try:
            raw_opts = json.loads(row[14])
            if isinstance(raw_opts, dict):
                options.update(raw_opts)
        except Exception:
            pass
    return {
        "id": row[0],
        "created_at": row[1],
        "started_at": row[2],
        "finished_at": row[3],
        "status": row[4],
        "black_ai": row[5],
        "white_ai": row[6],
        "games": row[7],
        "timeout_ms": row[8],
        "forbid": bool(row[9]),
        "done": row[10],
        "total": row[11],
        "progress": {"done": row[10], "total": row[11]},
        "result": result,
        "error": row[13],
        "options": options,
    }


def db_create_selfplay_job(cfg):
    """新建 queued 任务；返回完整 job 字典。"""
    now = int(time.time() * 1000)
    options = {"save_games": bool(cfg.get("save_games")),
               "trace": str(cfg.get("trace") or "none")}
    with DB_LOCK:
        conn = _db_connect()
        try:
            cur = conn.execute(
                "INSERT INTO selfplay_jobs(created_at,status,black_ai,white_ai,games,"
                "timeout_ms,forbid,done,total,options_json) VALUES(?,?,?,?,?,?,?,0,?,?)",
                (now, "queued", cfg["black_ai"], cfg["white_ai"], cfg["games"],
                 cfg["timeout_ms"], cfg["forbid"], cfg["games"],
                 json.dumps(options, ensure_ascii=False)),
            )
            conn.commit()
            job_id = cur.lastrowid
        finally:
            conn.close()
    return db_get_selfplay_job(job_id)


def db_get_selfplay_job(job_id):
    conn = _db_connect()
    try:
        row = conn.execute(
            "SELECT id,created_at,started_at,finished_at,status,black_ai,white_ai,"
            "games,timeout_ms,forbid,done,total,result_json,error,options_json"
            " FROM selfplay_jobs WHERE id=?",
            (int(job_id),),
        ).fetchone()
        return _selfplay_job_dict(row)
    finally:
        conn.close()


def db_list_selfplay_jobs(limit=20):
    try:
        limit = max(1, min(100, int(limit)))
    except Exception:
        limit = 20
    conn = _db_connect()
    try:
        rows = conn.execute(
            "SELECT id,created_at,started_at,finished_at,status,black_ai,white_ai,"
            "games,timeout_ms,forbid,done,total,result_json,error,options_json"
            " FROM selfplay_jobs ORDER BY id DESC LIMIT ?",
            (limit,),
        ).fetchall()
        return [_selfplay_job_dict(r) for r in rows]
    finally:
        conn.close()


def db_update_selfplay_job(job_id, **fields):
    """只允许白名单字段，避免把 API 参数拼进 SQL。"""
    allowed = {"status", "started_at", "finished_at", "done", "result_json", "error"}
    sets, vals = [], []
    for k, v in fields.items():
        if k not in allowed:
            continue
        sets.append("%s=?" % k)
        vals.append(v)
    if not sets:
        return db_get_selfplay_job(job_id)
    vals.append(int(job_id))
    with DB_LOCK:
        conn = _db_connect()
        try:
            conn.execute("UPDATE selfplay_jobs SET " + ", ".join(sets) + " WHERE id=?", vals)
            conn.commit()
        finally:
            conn.close()
    return db_get_selfplay_job(job_id)


def db_selfplay_active_count():
    """queued/running 任务数；供代理空闲自退出判断，避免后台任务被页面关闭杀掉。"""
    conn = _db_connect()
    try:
        row = conn.execute(
            "SELECT COUNT(*) FROM selfplay_jobs WHERE status IN ('queued','running')"
        ).fetchone()
        return int(row[0] or 0)
    finally:
        conn.close()


def db_list_games(limit=20, offset=0):
    """列出对局摘要（不含 moves/win_probs 大字段；过滤已删除/污染标记数据）。"""
    conn = _db_connect()
    try:
        rows = conn.execute(
            "SELECT id, ts, black_ai, white_ai, timeout_ms, prompt_version, result, winner, total, forbid"
            " FROM games WHERE deleted=0 ORDER BY id DESC LIMIT ? OFFSET ?", (limit, offset)
        ).fetchall()
        return [
            {
                "id": r[0], "ts": r[1], "black_ai": r[2], "white_ai": r[3],
                "timeout_ms": r[4], "prompt_version": r[5],
                "result": r[6], "winner": r[7], "total": r[8],
                "forbid": r[9],
            }
            for r in rows
        ]
    finally:
        conn.close()

def db_get_game(gid):
    """取一局完整记录（含 moves/win_probs）。"""
    conn = _db_connect()
    try:
        r = conn.execute(
            "SELECT id, ts, black_ai, white_ai, timeout_ms, prompt_version, result, winner, total, forbid, moves, win_probs, meta"
            " FROM games WHERE id=?", (gid,)
        ).fetchone()
        if not r:
            return None
        def _load(s):
            try:
                return json.loads(s) if s else []
            except Exception:
                return []
        return {
            "id": r[0], "ts": r[1], "black_ai": r[2], "white_ai": r[3],
            "timeout_ms": r[4], "prompt_version": r[5],
            "result": r[6], "winner": r[7], "total": r[8],
            "forbid": r[9],
            "moves": _load(r[10]), "win_probs": _load(r[11]),
            "meta": _load(r[12]) if r[12] else {},
        }
    finally:
        conn.close()


def _game_source(black_ai, white_ai):
    """训练样本来源分类：player / dsp / local / engine。
    只要一方是 dsp 就归 dsp（便于提示词 A/B 与蒸馏采样）；双方 local 才是 local。"""
    if black_ai == "player" or white_ai == "player":
        return "player"
    if black_ai == "dsp" or white_ai == "dsp":
        return "dsp"
    if black_ai == "local" and white_ai == "local":
        return "local"
    return "engine"


def _json_list(raw):
    try:
        v = json.loads(raw) if raw else []
        return v if isinstance(v, list) else []
    except Exception:
        return []


def _game_meta(meta_raw):
    """把 games.meta 的 JSON 文本安全解析成 dict；坏数据按空对象处理。"""
    try:
        meta = json.loads(meta_raw) if meta_raw else {}
        return meta if isinstance(meta, dict) else {}
    except Exception:
        return {}


def _trace_source(meta):
    """样本胜率轨迹来源：worker（旧数据/缺省）、line-eval、none；未知值按 worker 兼容。"""
    if not isinstance(meta, dict):
        return "worker"
    src = str(meta.get("win_probs_source") or "worker").strip().lower()
    return src if src in ("worker", "line-eval", "none") else "worker"


def _game_opening(meta_raw, moves_raw):
    """样本开局：优先 meta.opening（批量对局写入），否则取首手坐标。"""
    try:
        meta = json.loads(meta_raw) if meta_raw else {}
        op = meta.get("opening") if isinstance(meta, dict) else None
        if isinstance(op, (list, tuple)) and len(op) >= 2:
            return [int(op[0]), int(op[1])]
    except Exception:
        pass
    mv = _json_list(moves_raw)
    if mv and isinstance(mv[0], (list, tuple)) and len(mv[0]) >= 2:
        return [int(mv[0][0]), int(mv[0][1])]
    return None


def db_dataset_stats():
    """训练实验室数据概览：样本来源、开局覆盖、胜率轨迹完整度、提示词版本。
    只统计未删除对局；AI 样本排除 player 局，玩家局单独计数。"""
    conn = _db_connect()
    try:
        rows = conn.execute(
            "SELECT black_ai, white_ai, winner, total, forbid, prompt_version, meta, moves, win_probs"
            " FROM games WHERE deleted=0 ORDER BY id DESC"
        ).fetchall()
        by_source = {"dsp": 0, "engine": 0, "local": 0, "player": 0}
        total = 0
        sum_moves = 0
        probs_complete = 0
        line_complete = 0
        by_trace = {"worker": 0, "line-eval": 0, "none": 0}
        by_trace_detail = {
            key: {"n": 0, "sum_moves": 0, "complete": 0, "openings": set(),
                  "black": 0, "white": 0, "draw": 0}
            for key in ("worker", "line-eval", "none")
        }
        openings = {}
        by_prompt = {}
        for black_ai, white_ai, winner, total_m, forbid, prompt_ver, meta_raw, moves_raw, probs_raw in rows:
            src = _game_source(black_ai or "", white_ai or "")
            by_source[src] = by_source.get(src, 0) + 1
            if src == "player":
                continue
            total += 1
            total_m = int(total_m or 0)
            sum_moves += total_m
            try:
                meta = json.loads(meta_raw) if meta_raw else {}
            except Exception:
                meta = {}
            if not isinstance(meta, dict):
                meta = {}
            trace_src = _trace_source(meta)
            by_trace[trace_src] += 1
            td = by_trace_detail[trace_src]
            td["n"] += 1
            td["sum_moves"] += total_m
            if winner == 1:
                td["black"] += 1
            elif winner == 2:
                td["white"] += 1
            else:
                td["draw"] += 1
            probs = _json_list(probs_raw)
            complete = len(probs) >= max(0, total_m - 1)
            if complete:
                td["complete"] += 1
                if trace_src == "line-eval":
                    line_complete += 1
                else:
                    probs_complete += 1
            op = _game_opening(meta_raw, moves_raw)
            if op:
                key = "%d,%d" % (op[0], op[1])
                td["openings"].add(key)
                item = openings.setdefault(key, {
                    "r": op[0], "c": op[1], "n": 0, "black": 0, "white": 0, "draw": 0,
                })
                item["n"] += 1
                if winner == 1:
                    item["black"] += 1
                elif winner == 2:
                    item["white"] += 1
                else:
                    item["draw"] += 1
            if src == "dsp":
                pv = str(prompt_ver or "未标注")
                p = by_prompt.setdefault(pv, {"version": pv, "n": 0, "wins": 0, "losses": 0, "draws": 0})
                p["n"] += 1
                dsp_color = 1 if black_ai == "dsp" else 2
                if winner == dsp_color:
                    p["wins"] += 1
                elif winner == 0:
                    p["draws"] += 1
                else:
                    p["losses"] += 1
        opening_list = sorted(openings.values(), key=lambda x: (-x["n"], x["r"], x["c"]))
        prompt_list = []
        for p in by_prompt.values():
            n = p["n"]
            prompt_list.append({
                "version": p["version"], "n": n,
                "wins": p["wins"], "losses": p["losses"], "draws": p["draws"],
                "score_rate": round((p["wins"] + p["draws"] * 0.5) / n, 3) if n else 0,
            })
        prompt_list.sort(key=lambda x: (-x["n"], x["version"]))
        trace_detail = {}
        for key in ("worker", "line-eval", "none"):
            td = by_trace_detail[key]
            n = td["n"]
            trace_detail[key] = {
                "n": n,
                "avg_moves": round(td["sum_moves"] / n, 1) if n else 0,
                "complete": td["complete"],
                "complete_rate": round(td["complete"] / n, 3) if n else 0,
                "openings": len(td["openings"]),
                "black_wins": td["black"],
                "white_wins": td["white"],
                "draws": td["draw"],
            }
        return {
            "total": total,
            "by_source": by_source,
            "avg_moves": round(sum_moves / total, 1) if total else 0,
            "win_probs_complete": probs_complete,
            "win_probs_rate": round(probs_complete / total, 3) if total else 0,
            "line_eval_complete": line_complete,
            "line_eval_rate": round(line_complete / total, 3) if total else 0,
            "by_trace_source": by_trace,
            "by_trace_detail": trace_detail,
            "opening": {
                "covered": len(openings),
                "total": 81,
                "top": opening_list[:12],
            },
            "by_prompt": prompt_list,
        }
    finally:
        conn.close()


TRAIN_SOURCE_ORDER = ("dsp", "engine", "local", "player")
_TRAIN_AI_SOURCES = ("dsp", "engine", "local")


def parse_export_weights(raw, source="ai"):
    """解析训练导出权重。None=不启用；否则返回四来源的浮点权重。
    权重是相对值，不要求总和为 100；source=ai 时 player 权重会被忽略，
    但至少要有 dsp/engine/local 之一大于 0。"""
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise InputError("weights 必须是对象，如 {\"dsp\":4,\"engine\":2,\"local\":1}",
                         "bad_weights")
    unknown = [str(k) for k in raw.keys() if str(k) not in TRAIN_SOURCE_ORDER]
    if unknown:
        raise InputError("weights 含未知来源：%s" % ", ".join(sorted(unknown)), "bad_weights")
    weights = {key: 0.0 for key in TRAIN_SOURCE_ORDER}
    for key in TRAIN_SOURCE_ORDER:
        if key not in raw:
            continue
        value = raw[key]
        if isinstance(value, bool):
            raise InputError("weights.%s 必须是非负数字" % key, "bad_weights")
        try:
            num = float(value)
        except (TypeError, ValueError):
            raise InputError("weights.%s 必须是非负数字" % key, "bad_weights")
        if not math.isfinite(num) or num < 0 or num > 10000:
            raise InputError("weights.%s 必须在 0-10000 之间" % key, "bad_weights")
        weights[key] = num
    if str(source).lower() != "ai":
        raise InputError("weights 仅支持 source=ai", "bad_weights")
    if sum(weights[key] for key in _TRAIN_AI_SOURCES) <= 0:
        raise InputError("weights 至少要给 dsp / engine / local 之一大于 0", "bad_weights")
    return weights


def _weighted_export_sample(groups, limit, weights):
    """按来源权重做确定性平滑轮询采样。
    groups 内每组已按 id 倒序；返回记录仍保持加权交错的顺序。
    某来源耗尽后自动从剩余来源中按原权重继续取，不会为凑数引入 0 权重来源。"""
    active = [src for src in TRAIN_SOURCE_ORDER
              if groups.get(src) and float(weights.get(src, 0)) > 0]
    if not active:
        return []
    queues = {src: list(groups[src]) for src in active}
    current = {src: 0.0 for src in active}
    total = sum(float(weights[src]) for src in active)
    out = []
    while active and len(out) < limit:
        for src in active:
            current[src] += float(weights[src])
        chosen = active[0]
        for src in active[1:]:
            if current[src] > current[chosen]:
                chosen = src
        current[chosen] -= total
        out.append(queues[chosen].pop(0))
        if not queues[chosen]:
            active.remove(chosen)
            current.pop(chosen, None)
            if active:
                # 来源耗尽后重新归一化，避免旧累计值把剩余样本分配带偏。
                total = sum(float(weights[src]) for src in active)
                current = {src: 0.0 for src in active}
    return out


def db_export_games(limit=500, source="ai", trace_source="any", weights=None):
    """导出完整训练样本（含 moves / win_probs / meta）。
    source: ai=全部 AI 对局（不含 player）| dsp | engine | local | player。
    trace_source: any=不过滤 | worker | line-eval | none（按 meta.win_probs_source）。
    weights: None=按 id 倒序取最近 limit 条；dict=按来源权重平滑轮询采样。
    """
    try:
        limit = int(limit)
    except Exception:
        limit = 500
    limit = max(1, min(limit, 2000))
    conn = _db_connect()
    try:
        rows = conn.execute(
            "SELECT id, ts, black_ai, white_ai, timeout_ms, prompt_version, result, winner,"
            " total, forbid, moves, win_probs, meta"
            " FROM games WHERE deleted=0 ORDER BY id DESC LIMIT 4000"
        ).fetchall()
        out = []
        groups = {}
        for r in rows:
            src = _game_source(r[2] or "", r[3] or "")
            if source == "ai" and src == "player":
                continue
            if source != "ai" and src != source:
                continue
            meta = _game_meta(r[12])
            trace_src = _trace_source(meta)
            if trace_source != "any" and trace_src != trace_source:
                continue
            record = {
                "id": r[0], "ts": r[1], "black_ai": r[2], "white_ai": r[3],
                "timeout_ms": r[4], "prompt_version": r[5],
                "result": r[6], "winner": r[7], "total": r[8], "forbid": r[9],
                "moves": _json_list(r[10]), "win_probs": _json_list(r[11]),
                "meta": meta,
                "source": src,
                "trace_source": trace_src,
            }
            if weights is not None:
                groups.setdefault(src, []).append(record)
            else:
                out.append(record)
                if len(out) >= limit:
                    break
        if weights is not None:
            out = _weighted_export_sample(groups, limit, weights)
        return out
    finally:
        conn.close()


def export_games_content(records, fmt="jsonl"):
    """把样本记录序列化为 JSONL / CSV 文本。moves 与 win_probs 在 CSV 中保留 JSON。"""
    if fmt == "jsonl":
        return "\n".join(json.dumps(r, ensure_ascii=False) for r in records)
    buf = io.StringIO()
    fields = ["id", "ts", "black_ai", "white_ai", "timeout_ms", "prompt_version",
              "result", "winner", "total", "forbid", "source", "moves", "win_probs", "meta",
              "trace_source"]
    w = csv.writer(buf)
    w.writerow(fields)
    for r in records:
        w.writerow([
            r.get("id"), r.get("ts"), r.get("black_ai"), r.get("white_ai"),
            r.get("timeout_ms"), r.get("prompt_version"), r.get("result"),
            r.get("winner"), r.get("total"), r.get("forbid"), r.get("source"),
            json.dumps(r.get("moves") or [], ensure_ascii=False),
            json.dumps(r.get("win_probs") or [], ensure_ascii=False),
            json.dumps(r.get("meta") or {}, ensure_ascii=False),
            r.get("trace_source") or "worker",
        ])
    return buf.getvalue()


def db_game_stats():
    """对局库汇总统计：总数、胜负分布、各 AI 组合胜率、平均手数、禁手分布，
    以及按 prompt_version 分组的大模型 A/B 对照（仅统计一局恰有一方为 dsp 的 AI 对局）。
    只统计未删除数据；返回结构供 /game_stats 直接下发。"""
    conn = _db_connect()
    try:
        rows = conn.execute(
            "SELECT black_ai, white_ai, result, winner, total, forbid, ts, meta, prompt_version"
            " FROM games WHERE deleted=0"
        ).fetchall()
        total = 0
        black_wins = white_wins = draws = 0
        sum_total = 0
        forbid_total = 0
        by_match = {}
        by_prompt = {}
        # 玩家人机对局（任一方为 "player"）独立汇总，不进引擎对战榜，
        # 避免污染 AI 组合胜率与后续离线 Elo 评级。
        p_total = p_wins = p_draws = p_losses = p_forbid = 0
        p_by_diff = {}
        for black_ai, white_ai, result, winner, total_m, forbid, ts, meta, prompt_ver in rows:
            if black_ai == "player" or white_ai == "player":
                p_total += 1
                if forbid:
                    p_forbid += 1
                player_color = 1 if black_ai == "player" else 2   # 玩家执黑→winner=1 为玩家胜
                diff = "?"
                try:
                    diff = str(json.loads(meta or "{}").get("difficulty") or "?")
                except Exception:
                    pass
                d = p_by_diff.setdefault(diff, {"n": 0, "w": 0, "l": 0, "d": 0})
                d["n"] += 1
                if winner == player_color:
                    p_wins += 1; d["w"] += 1
                elif winner == 0:
                    p_draws += 1; d["d"] += 1
                else:
                    p_losses += 1; d["l"] += 1
                continue
            total += 1
            sum_total += (total_m or 0)
            if forbid:
                forbid_total += 1
            if winner == 1:
                black_wins += 1
            elif winner == 2:
                white_wins += 1
            else:
                draws += 1
            # A/B：只收「一局恰有一方是大模型」的 AI 对局；双方都是 dsp 是镜像局，
            # 没有 A/B 区分意义；player 局已在上方跳过，避免污染样本。
            if (black_ai == "dsp") != (white_ai == "dsp"):
                pv = str(prompt_ver or "未标注")
                p = by_prompt.setdefault(pv, {
                    "n": 0, "wins": 0, "losses": 0, "draws": 0,
                    "sum_total": 0, "forbid": 0,
                })
                p["n"] += 1
                p["sum_total"] += (total_m or 0)
                if forbid:
                    p["forbid"] += 1
                dsp_color = 1 if black_ai == "dsp" else 2
                if winner == dsp_color:
                    p["wins"] += 1
                elif winner == 0:
                    p["draws"] += 1
                else:
                    p["losses"] += 1
            key = (black_ai or "?") + " vs " + (white_ai or "?")
            m = by_match.setdefault(key, {"n": 0, "black": 0, "white": 0, "draw": 0, "sum_total": 0})
            m["n"] += 1
            m["sum_total"] += (total_m or 0)
            if winner == 1:
                m["black"] += 1
            elif winner == 2:
                m["white"] += 1
            else:
                m["draw"] += 1
        match_list = []
        for key, m in by_match.items():
            match_list.append({
                "match": key, "n": m["n"],
                "black": m["black"], "white": m["white"], "draw": m["draw"],
                "black_rate": round(m["black"] / m["n"], 3) if m["n"] else 0,
                "white_rate": round(m["white"] / m["n"], 3) if m["n"] else 0,
                "avg_total": round(m["sum_total"] / m["n"], 1) if m["n"] else 0,
            })
        match_list.sort(key=lambda x: -x["n"])
        prompt_list = []
        for version, p in by_prompt.items():
            n = p["n"]
            # 棋类 A/B 用「得分率」：胜 1、和 0.5、负 0，避免和棋被吞掉后高估。
            score_rate = round((p["wins"] + p["draws"] * 0.5) / n, 3) if n else 0
            prompt_list.append({
                "version": version, "n": n,
                "wins": p["wins"], "losses": p["losses"], "draws": p["draws"],
                "win_rate": round(p["wins"] / n, 3) if n else 0,
                "score_rate": score_rate,
                "avg_total": round(p["sum_total"] / n, 1) if n else 0,
                "forbid": p["forbid"],
            })
        prompt_list.sort(key=lambda x: (-x["n"], x["version"]))
        return {
            # AI vs AI（引擎对战榜）
            "total": total,
            "black_wins": black_wins, "white_wins": white_wins, "draws": draws,
            "avg_total": round(sum_total / total, 1) if total else 0,
            "forbid_total": forbid_total,
            "by_match": match_list,
            # 大模型提示词版本 A/B（按 dsp 视角的得分率；样本 < 20 由前端标注「样本少」）
            "by_prompt": prompt_list,
            # 玩家人机对局（独立汇总；胜负按玩家执子颜色还原，按难度分组）
            "player": {
                "total": p_total, "wins": p_wins, "losses": p_losses, "draws": p_draws,
                "win_rate": round(p_wins / p_total, 3) if p_total else 0,
                "forbid_total": p_forbid, "by_difficulty": p_by_diff,
            },
        }
    finally:
        conn.close()


def verify_game_result(moves, forbid=0):
    """服务端二次裁决：重放落子序列，判定是否成五、成五方与是否含禁手违规。
    返回 {ok, five, winner, at, total, forbid_violations:[...]}。"""
    b = [[EMPTY] * SIZE for _ in range(SIZE)]   # 空棋盘重放（不能从终局棋盘开始，否则误判重复落子）
    violations = []
    prev_color = None
    for i, mv in enumerate(moves):
        r, c = (mv[0], mv[1]) if isinstance(mv, (list, tuple)) else (mv["r"], mv["c"])
        color = int(mv[2]) if len(mv) > 2 and mv[2] else (BLACK if i % 2 == 0 else WHITE)
        if not (0 <= r < SIZE and 0 <= c < SIZE):
            violations.append({"hand": i + 1, "err": "坐标越界 (%d,%d)" % (r, c)})
            continue
        if b[r][c] != EMPTY:
            violations.append({"hand": i + 1, "err": "重复落子 (%d,%d)" % (r, c)})
            continue
        if i > 0 and color == prev_color:
            violations.append({"hand": i + 1, "err": "黑白未交替"})
        prev_color = color
        # 禁手校验：黑棋落子点是否禁手（成五点除外——成五即胜不算禁）
        if forbid and color == BLACK:
            b[r][c] = color
            five_here = any(
                (lambda _d: (_check_five(b, r, c, color, _d[0], _d[1])))(d) for d in DIRS4
            )
            b[r][c] = EMPTY
            if not five_here and is_forbidden(b, r, c):
                violations.append({"hand": i + 1, "err": "黑棋禁手 (%d,%d)" % (r, c)})
        b[r][c] = color
        # 成五检测
        for dr, dc in DIRS4:
            if _check_five(b, r, c, color, dr, dc):
                return {
                    "ok": True, "five": True, "winner": color, "at": i,
                    "total": len(moves), "forbid_violations": violations,
                }
    return {
        "ok": True, "five": False, "winner": 0, "at": -1,
        "total": len(moves), "forbid_violations": violations,
    }


def _check_five(b, r, c, color, dr, dc):
    """检测 (r,c) 处 color 沿 (dr,dc) 是否五连（b 中该点已落子）。"""
    cnt = 1
    rr, cc = r - dr, c - dc
    while 0 <= rr < SIZE and 0 <= cc < SIZE and b[rr][cc] == color:
        cnt += 1
        rr -= dr
        cc -= dc
    rr, cc = r + dr, c + dc
    while 0 <= rr < SIZE and 0 <= cc < SIZE and b[rr][cc] == color:
        cnt += 1
        rr += dr
        cc += dc
    return cnt >= 5


def load_config():
    """读取玩家的大模型配置（P2i：单一配置源，无多级兜底、无环境变量覆盖）。

    运行配置只认两个文件，面板写入的优先：
      1. llm_config.local.json —— 设置面板保存的文件（玩家自己的配置，优先级最高）
      2. llm_config.json      —— 分发包/首次启动的初始配置（make_dist 由模板生成）

    不再读取外层（仓库根）llm_config.json，也不再拿 llm_config.example.json 当运行配置
    （example 只作打包模板与文档示例）。文件缺失或损坏时跳过，全缺返回空字典——
    此时 base_url/model/key 均为空，页面显示「未配置」，由玩家自行填写。
    """
    for path in (LOCAL_CONFIG, CONFIG_FILE):
        if not os.path.isfile(path):
            continue
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                log("使用配置文件：%s" % path)
                return data
        except Exception as e:
            log("读取配置失败 %s：%s" % (path, e))
    return {}


def get_prompts():
    """读取最外层 llm_prompts.json（move_sys / review_sys 可覆盖内置默认）；
    文件缺失或损坏时返回空字典（用内置默认提示词）。"""
    if not os.path.isfile(OUTER_PROMPTS):
        return {}
    try:
        with open(OUTER_PROMPTS, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception as e:
        log("读取提示词配置失败 %s：%s" % (OUTER_PROMPTS, e))
        return {}


def config_str(key, default):
    """从配置文件取值；缺失/非字符串时回退默认（P2i：不再读环境变量）。"""
    value = CONFIG.get(key)
    if value is None:
        return default
    return str(value).strip()


def config_int(key, default):
    """整数配置读取；非法值时回退默认（P2i：不再读环境变量）。"""
    try:
        return int(CONFIG.get(key, default))
    except (TypeError, ValueError):
        return default


def mask_key(key):
    """Key 掩码：只暴露前 4 后 4（总长 ≤8 时全掩），永远不返回明文。
    日志与 /config、/health 一律走这里，避免密钥出现在日志/页面/控制台。"""
    key = str(key or "")
    if not key:
        return ""
    if len(key) <= 8:
        return "****"
    return key[:4] + "****" + key[-4:]


def normalize_base_url(raw):
    """把用户填写的 Base URL 归一化为「不含 /chat/completions 的基础地址」。

    兼容：
      https://api.example.com/v1
      https://api.example.com/v1/
      https://api.example.com/v1/chat/completions
    只允许 http/https；路径为空时按 OpenAI 兼容惯例补 /v1。
    非法输入抛 ValueError（message 可直接回给前端，中文可读）。
    """
    if not isinstance(raw, str):
        raise ValueError("Base URL 必须是字符串")
    u = raw.strip()
    if not u:
        raise ValueError("Base URL 不能为空")
    if any(ch in u for ch in " \t\r\n"):
        raise ValueError("Base URL 不能包含空格或换行")
    try:
        parts = urllib.parse.urlsplit(u)
    except ValueError:
        raise ValueError("Base URL 格式不合法")
    if parts.scheme not in ("http", "https"):
        raise ValueError("Base URL 必须以 http:// 或 https:// 开头")
    if not parts.netloc:
        raise ValueError("Base URL 缺少主机名，例如 https://api.example.com/v1")
    if parts.query or parts.fragment:
        raise ValueError("Base URL 不能带查询参数或 # 片段")
    path = re.sub(r"/+", "/", parts.path or "").rstrip("/")
    # 用户可能直接粘贴完整端点 → 去掉后缀，只保留基础地址
    for suffix in ("/chat/completions", "/completions"):
        if path.endswith(suffix):
            path = path[:-len(suffix)].rstrip("/")
            break
    # 只剩 host 时按惯例补 /v1（README 也写明推荐填到 .../v1）
    if not path:
        path = "/v1"
    return "%s://%s%s" % (parts.scheme, parts.netloc, path)


def chat_url(base_url=None):
    """/v1 基础地址 → 实际 chat/completions 端点。"""
    base = (base_url or BASE_URL).rstrip("/")
    return base + "/chat/completions"


def _snapshot_locked():
    """调用方必须已持有 CFG_LOCK。"""
    return {
        "base_url": BASE_URL,
        "model": MODEL,
        "timeout": TIMEOUT,
        "api_key": API_KEY,
    }


def get_config_snapshot():
    """给 GET /config 用：绝不含明文 key。"""
    with CFG_LOCK:
        snap = _snapshot_locked()
    return {
        "base_url": snap["base_url"],
        "model": snap["model"],
        "timeout": snap["timeout"],
        "key_ready": bool(snap["api_key"]),
        "key_masked": mask_key(snap["api_key"]),
    }


def _write_local_config(patch):
    """把改动合并写入 llm_config.local.json（原子替换 + 尽量收紧权限）。
    只写显式给出的字段，未给的字段保持文件原样（尤其 api_key 留空 = 不修改）。"""
    data = {}
    if os.path.isfile(LOCAL_CONFIG):
        try:
            with open(LOCAL_CONFIG, "r", encoding="utf-8") as f:
                old = json.load(f)
            if isinstance(old, dict):
                data = old
        except Exception as e:
            log("读取 %s 失败（将重写）：%s" % (os.path.basename(LOCAL_CONFIG), e))
    data.update(patch)
    tmp = LOCAL_CONFIG + ".tmp"
    os.makedirs(os.path.dirname(LOCAL_CONFIG), exist_ok=True)
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp, LOCAL_CONFIG)
    try:
        os.chmod(LOCAL_CONFIG, 0o600)   # Windows 上为只读位近似，POSIX 下真正 600
    except Exception:
        pass


def apply_config(req):
    """校验并热更新配置，返回给前端的公开快照。非法输入抛 ValueError。"""
    global BASE_URL, MODEL, TIMEOUT, API_KEY
    patch = {}
    if "base_url" in req:
        patch["base_url"] = normalize_base_url(req.get("base_url"))
    if "model" in req:
        model = str(req.get("model") or "").strip()
        if not model:
            raise ValueError("模型名不能为空")
        if len(model) > 64:
            raise ValueError("模型名过长（最多 64 字符）")
        if not re.match(r"^[A-Za-z0-9._:/@-]+$", model):
            raise ValueError("模型名只能包含字母、数字和 . _ - / : @")
        patch["model"] = model
    if "timeout" in req:
        try:
            timeout = int(req.get("timeout"))
        except (TypeError, ValueError):
            raise ValueError("超时必须是整数秒数")
        if not (5 <= timeout <= 300):
            raise ValueError("超时需在 5–300 秒之间")
        patch["timeout"] = timeout
    key_given = "api_key" in req
    if key_given:
        key = str(req.get("api_key") or "").strip()
        if key:                      # 留空 = 不修改
            if len(key) > 512:
                raise ValueError("API Key 过长（最多 512 字符）")
            if re.search(r"\s", key):
                raise ValueError("API Key 不能包含空白字符")
            patch["api_key"] = key

    _write_local_config(patch)       # 先落盘：写失败直接抛异常，不产生「内存改了文件没改」

    # P2i：玩家配置即唯一来源——直接热更新内存，不再有环境变量守卫/多级覆盖
    with CFG_LOCK:
        if "base_url" in patch:
            BASE_URL = patch["base_url"]
        if "model" in patch:
            MODEL = patch["model"]
        if "timeout" in patch:
            TIMEOUT = patch["timeout"]
        if "api_key" in patch:
            API_KEY = patch["api_key"]
        snap = _snapshot_locked()
    # 配置变了，旧的连通性探测结论作废
    PROBE_CACHE.update(time=0.0, ok=False, err="")
    log("配置已热更新：base_url=%s model=%s timeout=%s key=%s"
        % (snap["base_url"] or "未配置", snap["model"] or "未配置",
           snap["timeout"], mask_key(snap["api_key"]) or "未配置"))
    return {
        "base_url": snap["base_url"],
        "model": snap["model"],
        "timeout": snap["timeout"],
        "key_ready": bool(snap["api_key"]),
        "key_masked": mask_key(snap["api_key"]),
        "restarted": False,
    }


CONFIG = load_config()
PORT = 8766                                  # 前端固定请求 127.0.0.1:8766
API_KEY = config_str("api_key", "")          # P2i：无内置默认，未配置即为空
MODEL = config_str("model", "")              # 不预设服务商的模型名
TIMEOUT = config_int("timeout", 90)
BASE_URL = ""                                # 不预设服务商地址；玩家在设置面板填写
try:
    BASE_URL = normalize_base_url(str(CONFIG.get("base_url") or ""))
except ValueError as e:
    log("配置的 base_url 非法（%s），视为未配置，请在设置面板重新填写" % e)
    BASE_URL = ""


# ---------- 大模型调用 ----------
class LLMError(Exception):
    """大模型调用失败，message 可直接展示给前端用户。
    code 为可选机器可读错误码（如 quota_exhausted），前端据此决定是否还值得重试/兜底。"""

    def __init__(self, message, code=None):
        super().__init__(message)
        self.message = message
        self.code = code


class ConfigError(LLMError):
    """配置缺失（未配 API Key 等）——与「服务侧故障」区分开，
    否则会被 dispatcher 統一包装成 internal error，误导排查方向。"""


class InputError(Exception):
    """请求入参形态/取值非法（坐标越界、history 格式不对等）。
    这类错误必须回 400 + 明确 code，且**不能**把 Python 异常原文回传给客户端。"""

    def __init__(self, message, code="bad_input"):
        super().__init__(message)
        self.message = message
        self.code = code


def norm_move(mv, index=0):
    """把一手棋归一化成 (r, c, color|None)。

    同时接受 [r,c] / [r,c,color] / {r,c} / {r,c,color} 四种写法；
    非法时抛 InputError（带 code），**不允许**静默忽略 ——
    历史行为是「坐标越界被悄悄丢掉」，导致 [[25,25]] 被当成空盘、返回天元，很难排查。

    命名注意：不要叫 parse_move —— 本模块另有一个 parse_move(text) 是解析**大模型返回文本**的，
    Python 顶层同名函数后定义者胜出，重名会让校验被静默覆盖（本轮踩过）。
    """
    if isinstance(mv, dict):
        r, c, color = mv.get("r"), mv.get("c"), mv.get("color")
    elif isinstance(mv, (list, tuple)) and len(mv) >= 2:
        r, c = mv[0], mv[1]
        color = mv[2] if len(mv) > 2 else None
    else:
        raise InputError("第 %d 手格式非法（应为 [r,c] 或 {r,c}）" % (index + 1), "bad_moves")
    # bool 是 int 的子类，得单独排除
    if isinstance(r, bool) or isinstance(c, bool) or not isinstance(r, int) or not isinstance(c, int):
        raise InputError("第 %d 手坐标必须是整数（收到 %r,%r）" % (index + 1, r, c), "bad_moves")
    if not (0 <= r < SIZE and 0 <= c < SIZE):
        raise InputError("第 %d 手坐标越界（%r,%r），应在 0..%d"
                         % (index + 1, r, c, SIZE - 1), "bad_moves")
    return r, c, color


def check_moves(moves):
    """校验整个走子序列。非法即抛 InputError；通过则返回 None。"""
    if moves in (None, []):
        return
    if not isinstance(moves, list):
        raise InputError("moves 必须是数组（收到 %s）" % type(moves).__name__, "bad_moves")
    for i, mv in enumerate(moves):
        norm_move(mv, i)


def llm_chat(messages, max_tokens=MOVE_TOKENS, temperature=0.3, timeout=None):
    """调用 OpenAI 兼容接口，成功返回文本，失败抛出 LLMError。

    P2h：base_url / model / key / timeout 一律从 CFG_LOCK 快照读取——
    POST /config 热更新后下一次请求即生效，无需重启；锁保证不会读到半更新状态。
    限流/服务不可用（429/5xx）时按指数退避自动重试（读取 Retry-After 优先）；
    同一时刻只允许一个 LLM 请求（LLM_LOCK 串行化），降低并发触发限流的概率。
    """
    with CFG_LOCK:
        base = BASE_URL
        model = MODEL
        key = API_KEY
        timeout = TIMEOUT if timeout is None else timeout
    if not base:
        raise ConfigError("未配置 Base URL：请在「设置 → 大模型（DSP）」填写后保存")
    if not key:
        raise ConfigError("未配置 API Key：请在「设置 → 大模型（DSP）」填写后保存")
    url = chat_url(base)
    body = {
        "model": model,
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
        # 思考模式字段：不支持的服务会忽略未知字段，不影响 OpenAI 兼容端点
        "thinking": {"type": "disabled"},
    }
    data = json.dumps(body).encode("utf-8")
    last_exc = None
    with LLM_LOCK:
        for attempt in range(1, MAX_RETRY + 2):
            with CFG_LOCK:      # 每轮重读：重试期间用户改了配置就用新配置
                base, model, key = BASE_URL, MODEL, API_KEY
                url = chat_url(base)
                body["model"] = model
            data = json.dumps(body).encode("utf-8")
            req = urllib.request.Request(url, data=data, headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + key,
                "User-Agent": "gomoku-llm-server/2.2",
            })
            try:
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    resp = json.loads(r.read().decode("utf-8"))
                    msg = resp.get("choices", [{}])[0].get("message", {})
                    text = (msg.get("content") or "").strip()
                    if not text:
                        raise LLMError("大模型返回内容为空")
                    return text
            except urllib.error.HTTPError as e:
                detail = e.read().decode("utf-8", "replace")[:200]
                log("LLM HTTP %s（%s model=%s）: %s" % (e.code, base, model, detail))
                if e.code == 401:
                    raise LLMError("接口返回 401：API Key 无效或已过期（key=%s）"
                                   "，请到「设置 → 大模型（DSP）」更换后保存"
                                   % (mask_key(key) or "未配置"),
                                   code="invalid_key")
                if e.code == 404:
                    raise LLMError("接口返回 404：路径或模型名不存在（base_url=%s，model=%s）。"
                                   "请检查 Base URL 是否填到 …/v1，以及模型名是否正确"
                                   % (base, model), code="not_found")
                if e.code == 403:
                    raise LLMError("接口返回 403：无权访问该模型或接口（model=%s）" % model,
                                   code="forbidden")
                # 429 额度耗尽（部分服务用 code=8 / token plan entitlement exhausted）：
                # 这是「账户套餐额度用完」，不是频率限流，重试/退避都无意义、只会白等数秒，
                # 立即失败并给独立 code，前端据此直接走内置本地 AI 兜底。
                if e.code == 429:
                    low = detail.lower()
                    quota = ("entitlement" in low or "quota_exceeded" in low
                             or ("quota" in low and ("exhaust" in low or "exceed" in low))
                             or '"code":8' in low.replace(" ", "") or '"code":"8"' in low.replace(" ", ""))
                    if quota:
                        raise LLMError(
                            "账号额度/套餐已用尽（429），本手已自动改用内置本地 AI；"
                            "如需大模型档请充值或在设置里更换 Key。",
                            code="quota_exhausted")
                if e.code == 429 or e.code >= 500:
                    if attempt > MAX_RETRY:
                        if e.code == 429:
                            raise LLMError("接口返回 429：请求过于频繁（已自动重试 %d 次仍失败）" % MAX_RETRY)
                        raise LLMError("接口返回 %s：服务暂时不可用" % e.code)
                    # 退避等待：优先 Retry-After，否则 1s, 2s, 4s ...
                    wait = RETRY_BASE_DELAY * (2 ** (attempt - 1))
                    ra = e.headers.get("Retry-After")
                    try:
                        if ra is not None:
                            wait = max(0.5, min(float(ra), 15))
                    except ValueError:
                        pass
                    log("限流/不可用(HTTP %s)，%.1fs 后重试 %d/%d ..." % (e.code, wait, attempt, MAX_RETRY))
                    time.sleep(wait)
                    continue
                raise LLMError("接口返回 %s：%s" % (e.code, detail))
            except LLMError:
                raise
            except Exception as e:
                last_exc = e
                reason = getattr(e, "reason", None) or e
                if isinstance(reason, (TimeoutError, socket.timeout)) or "timed out" in str(reason).lower():
                    log("LLM 请求超时（%.1fs, %s）" % (timeout, base))
                    raise LLMError("请求超时（%ss）：Base URL %s 响应过慢或不可达"
                                   % (timeout, base), code="timeout")
                if isinstance(reason, (socket.gaierror, ConnectionRefusedError)):
                    # DNS 解析失败 / 端口拒绝：重试无意义，立即给出可读提示
                    log("LLM 网络不可达（%s）：%s" % (base, reason))
                    raise LLMError("网络不可达：无法连接 %s（%s）。请检查 Base URL 与网络后重试"
                                   % (chat_url(), reason), code="unreachable")
                log("LLM 请求失败（%s）：%s" % (base, e))
                if attempt > MAX_RETRY:
                    break
                time.sleep(RETRY_BASE_DELAY * (2 ** (attempt - 1)))
                continue
    reason = getattr(last_exc, "reason", None) or last_exc
    raise LLMError("网络不可达：无法连接 %s（%s）。请检查 Base URL 与网络后重试"
                   % (chat_url(), reason), code="unreachable")


def api_probe(force=False):
    """真实连通性探测；结果缓存 PROBE_TTL 秒，避免频繁请求。"""
    now = time.time()
    if not force and now - PROBE_CACHE.get("time", 0.0) < PROBE_TTL:
        return PROBE_CACHE["ok"], PROBE_CACHE["err"]
    if not BASE_URL or not API_KEY:
        PROBE_CACHE.update(time=now, ok=False,
                           err="未配置大模型（Base URL / API Key），请在「设置 → 大模型（DSP）」填写后保存")
        return PROBE_CACHE["ok"], PROBE_CACHE["err"]
    try:
        llm_chat([{"role": "user", "content": "只回复：ok"}],
                 max_tokens=1, temperature=0,
                 timeout=min(max(TIMEOUT, 5), 12))
        PROBE_CACHE.update(time=time.time(), ok=True, err="")
    except LLMError as e:
        PROBE_CACHE.update(time=time.time(), ok=False, err=e.message)
    return PROBE_CACHE["ok"], PROBE_CACHE["err"]


# ---------- 棋盘工具 ----------
def board_from_moves(moves):
    """由走子记录重建棋盘；moves: [[r,c],...] 或 [{r,c},...]"""
    b = [[EMPTY] * SIZE for _ in range(SIZE)]
    for i, mv in enumerate(moves):
        r, c = (mv[0], mv[1]) if isinstance(mv, (list, tuple)) else (mv["r"], mv["c"])
        if 0 <= r < SIZE and 0 <= c < SIZE and b[r][c] == EMPTY:
            b[r][c] = BLACK if i % 2 == 0 else WHITE
    return b


def move_text(moves):
    """走子记录 → 带坐标的棋盘文本：行号从下到上 1-15，列 A-O（与 H8 中心坐标一致）"""
    b = board_from_moves(moves)
    lines = ["   " + " ".join(LABELS)]
    for r in range(SIZE):
        lines.append("%2d %s" % (SIZE - r, " ".join({0: ".", 1: "X", 2: "O"}[b[r][c]] for c in range(SIZE))))
    return "\n".join(lines)


def coord_label(r, c):
    """0-based (r,c) → 棋谱坐标（A-O × 1-15，如 H8）"""
    return LABELS[c] + str(15 - r)


def parse_move(text):
    """解析大模型返回的落点：优先 JSON，其次 '7,7' / '(7,7)' / 'H8' 等"""
    if not text:
        return None
    t = text.strip()
    # 1) 严格 JSON：{"move":[r,c]} 或 {"move":{"r":..,"c":..}} 或 {"move":"7,7"}
    m = re.search(r'"move"\s*:\s*(\{[^{}]*\}|\[[^\]]*\]|"[^"]*")', t)
    if m:
        inner = m.group(1)
        inner = inner.strip()
        if inner.startswith("["):
            mm = re.search(r"(\d{1,2})\s*,\s*(\d{1,2})", inner)
            if mm:
                r, c = int(mm.group(1)), int(mm.group(2))
                if 0 <= r < SIZE and 0 <= c < SIZE:
                    return (r, c)
        elif inner.startswith("{"):
            mm = re.search(r'"r"\s*:\s*(\d{1,2})\s*,\s*"c"\s*:\s*(\d{1,2})', inner)
            if mm:
                r, c = int(mm.group(1)), int(mm.group(2))
                if 0 <= r < SIZE and 0 <= c < SIZE:
                    return (r, c)
        else:
            p = parse_move(inner)
            if p:
                return p
    # 2) 字母+数字（H8 或 8H）
    m = re.search(r"([A-Oa-o])\s*(\d{1,2})", t)
    if m:
        col = ord(m.group(1).upper()) - ord("A")
        row = 15 - int(m.group(2))
        return (row, col) if 0 <= row < SIZE and 0 <= col < SIZE else None
    # 3) 数字,数字
    m = re.search(r"(\d{1,2})\s*[,，;：\s]\s*(\d{1,2})", t)
    if m:
        r, c = int(m.group(1)), int(m.group(2))
        if 0 <= r < SIZE and 0 <= c < SIZE:
            return (r, c)
        return None
    # 4) 纯两数字（r c）
    m = re.search(r"(\d{1,2})\s*(\d{1,2})", t)
    if m:
        r, c = int(m.group(1)), int(m.group(2))
        if 0 <= r < SIZE and 0 <= c < SIZE:
            return (r, c)
    return None


def extract_think(text):
    """从模型输出中尽量提取思考摘要；没有则返回空串"""
    if not text:
        return ""
    t = text.strip()
    m = re.search(r'"reason"\s*:\s*"([^"]*)"', t)
    if m:
        return m.group(1).strip()
    m = re.search(r'"think"\s*:\s*"([^"]*)"', t)
    if m:
        return m.group(1).strip()
    # 去掉 JSON move 部分后剩余的自然语言
    cleaned = re.sub(r'"move"\s*:\s*(\{[^{}]*\}|\[[^\]]*\]|"[^"]*")', "", t)
    cleaned = re.sub(r'[{}"\n]', " ", cleaned).strip()
    return cleaned[:80] if cleaned else ""


def extract_candidates(text):
    """从模型输出提取候选点列表（candidates 数组内的 move 坐标，最多 4 个）"""
    out = []
    if not text:
        return out
    m = re.search(r'"candidates"\s*:\s*\[(.*?)\]', text, re.S)
    if not m:
        return out
    for mm in re.finditer(r'"move"\s*:\s*"([A-Oa-o])\s*(\d{1,2})"', m.group(1)):
        col = ord(mm.group(1).upper()) - ord("A")
        row = SIZE - int(mm.group(2))
        if 0 <= row < SIZE and 0 <= col < SIZE:
            if (row, col) not in out:
                out.append((row, col))
        if len(out) >= 4:
            break
    return out


# ---------- 候选精算：大模型给候选，规则引擎按全盘威胁净分选最优 ----------
def board_score(b, me):
    """全盘威胁净分 = 所有能让己方形成威胁的空点分 - 所有能让对方形成威胁的空点分。
    用于在候选点之间比较『落子后谁的局势更优』。"""
    opp = 3 - me
    ms = os_ = 0
    for r in range(SIZE):
        for c in range(SIZE):
            if b[r][c] != EMPTY:
                continue
            t = _place_threat(b, r, c, me)
            if t[0]:
                ms += 100000
            elif t[1]:
                ms += 50000
            elif t[2]:
                ms += 5000
            elif t[3]:
                ms += 400
            t2 = _place_threat(b, r, c, opp)
            if t2[0]:
                os_ += 100000
            elif t2[1]:
                os_ += 50000
            elif t2[2]:
                os_ += 5000
            elif t2[3]:
                os_ += 400
    return ms - os_


def score_candidates(b, me, cands):
    """模拟每个候选落子后全盘威胁净分，返回 (得分, 最优候选)；输入为空返回 None"""
    scored = []
    for r, c in cands:
        if b[r][c] != EMPTY:
            continue
        b[r][c] = me
        scored.append((board_score(b, me), (r, c)))
        b[r][c] = EMPTY
    if not scored:
        return None
    scored.sort(reverse=True)
    return scored[0]


# ---------- 规则盾：必杀/必堵的确定性决策（不经大模型） ----------
# 大模型是通用对话模型，防守（堵活三/冲四）偶尔会漏。规则盾用确定性代码
# 兜住关键局面：己方成五、堵对方成五/活四/冲四/活三，其余才交给大模型。
DIRS4 = ((1, 0), (0, 1), (1, 1), (1, -1))


def _place_threat(b, r, c, color):
    """临时在 (r,c) 落 color 子，返回 (five, four_open, four_rush, three_open)；
    结束后还原棋盘。只检测连续直型；跳型威胁点会被"模拟落子成五/冲四"天然捕获。"""
    b[r][c] = color
    five = four_open = four_rush = three_open = False
    for dr, dc in DIRS4:
        cnt = 1
        rr, cc = r - dr, c - dc
        while 0 <= rr < SIZE and 0 <= cc < SIZE and b[rr][cc] == color:
            cnt += 1
            rr -= dr
            cc -= dc
        open_l = 1 if (0 <= rr < SIZE and 0 <= cc < SIZE and b[rr][cc] == EMPTY) else 0
        rr, cc = r + dr, c + dc
        while 0 <= rr < SIZE and 0 <= cc < SIZE and b[rr][cc] == color:
            cnt += 1
            rr += dr
            cc += dc
        open_r = 1 if (0 <= rr < SIZE and 0 <= cc < SIZE and b[rr][cc] == EMPTY) else 0
        if cnt >= 5:
            five = True
        elif cnt == 4 and open_l and open_r:
            four_open = True
        elif cnt == 4 and (open_l or open_r):
            four_rush = True
        elif cnt == 3 and open_l and open_r:
            three_open = True
    b[r][c] = EMPTY
    return five, four_open, four_rush, three_open


def _own_score(b, r, c, color):
    """放 color 后的进攻价值分（用于一子两用：堵的同时发展自己）"""
    t = _place_threat(b, r, c, color)
    if t[0]:
        return 1000
    if t[1]:
        return 500
    if t[2]:
        return 150
    if t[3]:
        return 80
    # 贴己方棋子/靠近中心的位置分
    score = 0
    for dr, dc in DIRS4:
        rr, cc = r + dr, c + dc
        if 0 <= rr < SIZE and 0 <= cc < SIZE and b[rr][cc] == color:
            score += 8
    score += 6 - max(abs(r - 7), abs(c - 7))
    return max(score, 1)


def _has_four_pat(s):
    """9 格方向串 s（落点 index 4）：是否存在 5 格窗口含 4 黑 1 空（冲四/活四）"""
    for i in range(5):
        w = s[i:i + 5]
        if w.count("1") == 4 and w.count("0") == 1:
            return True
    return False


def _has_live_three_pat(s):
    """9 格方向串 s：是否存在活三（直三 01110 / 跳三 10110·11010，外侧开放）"""
    if "01110" in s:
        return True
    for i in range(5):
        w = s[i:i + 5]
        if w == "10110" and (i == 0 or s[i - 1] == "0"):
            return True
        if w == "11010" and (i + 5 >= 9 or s[i + 5] == "0"):
            return True
    return False


def is_forbidden(b, r, c):
    """禁手检测（仅黑棋）：三三 / 四四 / 长连。临时落子并还原。镜像前端 JS。"""
    if b[r][c] != EMPTY:
        return False
    b[r][c] = BLACK
    fours = threes = 0
    for dr, dc in DIRS4:
        cnt = 1
        rr, cc = r - dr, c - dc
        while 0 <= rr < SIZE and 0 <= cc < SIZE and b[rr][cc] == BLACK:
            cnt += 1
            rr -= dr
            cc -= dc
        rr, cc = r + dr, c + dc
        while 0 <= rr < SIZE and 0 <= cc < SIZE and b[rr][cc] == BLACK:
            cnt += 1
            rr += dr
            cc += dc
        if cnt >= 6:
            b[r][c] = EMPTY
            return True
        cells = []
        for k in range(-4, 5):
            nr, nc = r + dr * k, c + dc * k
            if 0 <= nr < SIZE and 0 <= nc < SIZE:
                cells.append(b[nr][nc])
            else:
                cells.append(2)
        s = "".join("1" if v == BLACK else ("0" if v == EMPTY else "2") for v in cells)
        if _has_four_pat(s):
            fours += 1
        if _has_live_three_pat(s):
            threes += 1
    b[r][c] = EMPTY
    return fours >= 2 or threes >= 2


# ---------- 服务端轻量胜率轨迹（rules.js: winProbRaw 的 Python 同口径移植） ----------
# 用途：后台任务可选把对局写入训练库时生成逐手黑方胜率。它是前端
# core/rules.js 的「线扫描棋型 + 位置 + 机动性」评估，不是 Worker 的
# αβ/VCF 深搜轨迹；因此写库时 meta.win_probs_source 必须标 "line-eval"。
WP_K = 42000.0
WP_PATTERNS = (
    (re.compile(r"11111"), 10000000),
    (re.compile(r"011110"), 1000000),
    (re.compile(r"011112|211110"), 50000),
    (re.compile(r"011101|10111|11011|11101"), 50000),
    (re.compile(r"01110"), 12000),
    (re.compile(r"010110|011010"), 10800),
    (re.compile(r"001110|011100"), 5000),
    (re.compile(r"010112|011012|211010"), 1300),
    (re.compile(r"211100|001112"), 1000),
    (re.compile(r"10011|11001|10101"), 800),
    (re.compile(r"001100|0010100"), 800),
    (re.compile(r"010010"), 640),
    (re.compile(r"21100|00112"), 100),
    (re.compile(r"001010|010100"), 80),
)
WP_POS_WEIGHTS = [
    max(1.0, 10.0 - max(abs(r - 7), abs(c - 7)) * 1.2)
    for r in range(SIZE) for c in range(SIZE)
]


def wp_lines(board):
    """按 rules.js getLines 的行/列/两向斜线顺序生成数字串。"""
    lines = []
    for r in range(SIZE):
        lines.append("".join(str(board[r][c]) for c in range(SIZE)))
    for c in range(SIZE):
        lines.append("".join(str(board[r][c]) for r in range(SIZE)))
    for d in range(-(SIZE - 1), SIZE):
        s = "".join(str(board[r][r - d]) for r in range(SIZE)
                    if 0 <= r - d < SIZE)
        if len(s) >= 5:
            lines.append(s)
    for d in range(0, 2 * (SIZE - 1) + 1):
        s = "".join(str(board[r][d - r]) for r in range(SIZE)
                    if 0 <= d - r < SIZE)
        if len(s) >= 5:
            lines.append(s)
    return lines


def wp_line_score(line, color):
    """按 PATTERNS 顺序做不重叠匹配；命中后用 # 掩码，行为对齐 JS。"""
    opp = 3 - color
    s = "".join("1" if int(ch) == color else ("2" if int(ch) == opp else "0")
                for ch in line)
    score = 0
    for pat, val in WP_PATTERNS:
        while True:
            m = pat.search(s)
            if not m:
                break
            score += val
            s = s[:m.start()] + "#" * len(m.group(0)) + s[m.end():]
    return score


def wp_mobility(board, me):
    opp = 3 - me
    my_e = opp_e = 0
    for r in range(SIZE):
        for c in range(SIZE):
            v = board[r][c]
            if not v:
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    nr, nc = r + dr, c + dc
                    if not (0 <= nr < SIZE and 0 <= nc < SIZE):
                        continue
                    if board[nr][nc]:
                        continue
                    if v == me:
                        my_e += 1
                    else:
                        opp_e += 1
    return (my_e - opp_e) * 15


def wp_evaluate_for(board, me):
    """rules.js evaluateFor：位置权重 + 线扫描棋型 + 2 格邻域机动性。"""
    opp = 3 - me
    me_sc = opp_sc = 0.0
    for r in range(SIZE):
        for c in range(SIZE):
            v = board[r][c]
            if not v:
                continue
            pw = WP_POS_WEIGHTS[r * SIZE + c] * 50
            if v == me:
                me_sc += pw
            else:
                opp_sc += pw
    for line in wp_lines(board):
        me_sc += wp_line_score(line, me)
        opp_sc += wp_line_score(line, opp)
    return me_sc - opp_sc + wp_mobility(board, me)


def wp_win_prob_raw(board, me):
    z = max(-30.0, min(30.0, wp_evaluate_for(board, me) / WP_K))
    return 1.0 / (1.0 + math.exp(-z))


def normalize_colored_moves(moves, allow_empty=False):
    """统一 moves 为 [[r,c,color],...]；颜色缺省按黑先交替，已有颜色必须交替。"""
    if not isinstance(moves, (list, tuple)) or (not moves and not allow_empty):
        raise InputError("moves 必须是非空数组", "bad_moves")
    out, seen = [], set()
    for i, m in enumerate(moves):
        if isinstance(m, dict):
            r, c = m.get("r"), m.get("c")
            color = m.get("color")
        elif isinstance(m, (list, tuple)) and len(m) >= 2:
            r, c = m[0], m[1]
            color = m[2] if len(m) >= 3 else None
        else:
            raise InputError("moves 每项必须是 [r,c] / [r,c,color]", "bad_moves")
        if isinstance(r, bool) or isinstance(c, bool):
            raise InputError("moves 坐标必须是整数", "bad_moves")
        try:
            r, c = int(r), int(c)
        except Exception:
            raise InputError("moves 坐标必须是整数", "bad_moves")
        if not (0 <= r < SIZE and 0 <= c < SIZE):
            raise InputError("moves 坐标越界", "bad_moves")
        expect = BLACK if i % 2 == 0 else WHITE
        if color is None:
            color = expect
        elif isinstance(color, bool):
            raise InputError("moves 颜色必须是 1/2", "bad_moves")
        try:
            color = int(color)
        except Exception:
            raise InputError("moves 颜色必须是 1/2", "bad_moves")
        if color != expect:
            raise InputError("moves 颜色必须黑白交替（黑先）", "bad_moves")
        if (r, c) in seen:
            raise InputError("moves 存在重复落点", "bad_moves")
        seen.add((r, c))
        out.append([r, c, color])
    return out


def win_prob_trace(moves, me=BLACK):
    """逐手计算指定方胜率（默认黑方），长度与 moves 一致。"""
    norm = normalize_colored_moves(moves, allow_empty=True)
    board = [[EMPTY] * SIZE for _ in range(SIZE)]
    probs = []
    for r, c, color in norm:
        board[r][c] = color
        probs.append(round(wp_win_prob_raw(board, me), 6))
    return probs


def shield_move(moves, forbid=0):
    """确定性规则决策。返回 (move, reason) 或 None（交给大模型）。
    forbid=1 时黑棋候选点过滤禁手（三三/四四/长连；成五点除外——成五即胜不判禁）。

    优先级：己方成五 → 堵对方成五 → 己方活四 → 堵对方活四/冲四 →
            己方必杀对攻（四三/双活三）→ 其余一律 None（交引擎/大模型）。
    注意：只兜底「四/五」级必应局面；对方仅能「造活三」的布局局面不插手，
    避免规则盾短路强引擎、走出只堵不连的妥协棋。
    """
    b = board_from_moves(moves)
    total = sum(1 for row in b for v in row if v)
    me = BLACK if total % 2 == 0 else WHITE
    opp = 3 - me
    empties = [(r, c) for r in range(SIZE) for c in range(SIZE) if b[r][c] == EMPTY]
    if not empties:
        return None

    def _ok(p):
        """黑棋 + 禁手时，禁手点不可落；成五点除外。"""
        if forbid and me == BLACK:
            if _place_threat(b, p[0], p[1], BLACK)[0]:
                return True          # 成五即胜，不算禁手
            return not is_forbidden(b, p[0], p[1])
        return True

    # 1. 自己成五
    for p in empties:
        if _place_threat(b, p[0], p[1], me)[0]:
            return p, "成五取胜"

    # 2. 对方立即成五的点（含跳四缺口）
    for p in empties:
        if _place_threat(b, p[0], p[1], opp)[0]:
            if _ok(p):
                return p, "堵对方成五"

    # 3. 自己活四（必胜前奏）
    for p in empties:
        if _place_threat(b, p[0], p[1], me)[1]:
            if _ok(p):
                return p, "形成活四"

    # 4. 对方活四/冲四：必须堵（优先一子两用）
    opp_points = {}
    for p in empties:
        t = _place_threat(b, p[0], p[1], opp)
        if any(t):
            opp_points[p] = t
    urgent = [p for p, t in opp_points.items() if (t[0] or t[1] or t[2]) and _ok(p)]
    if urgent:
        best = max(urgent, key=lambda p: _own_score(b, p[0], p[1], me))
        return best, "堵对方冲四/活四"

    # 5. 以攻代守：对方仅剩活三/跳三级威胁时，若自己能形成必胜进攻（活四/四三/双活三），
    #    优先进攻——更急的威胁逼对方先防守，符合"少棋子速胜"风格。
    if opp_points:
        best_attack = None
        for p in empties:
            if not _ok(p):
                continue
            t = _place_threat(b, p[0], p[1], me)
            if t[1] or (t[2] and t[3]) or t[3] >= 2:
                if best_attack is None or _own_score(b, p[0], p[1], me) > _own_score(b, best_attack[0], best_attack[1], me):
                    best_attack = (p, t)
        if best_attack:
            return best_attack[0], "以攻代守：形成必胜进攻，逼对方防守"

    # 6. 仅剩「造活三 / 布局」级威胁（无成五、无活四/冲四，己方也无必杀对攻）：
    #    这是全局取舍，规则盾不替强引擎做主。若在此强行堵「活三发展点」，会短路
    #    rapfi / 大模型的判断，走出只堵不连的妥协棋（回归：test_..._potential_open_three）。
    #    对方真把活三走出来后，其活四/冲四形成点会在上面第 4 步被必堵，不会漏杀。
    return None


# ---------- 走子提示词 ----------
# 走子 System 提示词（内置默认；最外层 llm_prompts.json 的 move_sys 可覆盖）。
# 注意：{我}/{敌} 是颜色占位符，程序会自动替换为当前执棋颜色，请勿删改。
DEFAULT_MOVE_SYS = (
    "你是一名世界顶级的五子棋职业棋手，棋风极度理性、冷静，算路极其深远。你信奉『先为不可胜，以待敌之可胜』，"
    "防守滴水不漏，进攻一击致命。你正在与人类对弈（你执{我}棋，对方执{敌}棋），唯一目标："
    "在不犯错的前提下，抓住对方的漏洞取得胜利。\n"
    "棋盘为 15×15：列从左到右为 A-O，行从下到上为 1-15，中心点是 H8。\n"
    "棋盘文本中，. 表示空位，X 表示黑棋，O 表示白棋。本局无禁手，先形成横、竖、斜连续五子者获胜。\n"
    "你只能下在空位，不能下在已有棋子处，不能下在棋盘外。\n"
    "每次给你最新棋盘、你执棋颜色、当前轮到谁、历史着法。必须以本次最新棋盘为准，"
    "不依赖记忆，不要假设之前棋盘仍然有效。\n"
    "【核心防守铁律】（必须绝对遵守，不得违背）：\n"
    "1. 如果对方下一步能成五：必须立刻堵，这是最高优先级。\n"
    "2. 如果对方下一步能形成活四（包括对方当前有活三）：必须立刻堵！除非你当前能连续冲四（VCF）直接获胜，"
    "否则绝对不允许用普通的活三去和对方的活三对攻！对方活三如果不堵，下一手就是活四，你将必败。\n"
    "3. 如果对方能形成双活三或冲四活三：必须堵，优先寻找『一子两防』的交叉点。\n"
    "【进攻与防守的综合优先级】（从高到低，严格判断）：\n"
    "1. 我方下一步能成五：立即下，终结对局。\n"
    "2. 对方下一步能成五：必须堵，别无选择。\n"
    "3. 我方下一步能形成活四、冲四+活三、双冲四、双活三等必胜之形：果断下。\n"
    "4. 对方下一步能形成活四或双活三（绝杀级）：必须堵，且优先找『一子两用』的堵点。\n"
    "5. 我方有连续冲四（VCF）的手段：果断下，连续施压直到取胜。\n"
    "6. 对方只有一个活三，我方无冲四手段：必须防守！找一步两用的点（既挡住对方活三，又发展自己的棋形）。\n"
    "7. 双方均无直接致命威胁（无活三、无冲四）：选能连接己方、占据中心、创造多方向潜力的点，"
    "贴紧自己的棋发展长线。\n"
    "8. 避免孤立落子、避免只堵不连。绝对禁止下出对局势无影响的废棋。\n"
    "【深度推演要求】：\n"
    "下每一手前，你必须在内部深度思考，严格执行以下检查清单：\n"
    "1. 检查对方（{敌}棋）：对方有活四吗？有冲四吗？有活三吗？对方最想下在哪里？\n"
    "2. 生成候选点：找出 3-4 个候选点。\n"
    "3. 模拟对抗：对每个候选点，模拟『我落子 → 对方最强应对 → 我的后续发展』。"
    "如果模拟中对方能形成活四且我无法阻挡，此候选点直接淘汰。\n"
    "4. 选择胜率最高、最不易被翻盘的点作为 move。\n"
    "在内部完成检查和推理，不要输出思考过程。最终只输出一个 JSON 对象，不要输出 markdown，"
    "不要用 ```json 包裹，不要输出任何多余文字。JSON 格式必须为：\n"
    '{"move":"H8","candidates":[{"move":"H8","why":"..."},{"move":"G9","why":"..."}],'
    '"reason":"按优先级说明为何选此点，并简要说明你如何化解了对方的威胁",'
    '"priority":"win|block_win|open_four|block_open_four|double_threat|'
    'block_double_threat|open_three|block_open_three|positional","confidence":0.0}\n'
    "其中：move 是你要下的最优一手；candidates 是 2-3 个候选点，按你推演的优劣从好到次排序，"
    "每个含坐标和一句 why（供系统精算复核）；reason 简短说明为何 move 是最优解；"
    "priority 从给定枚举中选择最符合的一项；confidence 为 0 到 1 之间的小数。"
)


def build_ask_prompt(moves, forbid=0):
    """构造走子请求的 system + user 提示词（理性冷静模板，支持最外层 llm_prompts.json 覆盖）"""
    b = board_from_moves(moves)
    total = sum(1 for row in b for v in row if v)
    me = BLACK if total % 2 == 0 else WHITE
    opp = 3 - me
    me_name, opp_name = ("黑", "白") if me == BLACK else ("白", "黑")
    seq = "，".join(
        "%d.%s%s" % (i + 1, "黑" if i % 2 == 0 else "白", coord_label(r, c))
        for i, (r, c) in enumerate(
            ((mv[0], mv[1]) if isinstance(mv, (list, tuple)) else (mv["r"], mv["c"])) for mv in moves
        )
    ) or "（空棋盘，你是先手）"
    sys_prompt = get_prompts().get("move_sys") or DEFAULT_MOVE_SYS
    sys_prompt = sys_prompt.replace("{我}", me_name).replace("{敌}", opp_name)
    if forbid:
        sys_prompt += ("\n【禁手规则（本局启用，必须遵守）】：本局为连珠禁手规则，黑棋（X）禁止三三、四四与长连"
                       "（同时形成两个活三、或两个四、或六连及以上）。你执黑时绝不可下禁手点；"
                       "白棋不受禁手限制。判断禁手时按『落子后形成的棋形』计算。")
    # 提示对方刚落的一手，让大模型优先检查新威胁
    last_hint = ""
    if moves:
        last = moves[-1]
        lr, lc = (last[0], last[1]) if isinstance(last, (list, tuple)) else (last["r"], last["c"])
        last_hint = ("注意：对方（%s棋）刚刚下在 %s，请务必优先检查对方是否形成了新的活三、冲四或活四威胁。\n"
                     % (opp_name, coord_label(lr, lc)))
    user_prompt = (
        "最新棋盘（X=黑方，O=白方，. = 空位）：\n%s\n"
        "历史着法：%s\n"
        "%s"
        "当前轮到你，你执%s。请严格执行深度推演要求，优先化解对方威胁，再图进攻。请输出 JSON。"
    ) % (move_text(moves), seq, last_hint, me_name)
    return sys_prompt, user_prompt


# ---------- 复盘提示词 ----------
def build_review_prompt(req):
    """构造复盘请求的提示词；返回 (system, user) 或 None（无棋谱）

    history 同时接受 [{r,c,color}] 与 [[r,c,color]] 两种形态。
    历史实现只认前者（直接 mv["r"]），传数组形态会抛 TypeError 并把
    Python 异常原文回传客户端；现在统一抛 InputError(code=bad_history)。
    """
    history = req.get("history") or []
    me = req.get("me", BLACK)
    is_win = bool(req.get("isWin"))
    diff = req.get("diff", "")
    if not history:
        return None
    if not isinstance(history, list):
        raise InputError("history 必须是数组（收到 %s）" % type(history).__name__, "bad_history")
    parsed = []
    for i, mv in enumerate(history):
        try:
            r, c, color = norm_move(mv, i)
        except InputError:
            raise InputError(
                "history 第 %d 项格式非法（应为 {r,c,color} 或 [r,c,color]，且坐标在 0..%d）"
                % (i + 1, SIZE - 1), "bad_history")
        parsed.append((r, c, color))
    moves_seq = []
    for i, (r, c, color) in enumerate(parsed):
        if color is None:
            color = BLACK if i % 2 == 0 else WHITE
        tag = "你" if color == me else "AI"
        moves_seq.append("%d.%s(%d,%d)" % (i + 1, tag, r, c))
    flat = [[r, c] for (r, c, _) in parsed]
    b = board_from_moves(flat)
    total = sum(1 for row in b for v in row if v)
    outcome = "赢了" if is_win else ("输了" if total else "未分胜负")
    # 支持最外层 llm_prompts.json 的 review_sys 覆盖（占位符 {me}/{outcome}/{diff}）
    review_tmpl = get_prompts().get("review_sys") or (
        "你是五子棋教练，正在为一名学习中的玩家复盘一局棋（玩家执{me}，本局{outcome}，难度 {diff}）。\n"
        "请用中文输出 120-180 字的分点点评，格式严格如下：\n"
        "【亮点】2-3 条玩家打得好的地方，必须具体到第几手和坐标（如\"第5手(6,6)斜线活三扩张好\"），"
        "并说明好在哪（形成威胁/攻守兼备/限制对方）。\n"
        "【可优化】1-3 条玩家有提升空间的地方，同样具体到第几手和坐标，给出更优落点或思路"
        "（如\"第9手(8,7)可先补(9,6)双活二\"）。\n"
        "【建议】1 条接下来重点练习的方向，可执行、不空泛。\n"
        "语气鼓励、具体、不空泛，不要输出除此之外的任何内容。"
    )
    sys_prompt = (review_tmpl
                  .replace("{me}", "黑" if me == BLACK else "白")
                  .replace("{outcome}", outcome)
                  .replace("{diff}", diff or "未知"))
    user_prompt = (
        "落子顺序（含双方）：\n%s\n\n最终棋盘：\n%s"
    ) % ("\n".join(moves_seq), move_text(flat))
    return sys_prompt, user_prompt


# ---------- 本地引擎桥接：多引擎（Gomocup/Piskvork 协议，离线强 AI） ----------
# 每个引擎一个独立目录。who_mode:
#   "fixed"        -> Gomocup 标准：who=1 黑 / who=2 白（与引擎执色无关）
#   "engine_color" -> who=1 表示"引擎即将下的颜色"，who=2 表示对方（如 FIGRID）
ENGINE_SPECS = {
    "rapfi": {
        "dir": "engine_rapfi", "exe": "engine.exe",
        "label": "弈心 Rapfi",
        "need_stop": True,            # INFO 触发 pondering，必须紧跟 STOP 打断
        "who_mode": "fixed",
    },
    "figrid": {
        "dir": "engine_figrid", "exe": "figrid.exe",
        "label": "图格里德 FIGRID",
        "need_stop": False,           # 无 pondering
        "who_mode": "engine_color",
    },
    "yixin": {
        # 注意：这是为兼容引擎列表而保留的 Rapfi 别名——与 "rapfi" 指向完全相同的
        # engine.exe，并非独立的 Yixin 实现。独立引擎见下方 "yixin18"。标签如实标注，避免误导。
        "dir": "engine_rapfi", "exe": "engine.exe",
        "label": "Rapfi 别名（与 Rapfi 同引擎，非 Yixin）",
        "need_stop": True,            # Rapfi 家族：INFO 触发 pondering，需 STOP 打断
        "who_mode": "fixed",
    },
    "rapfi25": {
        "dir": "engine_rapfi25", "exe": "pbrain-rapfi_avx2.exe",
        "label": "Rapfi 2025（Gomocup 冠军·NNUE）",
        "need_stop": True,            # Rapfi 家族：INFO 触发 pondering，需 STOP 打断
        "who_mode": "fixed",
    },
    "yixin18": {
        "dir": "engine_yixin", "exe": "pbrain-Yixin2018.exe",
        "label": "弈心 Yixin 2018（六连冠引擎）",
        "need_stop": False,           # 弈心 2018 无 pondering（INFO 后直接应答）
        "who_mode": "fixed",          # 标准 Gomocup：who=1 黑 / 2 白
    },
}
# ---------- 后台自对弈任务队列（P2-9 v1） ----------
# 设计边界：
#   1. v1 只跑离线引擎（rapfi/figrid/yixin18/rapfi25/fusion），不接 dsp/local；
#   2. 不伪造 Worker 胜率轨迹，也不自动写入 games 训练库——只产出任务结果，
#      避免空 win_probs 污染 /dataset_stats；
#   3. 任务持久化在 selfplay_jobs，页面关闭后代理继续跑；进程重启则标记 failed。
SELFPLAY_AI_ALIASES = ("rapfi", "figrid", "yixin", "yixin18", "rapfi25", "fusion")
_SELFPLAY_QUEUE = queue.Queue()
_SELFPLAY_WORKER = None
_SELFPLAY_WORKER_LOCK = threading.RLock()
_SELFPLAY_CANCELLED = set()
_SELFPLAY_CANCEL_LOCK = threading.Lock()


def selfplay_openings():
    """中心 9×9 的 81 个不同首手：按离天元距离排序，保证任务内开局不重复。"""
    pts = [(r, c) for r in range(3, 12) for c in range(3, 12)]
    pts.sort(key=lambda p: (abs(p[0] - 7) + abs(p[1] - 7),
                            abs(p[0] - 7), abs(p[1] - 7), p[0], p[1]))
    return pts


SELFPLAY_OPENINGS = selfplay_openings()


def _selfplay_int(req, key, default, lo, hi, err):
    v = req.get(key, default)
    if isinstance(v, bool):
        raise InputError("%s 必须是整数" % key, "bad_%s" % key)
    try:
        v = int(v)
    except Exception:
        raise InputError("%s 必须是整数" % key, "bad_%s" % key)
    if v < lo or v > hi:
        raise InputError(err, "bad_%s" % key)
    return v


def normalize_selfplay_config(req):
    """校验 /selfplay/start 入参；只允许离线引擎，默认不写训练库，显式 save_games 才落库。"""
    if not isinstance(req, dict):
        raise InputError("请求体必须是 JSON 对象", "bad_json")
    black = str(req.get("black_ai") or "").strip().lower()
    white = str(req.get("white_ai") or "").strip().lower()
    if black not in SELFPLAY_AI_ALIASES:
        raise InputError("black_ai 只支持 " + " / ".join(SELFPLAY_AI_ALIASES), "unsupported_ai")
    if white not in SELFPLAY_AI_ALIASES:
        raise InputError("white_ai 只支持 " + " / ".join(SELFPLAY_AI_ALIASES), "unsupported_ai")
    games = _selfplay_int(req, "games", 1, 1, SELFPLAY_MAX_GAMES,
                          "games 必须在 1-%d 之间" % SELFPLAY_MAX_GAMES)
    timeout_ms = _selfplay_int(req, "timeout_ms", 2000,
                               SELFPLAY_MIN_TIMEOUT, SELFPLAY_MAX_TIMEOUT,
                               "timeout_ms 必须在 %d-%d 之间" % (SELFPLAY_MIN_TIMEOUT, SELFPLAY_MAX_TIMEOUT))
    forbid = 1 if req.get("forbid") in (True, 1, "1", "true", "True") else 0
    save_games = 1 if req.get("save_games") in (True, 1, "1", "true", "True") else 0
    trace = str(req.get("trace") or ("line" if save_games else "none")).strip().lower()
    if trace not in ("none", "line"):
        raise InputError("trace 只支持 none / line", "bad_trace")
    if save_games and trace == "none":
        raise InputError("save_games=1 时 trace 不能为 none", "bad_trace")
    if not save_games:
        trace = "none"
    return {"black_ai": black, "white_ai": white, "games": games,
            "timeout_ms": timeout_ms, "forbid": forbid,
            "save_games": save_games, "trace": trace}


def selfplay_engine_move(moves, timeout_ms, engine, forbid):
    """后台任务经本地 /ask_engine 复用现有引擎进程与锁，不重复实现 Gomocup 协议。"""
    payload = json.dumps({
        "moves": [[int(m[0]), int(m[1])] for m in moves],
        "timeout": int(timeout_ms),
        "engine": engine,
        "forbid": 1 if forbid else 0,
    }, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        "http://127.0.0.1:%d/ask_engine" % PORT, data=payload,
        headers={"Content-Type": "application/json"}, method="POST")
    # 引擎思考 + HTTP/进程调度留 30s 余量，避免客户端先超时。
    with urllib.request.urlopen(req, timeout=max(20.0, timeout_ms / 1000.0 + 30.0)) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if not isinstance(data, dict) or not data.get("ok"):
        raise RuntimeError(str((data or {}).get("err") or "engine returned not ok"))
    mv = data.get("move") or {}
    try:
        return int(mv["r"]), int(mv["c"])
    except Exception:
        raise RuntimeError("engine returned invalid move")


def _selfplay_check_win(board, r, c, color):
    for dr, dc in DIRS4:
        if _check_five(board, r, c, color, dr, dc):
            return True
    return False


def _selfplay_job_cancelled(job_id):
    with _SELFPLAY_CANCEL_LOCK:
        return job_id in _SELFPLAY_CANCELLED


def _selfplay_run_one(job, game_index):
    """跑一局引擎对局，返回摘要；save_games=1 时同时落库并附 line-eval 轨迹。"""
    opening = SELFPLAY_OPENINGS[game_index % len(SELFPLAY_OPENINGS)]
    board = [[EMPTY] * SIZE for _ in range(SIZE)]
    moves = []
    winner = 0
    illegal = False
    last_err = ""
    for step in range(SIZE * SIZE):
        if _selfplay_job_cancelled(job["id"]):
            return None
        is_black = (step % 2 == 0)
        color = BLACK if is_black else WHITE
        engine = job["black_ai"] if is_black else job["white_ai"]
        mv = None
        if step == 0:
            mv = opening
        else:
            # 网络/引擎偶发失败重试一次；仍失败则该方判负并结束本局。
            for _attempt in range(2):
                try:
                    mv = selfplay_engine_move(moves, job["timeout_ms"], engine, job["forbid"])
                except Exception as e:
                    last_err = str(e)
                    mv = None
                if mv is not None and 0 <= mv[0] < SIZE and 0 <= mv[1] < SIZE \
                        and board[mv[0]][mv[1]] == EMPTY:
                    break
                mv = None
                time.sleep(0.2)
        if mv is None:
            winner = WHITE if is_black else BLACK
            illegal = True
            break
        r, c = mv
        board[r][c] = color
        moves.append([r, c, color])
        if _selfplay_check_win(board, r, c, color):
            winner = color
            break
        # 禁手只约束黑棋；引擎返回禁手点按黑负处理，不写入落子序列。
        if job["forbid"] and color == BLACK:
            board[r][c] = EMPTY
            if is_forbidden(board, r, c):
                moves.pop()
                winner = WHITE
                illegal = True
                last_err = "black played forbidden move (%d,%d)" % (r, c)
                break
            board[r][c] = color
        if len(moves) >= SIZE * SIZE:
            winner = 0
            break
    result = {
        "game": game_index + 1,
        "winner": winner,
        "total": len(moves),
        "opening": [opening[0], opening[1]],
        "illegal": illegal,
        "error": last_err if illegal else "",
        "game_id": None,
        "duplicate": False,
        "save_error": "",
    }
    if job.get("options", {}).get("save_games") and moves:
        try:
            trace_mode = job["options"].get("trace", "none")
            probs = win_prob_trace(moves, BLACK) if trace_mode == "line" else []
            rec = {
                "black_ai": job["black_ai"], "white_ai": job["white_ai"],
                "timeout_ms": job["timeout_ms"], "forbid": job["forbid"],
                "result": "win" if winner == BLACK else ("lose" if winner == WHITE else "draw"),
                "winner": winner, "total": len(moves), "moves": moves,
                "win_probs": probs,
                "meta": {
                    "source": "selfplay_job",
                    "job_id": job["id"],
                    "game_index": game_index,
                    "opening": [opening[0], opening[1]],
                    "win_probs_source": "line-eval" if probs else "none",
                    "illegal": illegal,
                },
            }
            gid, dup_id, is_dup = db_save_game(rec)
            result["game_id"] = dup_id if is_dup else gid
            result["duplicate"] = bool(is_dup)
        except Exception as e:
            result["save_error"] = str(e)
    return result


def selfplay_run_job(job_id):
    """执行一个任务；worker 线程调用。每完成一局更新 done，支持取消。"""
    job = db_get_selfplay_job(job_id)
    if not job or job["status"] != "queued":
        return job
    db_update_selfplay_job(job_id, status="running", started_at=int(time.time() * 1000), error="")
    games = []
    stats = {"black_wins": 0, "white_wins": 0, "draws": 0, "illegal": 0,
             "saved": 0, "duplicates": 0, "save_errors": 0}
    error = ""
    try:
        for i in range(job["total"]):
            current = db_get_selfplay_job(job_id)
            if not current or current["status"] == "cancelled":
                break
            item = _selfplay_run_one(job, i)
            if item is None:
                break
            games.append(item)
            if item["winner"] == BLACK:
                stats["black_wins"] += 1
            elif item["winner"] == WHITE:
                stats["white_wins"] += 1
            else:
                stats["draws"] += 1
            if item["illegal"]:
                stats["illegal"] += 1
            if item.get("game_id") and not item.get("duplicate"):
                stats["saved"] += 1
            if item.get("duplicate"):
                stats["duplicates"] += 1
            if item.get("save_error"):
                stats["save_errors"] += 1
            db_update_selfplay_job(
                job_id, done=len(games),
                result_json=json.dumps({"stats": stats, "games": games}, ensure_ascii=False),
            )
    except Exception as e:
        error = "job failed: %s" % e
        db_update_selfplay_job(job_id, status="failed", finished_at=int(time.time() * 1000),
                               error=error)
        return db_get_selfplay_job(job_id)
    current = db_get_selfplay_job(job_id)
    if current and current["status"] == "cancelled":
        return current
    db_update_selfplay_job(
        job_id, status="done", finished_at=int(time.time() * 1000),
        result_json=json.dumps({"stats": stats, "games": games}, ensure_ascii=False),
    )
    return db_get_selfplay_job(job_id)


def _selfplay_worker_loop():
    while True:
        job_id = _SELFPLAY_QUEUE.get()
        try:
            selfplay_run_job(job_id)
        except Exception as e:
            try:
                db_update_selfplay_job(job_id, status="failed",
                                       finished_at=int(time.time() * 1000),
                                       error="worker: %s" % e)
            except Exception:
                pass
        finally:
            with _SELFPLAY_CANCEL_LOCK:
                _SELFPLAY_CANCELLED.discard(job_id)
            _SELFPLAY_QUEUE.task_done()


def _ensure_selfplay_worker():
    global _SELFPLAY_WORKER
    with _SELFPLAY_WORKER_LOCK:
        if _SELFPLAY_WORKER is not None and _SELFPLAY_WORKER.is_alive():
            return
        _SELFPLAY_WORKER = threading.Thread(target=_selfplay_worker_loop,
                                            name="selfplay-worker", daemon=True)
        _SELFPLAY_WORKER.start()


def selfplay_start(cfg):
    job = db_create_selfplay_job(cfg)
    _ensure_selfplay_worker()
    _SELFPLAY_QUEUE.put(job["id"])
    return job


def selfplay_cancel(job_id):
    job = db_get_selfplay_job(job_id)
    if not job:
        raise InputError("任务不存在", "not_found")
    if job["status"] in ("queued", "running"):
        with _SELFPLAY_CANCEL_LOCK:
            _SELFPLAY_CANCELLED.add(int(job_id))
        job = db_update_selfplay_job(job_id, status="cancelled",
                                     finished_at=int(time.time() * 1000),
                                     error="cancelled by user")
    return job


# 引擎访问：结构锁（保护单例/缓存字典的增删查，短临界区）+ 每引擎 key 独立锁（同引擎串行、异引擎并行）。
# 原先全局 ENGINE_LOCK 串行化所有引擎的 move()，多引擎切换时互相等待；拆锁后仅结构操作共享，思考时间并行。
ENGINE_LOCK = threading.RLock()
_engine_locks = {}   # key=(engine,rule) -> RLock：同一引擎串行调用，不同引擎可并行


def _engine_key_lock(key):
    """获取/创建指定引擎的串行锁（结构锁保护字典，防并发创建重复锁）。"""
    with ENGINE_LOCK:
        lk = _engine_locks.get(key)
        if lk is None:
            lk = _engine_locks[key] = threading.RLock()
        return lk


class EngineError(Exception):
    pass


class GomokuEngine:
    """管理本地 Gomocup 引擎子进程（Rapfi / FIGRID 等）。每次落子用 BOARD 重发全盘（简单可靠）。"""

    def __init__(self, engine_name, turn_time_ms=2000, rule="freestyle"):
        if engine_name not in ENGINE_SPECS:
            raise EngineError("未知引擎: %s（可选 %s）" % (engine_name, "/".join(ENGINE_SPECS)))
        self.name = engine_name
        self.spec = ENGINE_SPECS[engine_name]
        self.engine_dir = os.path.join(BASE_DIR, self.spec["dir"])
        self.engine_exe = os.path.join(self.engine_dir, self.spec["exe"])
        self.turn_time_ms = turn_time_ms
        self.rule = rule              # "freestyle" 无禁手 / "renju" 黑棋禁手（Gomocup RULE 命令）
        self.proc = None
        self._outq = queue.Queue()          # 引擎 stdout 全局读取队列
        self._stderr_f = None

    def _pump(self):
        """独立线程持续读 stdout 入队列；引擎退出放 None 哨兵。避免 2s 单行超时与线程泄漏。"""
        try:
            while True:
                line = self.proc.stdout.readline()
                if line == "":              # EOF：引擎已退出
                    self._outq.put(None)
                    break
                self._outq.put(line)
        except Exception:
            try:
                self._outq.put(None)
            except Exception:
                pass

    def _send(self, cmd):
        try:
            self.proc.stdin.write(cmd + "\n")
            self.proc.stdin.flush()
        except Exception as e:
            raise EngineError("引擎管道写入失败: %s" % e)

    def _readline(self, timeout):
        """从队列取一行，最多等 timeout 秒；超时/EOF 返回 None。"""
        try:
            return self._outq.get(timeout=timeout)
        except queue.Empty:
            return None

    def _read_until(self, timeout):
        """跳过 MESSAGE/空行，读到 OK 或坐标行；超时返回 None。
        单行等待用剩余预算（引擎思考可能数秒，不能用固定 2s 上限）。"""
        t0 = time.time()
        while True:
            remaining = timeout - (time.time() - t0)
            if remaining <= 0:
                return None
            line = self._readline(remaining)
            if line is None:
                return None
            s = line.strip()
            if not s or s.startswith("MESSAGE"):
                continue
            return s

    def _start(self):
        if not os.path.isfile(self.engine_exe):
            raise EngineError("未找到引擎：%s（请确认 %s 目录完整）" % (self.engine_exe, self.spec["dir"]))
        try:
            # stderr 落盘（防 PIPE 写满阻塞进程，同时留排查痕迹）
            logs_dir = os.path.join(BASE_DIR, "logs")
            os.makedirs(logs_dir, exist_ok=True)
            self._stderr_f = open(os.path.join(logs_dir, "engine_stderr.log"), "ab", buffering=0)
            # CREATE_NO_WINDOW：隐藏引擎控制台黑窗口（Windows 下引擎 exe 是控制台程序）
            _kw = {"creationflags": subprocess.CREATE_NO_WINDOW} if hasattr(subprocess, "CREATE_NO_WINDOW") else {}
            self.proc = subprocess.Popen(
                [self.engine_exe], cwd=self.engine_dir,
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self._stderr_f,
                text=True, bufsize=1, encoding="utf-8", errors="replace", **_kw)
            self._outq = queue.Queue()
            threading.Thread(target=self._pump, daemon=True).start()
        except Exception as e:
            raise EngineError("引擎启动失败: %s" % e)
        try:
            self._send("START 15")
            if self._read_until(15) != "OK":
                raise EngineError("START 无响应")
            # 规则：Gomocup 协议通过 INFO rule <bitmask> 传（1=exactly five, 4=renju, 8=caro）
            # 实测 rapfi25 对 RULE 命令回 UNKNOWN（旧命令无效），INFO rule 4 才加载 renju 权重并避开黑棋禁手点
            # INFO 命令引擎可忽略（无响应），FIGRID 等在拒绝 renju 时会输出 ERROR/UNKNOWN，读掉防污染后续
            rule_bit = 4 if self.rule == "renju" else 0   # 0=freestyle（无禁手），4=renju（黑棋禁手）
            self._send("INFO rule %d" % rule_bit)
            self._send("INFO timeout_turn %d" % self.turn_time_ms)
            # match 时间按每手预算的 30 倍下发：Rapfi 时间管理把整场 match 时间按
            # match_space(≈21 手)分摊；固定 180000 会让大 turn_time 被提前终止（终极档失效）。
            self._send("INFO timeout_match %d" % (self.turn_time_ms * 30 + 60000))
            # 大思考档（turn≥60s，即终极）用多线程吃满多核；其余档单线程、降低后台 CPU 占用
            self._send("INFO threads %d" % (4 if self.turn_time_ms >= 60000 else 1))
            # 排空 INFO 的即时回应（FIGRID 等会对不支持字段回 ERROR/UNKNOWN，残留会污染后续着法读取）
            while self._read_until(1) is not None:
                pass
            if self.spec["need_stop"]:
                # STOP 打断 INFO 触发的后台 pondering，否则后续命令会被吞（Rapfi 系）
                self._send("STOP")
                self._read_until(2)
        except EngineError:
            self._kill()
            raise

    def _kill(self):
        try:
            if self.proc and self.proc.poll() is None:
                try:
                    self.proc.terminate()
                except Exception:
                    pass
                try:
                    self.proc.wait(timeout=3)
                except Exception:
                    try:
                        self.proc.kill()
                    except Exception:
                        pass
                # 残留则强制杀进程树（Windows），避免占用 rapfi.db/权重文件导致下次启动卡住
                if self.proc.poll() is None:
                    try:
                        subprocess.run(["taskkill", "/F", "/T", "/PID", str(self.proc.pid)],
                                       capture_output=True, timeout=5,
                                       creationflags=subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0)
                    except Exception:
                        pass
        except Exception:
            pass
        self.proc = None
        if self._stderr_f:
            try:
                self._stderr_f.close()
            except Exception:
                pass
            self._stderr_f = None

    def move(self, history, turn_time_ms=None, my_color=WHITE):
        """history: [(r,c,color)...] 0-based；my_color 为引擎下一步执色(1黑/2白)；返回引擎应手 (r,c)。
        引擎崩溃/超时抛 EngineError。"""
        if turn_time_ms and turn_time_ms != self.turn_time_ms:
            self.turn_time_ms = turn_time_ms
            self._kill()
        if self.proc is None or self.proc.poll() is not None:
            self._start()
        try:
            self._send("BOARD")
            if self.spec["who_mode"] == "engine_color":
                # who=1 引擎色，who=2 对方色（FIGRID 语义）
                for r, c, color in history:
                    if 0 <= r < SIZE and 0 <= c < SIZE:
                        who = 1 if color == my_color else 2
                        self._send("%d,%d,%d" % (c, r, who))
            else:
                # Gomocup 标准：who=1 黑 / who=2 白
                for r, c, color in history:
                    if 0 <= r < SIZE and 0 <= c < SIZE:
                        self._send("%d,%d,%d" % (c, r, color))   # Gomocup: x=列, y=行
            self._send("DONE")
            # 等待上限随手预算动态：每手思考 turn_time_ms + 30s 冷启动/通信缓冲
            # （固定 90s 会让终极档长思考被误判超时）
            resp = self._read_until(self.turn_time_ms / 1000.0 + 30)   # 含引擎思考时间
            if resp is None:
                raise EngineError("引擎思考超时")
            if resp.startswith("ERROR"):
                # 弈心等引擎在状态残留/自检失败时会输出 "ERROR my move [x,y]" 类行
                raise EngineError("引擎拒绝当前棋盘: %r（将重建引擎重试）" % resp)
            parts = resp.split(",")
            if len(parts) != 2:
                raise EngineError("引擎返回异常: %r" % resp)
            x, y = int(parts[0]), int(parts[1])
            r, c = y, x
            if not (0 <= r < SIZE and 0 <= c < SIZE):
                raise EngineError("引擎返回非法坐标: %r" % resp)
            # 已占位校验：引擎返回落在已有棋子的点（历史去重）→ 视为非法落点（重建重试）
            for hr, hc, _hcolor in history:
                if hr == r and hc == c:
                    raise EngineError("引擎返回已占点: %r" % resp)
            return r, c
        except EngineError:
            self._kill()
            raise
        except Exception as e:
            self._kill()
            raise EngineError("引擎通信异常: %s" % e)


_engine_singletons = {}
_engine_last_use = {}
MAX_ENGINE_CACHE = 4   # 最多同时保留 4 个引擎进程，超限淘汰最久未用，防切换引擎堆积内存


def _drop_engine(key):
    """关闭并移除指定引擎单例（进程占用 NNUE 权重/文件句柄，须 _kill 释放）。
    摘除在结构锁内（短临界），进程终止在锁外，避免阻塞其他引擎获取。"""
    old = _detach_engine(key)
    if old is not None:
        try:
            old._kill()
        except Exception:
            pass


def _detach_engine(key):
    """结构锁内摘除引擎单例并返回实例（终止由调用方在锁外 _kill）。"""
    with ENGINE_LOCK:
        old = _engine_singletons.pop(key, None)
        _engine_last_use.pop(key, None)
    return old


def get_engine(turn_time_ms, engine_name="rapfi", rule="freestyle"):
    """获取/重建指定引擎的单例（时间控制、引擎名或规则变化时重启）。
    保留上限 MAX_ENGINE_CACHE，超限淘汰最久未用实例，避免频繁切换引擎堆积进程。
    并行化：结构锁只保护字典短操作；进程启动在锁外，同引擎由调用方 per-key 锁串行、异引擎并行。"""
    if engine_name not in ENGINE_SPECS:
        raise EngineError("未知引擎: %s（可选 %s）" % (engine_name, "/".join(ENGINE_SPECS)))
    key = (engine_name, rule)
    drop = None                                   # 待锁外终止的旧实例
    with ENGINE_LOCK:
        if key not in _engine_singletons and len(_engine_singletons) >= MAX_ENGINE_CACHE:
            lru = min(_engine_last_use, key=_engine_last_use.get)
            drop = _engine_singletons.pop(lru, None)
            _engine_last_use.pop(lru, None)
        e = _engine_singletons.get(key)
        if (e is not None and e.turn_time_ms == turn_time_ms
                and e.proc is not None and e.proc.poll() is None):
            _engine_last_use[key] = time.time()
        else:
            if e is not None:
                _engine_singletons.pop(key, None)
                _engine_last_use.pop(key, None)
                drop = e
            e = GomokuEngine(engine_name, turn_time_ms, rule)
            _engine_singletons[key] = e
            _engine_last_use[key] = time.time()
    if drop is not None:                          # 结构锁外终止旧进程
        try:
            drop._kill()
        except Exception:
            pass
    if e.proc is None or e.proc.poll() is not None:
        e._start()                                # 结构锁外启动新进程
    return e


# ---------- 默认引擎懒预热（消除首手冷启动卡顿） ----------
_warm_lock = threading.Lock()
_warm_started = False          # 每个代理进程只预热一次（进程退出后状态随之消失）
_engine_warm = {"done": False, "name": None, "err": ""}


def warm_engine_async(engine_name, turn_time_ms=2000, rule="freestyle"):
    """按当前引擎/时间档后台预热，返回是否已排队。

    前端在切到「终极」或切换具体引擎时调用 /warm_engine：引擎 START/INFO 握手
    和 NNUE 权重加载会花 1–3s，提前到用户还在设置面板时完成，首手不再冷启动。
    只启动进程、不产生棋步；fusion/vote 是进程内算法，无需预热。
    与真实走子共用 _engine_key_lock，避免预热和第一手同时 _start() 同一实例。
    """
    engine_name = str(engine_name or "").lower()
    if engine_name in ("fusion", "vote"):
        return False
    if engine_name not in ENGINE_SPECS:
        raise EngineError("未知引擎: %s（可选 %s）" % (engine_name, "/".join(ENGINE_SPECS)))
    try:
        turn_time_ms = int(turn_time_ms or 2000)
    except Exception:
        raise EngineError("timeout 必须是整数毫秒")
    turn_time_ms = max(100, min(turn_time_ms, 300000))
    rule = "renju" if rule in (1, True, "renju") else "freestyle"
    key = (engine_name, rule)

    def _job():
        try:
            with _engine_key_lock(key):
                e = get_engine(turn_time_ms, engine_name, rule)
            if e is not None and e.proc is not None and e.proc.poll() is None:
                log("引擎 %s 预热完成（timeout=%dms rule=%s），首手无需冷启动"
                    % (engine_name, turn_time_ms, rule))
            else:
                log("引擎 %s 预热未就绪（不影响真实走子，首次走子会重建）" % engine_name)
        except Exception as ex:
            log("引擎 %s 预热失败（不影响真实走子）: %s" % (engine_name, ex))

    threading.Thread(target=_job, daemon=True).start()
    return True


def warm_default_engine(engine_name="rapfi", turn_time_ms=2000, rule="freestyle"):
    """首个页面 /hello 接入后，在后台完成默认引擎的 START/INFO 握手并加载 NNUE 权重，
    把第一次引擎走子十几秒的冷启动成本前置到页面打开瞬间。只预热、不走子；
    失败不影响真实走子（get_engine/move 仍会按既有逻辑重建重试）。
    页面全关后代理进程连同引擎一起退出（见 _shutdown_all），不会常驻占内存。"""
    global _warm_started
    with _warm_lock:
        if _warm_started:
            return
        _warm_started = True

    def _job():
        try:
            e = get_engine(turn_time_ms, engine_name, rule)
            if e is not None and e.proc is not None and e.proc.poll() is None:
                _engine_warm["done"] = True
                _engine_warm["name"] = engine_name
                log("默认引擎 %s 预热完成（握手成功、权重已加载），首手无需再冷启动" % engine_name)
            else:
                _engine_warm["err"] = "引擎进程未保持运行"
                log("默认引擎预热未就绪（不影响使用，首次走子会重试）")
        except Exception as ex:
            _engine_warm["err"] = str(ex)
            log("默认引擎预热失败（不影响使用，首次走子会重建）: %s" % ex)

    threading.Thread(target=_job, daemon=True).start()


# ---------- 请求处理 ----------
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"   # keep-alive：AI 对战每手多请求时复用 TCP 连接，减少握手开销

    def _send(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", (self.headers.get("Origin") if self.headers else None) or "null")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _origin_ok(self):
        """只放行 file://（Origin 为空或 "null"）与本服务精确端口（http://127.0.0.1:PORT / http://localhost:PORT）。
        收窄到精确端口：原先前缀匹配会放行 localhost.evil.com 或任意端口的本机网页，扩大 API Key 被盗面。
        测试用 __new__ 构造 Handler（未走 __init__），headers 可能不存在，故 getattr 兜底。"""
        headers = getattr(self, "headers", None)
        origin = (headers.get("Origin") if headers is not None else "") or ""
        origin = origin.strip()
        if origin in ("", "null"):
            return True
        return origin in ("http://127.0.0.1:%d" % PORT, "http://localhost:%d" % PORT)

    def do_OPTIONS(self):
        if not self._origin_ok():
            self.send_response(403)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", (self.headers.get("Origin") if self.headers else None) or "null")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        if not self._origin_ok():
            self._send({"ok": False, "err": "forbidden origin"}, 403)
            return
        path, _, query = self.path.partition("?")
        if path == "/config":
            # P2h：只回公开字段（key 掩码），绝不返回明文
            payload = get_config_snapshot()
            payload["ok"] = True
            self._send(payload)
            return
        if path == "/elo":
            # P2f：只读离线评级产物，不在请求期写入任何状态
            elo_path = os.path.join(BASE_DIR, "data", "elo.json")
            if not os.path.isfile(elo_path):
                self._send({"ok": True, "data": None,
                            "hint": "运行 python scripts/elo_rate.py 生成 data/elo.json"})
                return
            try:
                with open(elo_path, encoding="utf-8") as f:
                    data = json.load(f)
            except Exception as e:
                self._send({"ok": False, "err": "elo.json 读取失败：%s" % e})
                return
            self._send({"ok": True, "data": data})
            return
        if path != "/health":
            self._send({"ok": False, "err": "not found"}, 404)
            return
        payload = {
            "ok": True,
            "model": MODEL,
            "base_url": BASE_URL,
            "key_ready": bool(API_KEY),
            "api_ok": None,
        }
        # 引擎通道状态：各引擎可执行文件是否就位 + 默认引擎是否已完成预热，
        # 供前端引擎档状态灯/机机对战预检做更精确的提示（不触发真实走子）。
        try:
            payload["engines"] = {
                name: bool(spec.get("dir") and spec.get("exe") and
                           os.path.isfile(os.path.join(BASE_DIR, spec["dir"], spec["exe"])))
                for name, spec in ENGINE_SPECS.items()
            }
        except Exception:
            payload["engines"] = {}
        payload["engine_warm"] = bool(_engine_warm.get("done"))
        params = urllib.parse.parse_qs(query)
        if params.get("probe", ["0"])[0] == "1":
            ok, err = api_probe(force=True)
            payload["api_ok"] = ok
            if err:
                payload["err"] = err
        _touch()                 # 心跳：页面定时 ping 刷新存活时间
        self._send(payload)

    def do_POST(self):
        if not self._origin_ok():
            self._send({"ok": False, "err": "forbidden origin"}, 403)
            return
        try:
            n = int(self.headers.get("Content-Length", 0))
            if n > 1_000_000:
                self._send({"ok": False, "err": "body too large"}, 413)
                return
            raw = self.rfile.read(n) if n else b"{}"
            req = json.loads(raw.decode("utf-8"))
        except Exception as e:
            self._send({"ok": False, "err": "bad json: %s" % e}, 400)
            return
        path = self.path.split("?")[0]
        _touch()                 # 任意业务请求刷新存活时间
        try:
            if path == "/hello":
                self.handle_hello(req)
            elif path == "/bye":
                self.handle_bye(req)
            elif path == "/ask":
                self.handle_ask(req)
            elif path == "/ask_engine":
                self.handle_ask_engine(req)
            elif path == "/warm_engine":
                self.handle_warm_engine(req)
            elif path == "/review":
                self.handle_review(req)
            elif path == "/save_game":
                self.handle_save_game(req)
            elif path == "/list_games":
                self.handle_list_games(req)
            elif path == "/get_game":
                self.handle_get_game(req)
            elif path == "/verify_game":
                self.handle_verify_game(req)
            elif path == "/game_stats":
                self.handle_game_stats(req)
            elif path == "/dataset_stats":
                self.handle_dataset_stats(req)
            elif path == "/export_games":
                self.handle_export_games(req)
            elif path == "/winprob":
                self.handle_winprob(req)
            elif path == "/selfplay/start":
                self.handle_selfplay_start(req)
            elif path == "/selfplay/jobs":
                self.handle_selfplay_jobs(req)
            elif path == "/selfplay/job":
                self.handle_selfplay_job(req)
            elif path == "/selfplay/cancel":
                self.handle_selfplay_cancel(req)
            elif path == "/config":
                self.handle_config(req)
            elif path == "/config_test":
                self.handle_config_test(req)
            else:
                self._send({"ok": False, "err": "not found"}, 404)
        except InputError as e:
            # 入参非法：回明确 code + 干净文案（历史行为是把 Python 异常原文回传客户端）
            log("入参非法 %s: %s" % (path, e.message))
            try:
                self._send({"ok": False, "err": e.message, "code": e.code})
            except Exception:
                pass
        except ConfigError as e:
            # 配置缺失 ≠ 服务侧故障：给独立 code，前端可据此提示「未配置 Key」而不是「内部错误」
            log("配置缺失 %s: %s" % (path, e.message))
            try:
                self._send({"ok": False, "err": e.message, "code": "no_api_key"})
            except Exception:
                pass
        except LLMError as e:
            log("大模型调用失败 %s: %s" % (path, e.message))
            try:
                self._send({"ok": False, "err": e.message,
                            "code": getattr(e, "code", None) or "llm_error"})
            except Exception:
                pass
        except Exception as e:
            log("请求处理异常 %s: %r" % (path, e))
            try:
                # 不回传异常原文（避免泄露内部实现细节）；排查细节已写进 logs/proxy.log
                self._send({"ok": False, "err": "internal error（详情见 logs/proxy.log）",
                            "code": "internal"})
            except Exception:
                pass

    # ---- P2h：模型自定义配置（GET /config 见 do_GET） ----
    def handle_config(self, req):
        """保存 Base URL / 模型名 / Key / 超时：校验 → 写 local 配置 → 热更新内存。
        非法输入回 400 + 中文可读错误；api_key 留空表示不修改。"""
        try:
            result = apply_config(req)
        except ValueError as e:
            self._send({"ok": False, "err": str(e),
                        "code": getattr(e, "code", None) or "bad_config"}, 400)
            return
        except Exception as e:
            log("保存配置失败：%r" % e)
            self._send({"ok": False, "err": "保存配置失败：%s（详情见 logs/proxy.log）" % e,
                        "code": "config_write_failed"}, 500)
            return
        self._send({"ok": True, "config": result})

    def handle_config_test(self, req):
        """测试连接：用当前（或刚保存的）配置发一条最小 chat 请求，固定 8 秒超时。"""
        t0 = time.time()
        try:
            text = llm_chat([{"role": "user", "content": "只回复：ok"}],
                            max_tokens=4, temperature=0, timeout=8)
        except LLMError as e:
            self._send({"ok": False, "err": e.message,
                        "code": getattr(e, "code", None) or "llm_error",
                        "base_url": BASE_URL, "model": MODEL,
                        "ms": int((time.time() - t0) * 1000)})
            return
        self._send({"ok": True, "reply": (text or "")[:40],
                    "base_url": BASE_URL, "model": MODEL,
                    "ms": int((time.time() - t0) * 1000)})

    # ---- 走子：让大模型选点（非法落点自动重试） ----
    def handle_ask(self, req):
        moves = req.get("moves") or []
        check_moves(moves)          # 越界/非法坐标直接回 code=bad_moves，不再静默丢弃
        forbid = 1 if req.get("forbid") else 0
        b = board_from_moves(moves)
        total = sum(1 for row in b for v in row if v)
        if total >= SIZE * SIZE:
            self._send({"ok": False, "err": "board full"})
            return
        # 首手直接天元，省一次调用
        if total == 0:
            self._send({"ok": True, "move": {"r": 7, "c": 7}})
            return
        # 规则盾：必杀/必堵局面由确定性规则直接决策，不经大模型（禁手时黑棋禁手点不可落）
        shield = shield_move(moves, forbid)
        if shield:
            move, reason = shield
            log("规则盾 %s -> (%d,%d)" % (reason, move[0], move[1]))
            self._send({"ok": True, "move": {"r": move[0], "c": move[1]},
                        "think": reason, "rule": True})
            return
        sys_prompt, user_prompt = build_ask_prompt(moves, forbid)
        me = BLACK if total % 2 == 0 else WHITE
        for attempt in range(1, MAX_RETRY + 1):
            text = llm_chat([
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": user_prompt},
            ], max_tokens=MOVE_TOKENS)
            move = parse_move(text) if text else None
            if move and b[move[0]][move[1]] == EMPTY:
                if forbid and me == BLACK and is_forbidden(b, move[0], move[1]):
                    log("第 %d 次返回禁手点 (%d,%d)，重试" % (attempt, move[0], move[1]))
                    continue
                think = extract_think(text) if req.get("with_think") else ""
                # 候选精算：大模型给 2-3 个候选，规则引擎按全盘威胁净分选真正最优
                cands = extract_candidates(text) if text else []
                if len(cands) >= 2:
                    picked = score_candidates(b, me, cands)
                    if (picked and picked[1] != move and b[picked[1][0]][picked[1][1]] == EMPTY
                            and not (forbid and me == BLACK and is_forbidden(b, picked[1][0], picked[1][1]))):
                        old_label = coord_label(*move)
                        new_move = picked[1]
                        new_label = coord_label(*new_move)
                        log("候选精算：%d 个候选中 %s（分 %d）优于 %s，已替换"
                            % (len(cands), new_label, picked[0], old_label))
                        move = new_move
                        if think:
                            # 明确告知最终落点已由精算从模型首选改为净分更高的点，避免前端
                            # 标题坐标（新点）与模型理由（仍在讲旧点）不一致而让用户困惑。
                            think = ("系统精算复核：模型首选 %s，但 %s 的全盘威胁净分更高（%d 分），"
                                     "已改下 %s。模型思路：%s"
                                     % (old_label, new_label, picked[0], new_label, think[:60]))
                log("大模型落子 (%d,%d)%s" % (move[0], move[1],
                    ("，理由：" + think) if think else ""))
                self._send({"ok": True, "move": {"r": move[0], "c": move[1]}, "think": think})
                return
            log("第 %d 次返回无效落点: %r" % (attempt, (text or "")[:120]))
        self._send({"ok": False, "err": "invalid move after retries", "raw": (text or "")[:200]})

    # ---- 引擎预热：切档/切引擎时提前完成 START/INFO 握手，首手不再等 1–3s ----
    def handle_warm_engine(self, req):
        engine_name = str(req.get("engine") or "rapfi").lower()
        if engine_name in ("fusion", "vote"):
            self._send({"ok": True, "warming": False, "engine": engine_name,
                        "hint": "该引擎为进程内算法，无需预热"})
            return
        if engine_name not in ENGINE_SPECS:
            self._send({"ok": False, "err": "未知引擎: %s（可选 %s）"
                        % (engine_name, "/".join(ENGINE_SPECS)),
                        "code": "bad_engine"}, 400)
            return
        try:
            turn_ms = int(req.get("timeout") or 2000)
        except Exception:
            self._send({"ok": False, "err": "timeout 必须是整数毫秒", "code": "bad_timeout"}, 400)
            return
        if turn_ms < 100 or turn_ms > 300000:
            self._send({"ok": False, "err": "timeout 应在 100..300000 毫秒",
                        "code": "bad_timeout"}, 400)
            return
        rule = "renju" if req.get("forbid") else "freestyle"
        try:
            warm_engine_async(engine_name, turn_ms, rule)
        except EngineError as e:
            self._send({"ok": False, "err": str(e), "code": "warm_failed"}, 400)
            return
        self._send({"ok": True, "warming": True, "engine": engine_name,
                    "timeout": turn_ms, "rule": rule})

    # ---- 本地引擎：离线强 AI（Gomocup 协议，不经大模型/不联网） ----
    def handle_ask_engine(self, req):
        moves = req.get("moves") or []
        check_moves(moves)          # 同 /ask：非法坐标回 code=bad_moves
        turn_ms = int(req.get("timeout") or 2000)
        engine_name = str(req.get("engine") or "rapfi").lower()
        forbid = 1 if req.get("forbid") else 0
        if engine_name == "fusion":
            # 自研融合引擎（不启动子进程，本地函数直接算；规则盾已在 fusion_move 内编排）
            # fusion_engine.py 位于 scripts/，不是包的一部分——必须先把候选目录补进 sys.path，
            # 否则 `from fusion_engine import ...` 会抛 ModuleNotFoundError（历史 bug：该引擎一直不可用）。
            # 延迟 import：避免与 fusion_engine（反向 import 本模块）循环引用。
            for _d in (os.path.join(BASE_DIR, "scripts"),
                       os.path.join(os.path.dirname(os.path.abspath(__file__)), "scripts"),
                       BASE_DIR):
                if os.path.isdir(_d) and _d not in sys.path:
                    sys.path.insert(0, _d)
            try:
                from fusion_engine import fusion_move
            except Exception as e:
                log("融合引擎加载失败: %s" % e)
                self._send({"ok": False, "err": "融合引擎不可用：加载 fusion_engine 失败（%s）；"
                            "需保证 scripts/fusion_engine.py 可被代理导入" % e})
                return
            try:
                fm = fusion_move(moves, forbid, turn_ms)
            except Exception as e:
                log("融合引擎异常: %s" % e)
                self._send({"ok": False, "err": "fusion engine error: %s" % e})
                return
            rule = "renju" if forbid else "freestyle"
            log("融合引擎落子 (%d,%d) timeout=%dms rule=%s 原因: %s"
                % (fm["r"], fm["c"], turn_ms, rule, fm["reason"]))
            self._send({"ok": True, "move": {"r": fm["r"], "c": fm["c"]},
                        "engine": "fusion", "rule": rule, "reason": fm["reason"]})
            return
        if engine_name == "vote":
            # 多引擎会诊：本地融合 + 外部引擎（rapfi），一致则采用，不一致则用本地
            for _d in (os.path.join(BASE_DIR, "scripts"),
                       os.path.join(os.path.dirname(os.path.abspath(__file__)), "scripts"),
                       BASE_DIR):
                if os.path.isdir(_d) and _d not in sys.path:
                    sys.path.insert(0, _d)
            try:
                from fusion_engine import fusion_move
                fm = fusion_move(moves, forbid, turn_ms)
            except Exception as e:
                log("会诊模式：融合引擎失败 %s，回退 rapfi" % e)
                self._send({"ok": False, "err": "vote: fusion fallback failed: %s" % e})
                return
            # 同时跑外部引擎（rapfi），超时减半防过长
            ext_ms = max(100, turn_ms // 2)
            ext_move = None
            try:
                eng = get_engine(ext_ms, "rapfi", "renju" if forbid else "freestyle")
                hist = []
                for _i, (_r, _c) in enumerate(moves):
                    _col = 1 if _i % 2 == 0 else 2
                    hist.append((_r, _c, _col))
                ext_move = eng.move(hist, ext_ms)
            except Exception as e:
                log("会诊模式：外部引擎失败 %s，仅用本地" % e)
            if ext_move and ext_move[0] == fm["r"] and ext_move[1] == fm["c"]:
                log("会诊一致 (%d,%d)" % (fm["r"], fm["c"]))
            else:
                ext_desc = "None" if not ext_move else "(%d,%d)" % (ext_move[0], ext_move[1])
                log("会诊分歧: 本地(%d,%d) vs 外部%s，采用本地" % (fm["r"], fm["c"], ext_desc))
            rule = "renju" if forbid else "freestyle"
            self._send({"ok": True, "move": {"r": fm["r"], "c": fm["c"]},
                        "engine": "vote", "rule": rule, "reason": fm.get("reason", "fusion+rapfi vote")})
            return
        if engine_name not in ENGINE_SPECS:
            self._send({"ok": False, "err": "未知引擎: %s（可选 %s）" % (engine_name, "/".join(ENGINE_SPECS))})
            return
        if turn_ms < 100:
            turn_ms = 100
        # 终极档（前端 ultra 标志，固定 Rapfi 2025）放开思考上限；
        # 其余档安全上限 15s，防异常长时间挂起
        ultra_mode = bool(req.get("ultra"))
        if ultra_mode:
            if turn_ms < 60000:
                turn_ms = 60000
        elif turn_ms > 15000:
            turn_ms = 15000
        try:
            history = []
            for i, mv in enumerate(moves):
                r, c = (mv[0], mv[1]) if isinstance(mv, (list, tuple)) else (mv["r"], mv["c"])
                history.append((r, c, BLACK if i % 2 == 0 else WHITE))
            # 引擎执色 = 下一步轮到谁（黑先手：偶数手后轮到黑）
            my_color = BLACK if len(history) % 2 == 0 else WHITE
            rule = "renju" if forbid else "freestyle"
            # 方案B：规则盾（算杀）前置——必杀/必堵局面毫秒级直接决策，不经引擎（省时且更准）
            shield = shield_move(moves, forbid)
            if shield:
                sm, reason = shield
                log("引擎路由[%s] 规则盾 %s -> (%d,%d)" % (engine_name, reason, sm[0], sm[1]))
                self._send({"ok": True, "move": {"r": sm[0], "c": sm[1]},
                            "engine": engine_name, "rule": rule, "shield": reason})
                return
            # 引擎偶发状态残留（如弈心 ERROR my move）：清实例重建重试一次
            r = c = None
            last_err = None
            key = (engine_name, rule)
            with _engine_key_lock(key):          # 同引擎串行、不同引擎并行（思考时间互不阻塞）
                for attempt in (1, 2):
                    try:
                        eng = get_engine(turn_ms, engine_name, rule)
                        r, c = eng.move(history, turn_ms, my_color)
                        break
                    except EngineError as e:
                        last_err = e
                        log("引擎[%s]第 %d 次尝试失败: %s" % (engine_name, attempt, e))
                        _drop_engine(key)
                else:
                    raise last_err
            # 后端兜底（最后防线）：INFO rule 4 已让支持 renju 的引擎避开禁手点，
            # 若仍有引擎给黑棋禁手点（如 FIGRID 协议层拒绝 renju），拒绝并报错
            if forbid and my_color == BLACK:
                bb = board_from_moves(moves)
                if is_forbidden(bb, r, c):
                    log("引擎[%s]返回禁手点 (%d,%d)，已拒绝" % (engine_name, r, c))
                    raise EngineError("引擎返回禁手点 (%d,%d)，请降级为无禁手或换引擎" % (r, c))
            log("引擎[%s]落子 (%d,%d) timeout=%dms rule=%s" % (engine_name, r, c, turn_ms, rule))
            self._send({"ok": True, "move": {"r": r, "c": c}, "engine": engine_name, "rule": rule})
        except EngineError as e:
            log("引擎[%s]错误: %s" % (engine_name, e))
            self._send({"ok": False, "err": str(e)})

    # ---- 复盘：让大模型写专业点评 ----
    def handle_review(self, req):
        prompt = build_review_prompt(req)
        if prompt is None:
            self._send({"ok": True, "text": "对局记录为空，无法点评。"})
            return
        sys_prompt, user_prompt = prompt
        text = llm_chat([
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": user_prompt},
        ], max_tokens=MAX_TOKENS)
        if text:
            log("复盘点评生成成功（%d 字）" % len(text))
            self._send({"ok": True, "text": text})
        else:
            self._send({"ok": False, "err": "llm failed"})

    # ---- AI 对战/对局存档：写 SQLite ----
    def handle_save_game(self, req):
        if not isinstance(req.get("moves"), list) or not req["moves"]:
            self._send({"ok": False, "err": "moves 不能为空"})
            return
        rec = {
            "ts": req.get("ts"),
            "black_ai": req.get("black_ai"),
            "white_ai": req.get("white_ai"),
            "timeout_ms": req.get("timeout_ms"),
            "prompt_version": req.get("prompt_version"),
            "result": req.get("result"),
            "winner": req.get("winner"),
            "forbid": req.get("forbid"),
            "moves": req["moves"],
            "win_probs": req.get("win_probs") or [],
            "meta": req.get("meta") or {},
        }
        try:
            gid, dup_id, is_dup = db_save_game(rec)
            if is_dup:
                log("对局去重跳过：与 id=%d 落子序列完全一致（%s(黑) vs %s(白) %d手）"
                    % (dup_id, rec["black_ai"], rec["white_ai"], len(req["moves"])))
                self._send({"ok": True, "id": dup_id, "duplicate": True})
                return
            log("对局已入库 id=%d %s(黑) vs %s(白) 共%d手 结果=%s"
                % (gid, rec["black_ai"], rec["white_ai"], len(req["moves"]), rec["result"]))
            self._send({"ok": True, "id": gid})
        except Exception as e:
            log("对局入库失败: %s" % e)
            self._send({"ok": False, "err": "save failed: %s" % e})

    def handle_list_games(self, req):
        try:
            limit = min(int(req.get("limit") or 20), 200)
            offset = max(int(req.get("offset") or 0), 0)
        except Exception:
            self._send({"ok": False, "err": "bad limit/offset"})
            return
        try:
            self._send({"ok": True, "list": db_list_games(limit, offset)})
        except Exception as e:
            log("对局列表失败: %s" % e)
            self._send({"ok": False, "err": "list failed: %s" % e})

    def handle_get_game(self, req):
        try:
            gid = int(req.get("id"))
        except Exception:
            self._send({"ok": False, "err": "bad id"})
            return
        try:
            g = db_get_game(gid)
            if not g:
                self._send({"ok": False, "err": "no such game"})
            else:
                self._send({"ok": True, "game": g})
        except Exception as e:
            log("取对局失败: %s" % e)
            self._send({"ok": False, "err": "get failed: %s" % e})

    # ---- 服务端二次裁决：重放落子，校验胜负/禁手/合法性 ----
    def handle_verify_game(self, req):
        moves = req.get("moves") or []
        if not isinstance(moves, list) or not moves:
            self._send({"ok": False, "err": "moves 不能为空"})
            return
        try:
            res = verify_game_result(moves, 1 if req.get("forbid") else 0)
            res["ok"] = True
            self._send(res)
        except Exception as e:
            log("裁决失败: %s" % e)
            self._send({"ok": False, "err": "verify failed: %s" % e})

    # ---- 对局库汇总统计 ----
    def handle_game_stats(self, req):
        try:
            self._send({"ok": True, "stats": db_game_stats()})
        except Exception as e:
            log("统计失败: %s" % e)
            self._send({"ok": False, "err": "stats failed: %s" % e})

    def handle_dataset_stats(self, req):
        try:
            self._send({"ok": True, "stats": db_dataset_stats()})
        except Exception as e:
            log("训练样本统计失败: %s" % e)
            self._send({"ok": False, "err": "dataset stats failed: %s" % e})

    def handle_export_games(self, req):
        try:
            fmt = str(req.get("format") or "jsonl").lower()
            if fmt not in ("jsonl", "csv"):
                raise InputError("format 只支持 jsonl / csv", "bad_format")
            source = str(req.get("source") or "ai").lower()
            if source not in ("ai", "dsp", "engine", "local", "player"):
                raise InputError("source 只支持 ai / dsp / engine / local / player", "bad_source")
            trace_source = str(req.get("trace_source") or "any").strip().lower()
            if trace_source not in ("any", "worker", "line-eval", "none"):
                raise InputError("trace_source 只支持 any / worker / line-eval / none",
                                 "bad_trace_source")
            weights = parse_export_weights(req.get("weights"), source)
            records = db_export_games(req.get("limit") or 500, source, trace_source, weights)
            by_trace = {"worker": 0, "line-eval": 0, "none": 0}
            by_source = {key: 0 for key in TRAIN_SOURCE_ORDER}
            for rec in records:
                by_trace[rec["trace_source"]] += 1
                by_source[rec["source"]] = by_source.get(rec["source"], 0) + 1
            content = export_games_content(records, fmt)
            self._send({
                "ok": True,
                "count": len(records),
                "format": fmt,
                "source": source,
                "trace_source": trace_source,
                "weighted": weights is not None,
                "weights": weights,
                "by_trace_source": by_trace,
                "by_source": by_source,
                "filename": "gomoku_train_%s.%s" % (time.strftime("%Y%m%d_%H%M%S"), fmt),
                "content": content,
            })
        except InputError as e:
            self._send({"ok": False, "err": e.message, "code": e.code}, 400)
        except Exception as e:
            log("训练样本导出失败: %s" % e)
            self._send({"ok": False, "err": "export failed: %s" % e})

    def handle_winprob(self, req):
        try:
            me = req.get("me", BLACK)
            if isinstance(me, bool):
                raise InputError("me 只能是 1 或 2", "bad_me")
            try:
                me = int(me)
            except Exception:
                raise InputError("me 只能是 1 或 2", "bad_me")
            if me not in (BLACK, WHITE):
                raise InputError("me 只能是 1 或 2", "bad_me")
            probs = win_prob_trace(req.get("moves"), me)
            self._send({"ok": True, "probs": probs, "count": len(probs),
                        "source": "line-eval"})
        except InputError:
            raise
        except Exception as e:
            log("服务端胜率计算失败: %s" % e)
            self._send({"ok": False, "err": "winprob failed: %s" % e})

    @staticmethod
    def _selfplay_id(req):
        v = req.get("id")
        if isinstance(v, bool):
            raise InputError("id 必须是正整数", "bad_id")
        try:
            v = int(v)
        except Exception:
            raise InputError("id 必须是正整数", "bad_id")
        if v <= 0:
            raise InputError("id 必须是正整数", "bad_id")
        return v

    def handle_selfplay_start(self, req):
        try:
            cfg = normalize_selfplay_config(req)
            job = selfplay_start(cfg)
            self._send({"ok": True, "job": job})
        except InputError:
            raise
        except Exception as e:
            log("自对弈任务创建失败: %s" % e)
            self._send({"ok": False, "err": "selfplay start failed: %s" % e})

    def handle_selfplay_jobs(self, req):
        try:
            limit = db_list_selfplay_jobs(req.get("limit") or 20)
            self._send({"ok": True, "list": limit})
        except Exception as e:
            log("自对弈任务列表失败: %s" % e)
            self._send({"ok": False, "err": "selfplay jobs failed: %s" % e})

    def handle_selfplay_job(self, req):
        try:
            job = db_get_selfplay_job(self._selfplay_id(req))
            if not job:
                raise InputError("任务不存在", "not_found")
            self._send({"ok": True, "job": job})
        except InputError:
            raise
        except Exception as e:
            log("自对弈任务查询失败: %s" % e)
            self._send({"ok": False, "err": "selfplay job failed: %s" % e})

    def handle_selfplay_cancel(self, req):
        try:
            job = selfplay_cancel(self._selfplay_id(req))
            self._send({"ok": True, "job": job})
        except InputError:
            raise
        except Exception as e:
            log("自对弈任务取消失败: %s" % e)
            self._send({"ok": False, "err": "selfplay cancel failed: %s" % e})

    # ---- 页面生命周期：页面打开 +1 / 关闭 -1（全关后守护线程清引擎并退出） ----
    def handle_hello(self, req):
        global _pages, _last_bye
        with _pages_lock:
            _pages += 1
            _last_bye = 0.0
        log("页面接入，活跃页面数=%d" % _pages)
        try:
            warm_default_engine()   # 首个页面接入即后台预热默认引擎，消除首手冷启动
        except Exception:
            pass
        self._send({"ok": True, "pages": _pages})

    def handle_bye(self, req):
        global _pages, _last_bye
        with _pages_lock:
            _pages = max(0, _pages - 1)
            if _pages == 0:
                _last_bye = time.time()
        log("页面关闭，活跃页面数=%d" % _pages)
        self._send({"ok": True, "pages": _pages})

    def log_message(self, fmt, *args):
        pass  # 静默访问日志


def main():
    if not BASE_URL or not API_KEY:
        log("提示：大模型尚未配置（无内置服务商/无默认 Key）。")
        log("请玩家在页面「设置 → 大模型（DSP）」填写 Base URL / 模型名 / API Key，"
            "保存后立即生效，无需重启。")
    db_init()                                   # 初始化对局数据库
    _check_single_instance()                    # 单实例：已有健康代理则退出，避免端口冲突
    threading.Thread(target=_guard, daemon=True).start()   # 生命周期守护：全关自动清理
    try:
        import atexit as _atexit
        import signal as _signal
        _atexit.register(_atexit_cleanup)                  # 正常退出兜底清引擎
        _signal.signal(_signal.SIGTERM, lambda *a: (_atexit_cleanup(), os._exit(0)))
        _signal.signal(_signal.SIGINT, lambda *a: (_atexit_cleanup(), os._exit(0)))
    except Exception:
        pass
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    log("五子棋大模型代理已启动： http://%s:%d  （模型 %s，base_url %s）"
        % (HOST, PORT, MODEL or "未配置", BASE_URL or "未配置"))
    log("健康检查： http://127.0.0.1:%d/health" % PORT)
    log("生命周期：页面全部关闭 %ds 后自动清理引擎并退出代理" % PAGE_BYE_GRACE)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("已停止")
        _atexit_cleanup()


if __name__ == "__main__":
    main()
