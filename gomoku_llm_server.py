# -*- coding: utf-8 -*-
"""
gomoku_llm_server.py — 五子棋大模型本地代理（商汤 SenseNova 平台）
============================================================
作用：给 gomoku/index.html 的「大模型」难度档与 AI 复盘点评提供本地转发服务，
      解决浏览器跨域（CORS）与 API Key 泄露问题。

协议（与前端 index.html 完全兼容，v2 增强）：
  GET  /health           → {"ok": true, "model": "...", "key_ready": true|false, "api_ok": null}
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

配置优先级（高到低）：
  环境变量 SENSENOVA_API_KEY / LLM_MODEL / LLM_PORT / LLM_TIMEOUT
  gomoku/llm_config.json 中的 api_key / model / port / timeout
  内置默认值

依赖：Python 3.8+，标准库即可（urllib），无需 pip 安装。
启动：python gomoku_llm_server.py，或双击 start_deepseek.bat / 五子棋.bat
"""
import json
import os
import queue
import sqlite3
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

if getattr(sys, "frozen", False):
    BASE_DIR = os.path.dirname(os.path.abspath(sys.executable))
    OUTER_CONFIG = os.path.join(BASE_DIR, "llm_config.json")
    OUTER_PROMPTS = os.path.join(BASE_DIR, "llm_prompts.json")
else:
    BASE_DIR = os.path.dirname(os.path.abspath(__file__))
    OUTER_CONFIG = os.path.join(os.path.dirname(BASE_DIR), "llm_config.json")
    OUTER_PROMPTS = os.path.join(os.path.dirname(BASE_DIR), "llm_prompts.json")
CONFIG_FILE = os.path.join(BASE_DIR, "llm_config.json")
DB_PATH = os.path.join(BASE_DIR, "gomoku_games.db")
DB_LOCK = threading.Lock()
HOST = "127.0.0.1"
LLM_URL = "https://token.sensenova.cn/v1/chat/completions"
MAX_TOKENS = 512
MOVE_TOKENS = 512
MAX_RETRY = 3
RETRY_BASE_DELAY = 1.0
LLM_LOCK = threading.Lock()
PROBE_CACHE = {"time": 0.0, "ok": False, "err": ""}
PROBE_TTL = 30

SIZE = 15
EMPTY, BLACK, WHITE = 0, 1, 2
LABELS = "ABCDEFGHIJKLMNO"

_LOG_FH = None
_LOG_DIR = os.path.join(BASE_DIR, "logs")
_LOG_PATH = os.path.join(_LOG_DIR, "proxy.log")
_LOG_LIMIT = 2 * 1024 * 1024

def _rotate_log():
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

_pages = 0
_pages_lock = threading.Lock()
_last_seen = time.time()
_started_at = time.time()
_last_bye = time.time()
_shutdown_started = False
PAGE_BYE_GRACE = 5
STARTUP_GRACE = 15
HEARTBEAT_TIMEOUT = 90
GUARD_INTERVAL = 5

def _touch():
    global _last_seen
    _last_seen = time.time()

def _kill_all_engines():
    for k in list(_engine_singletons):
        try:
            _drop_engine(k)
        except Exception:
            pass

def _shutdown_all(reason):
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
    while True:
        time.sleep(GUARD_INTERVAL)
        try:
            with _pages_lock:
                pages = _pages
            now = time.time()
            if pages <= 0 and (now - _started_at > STARTUP_GRACE) and (now - _last_bye > PAGE_BYE_GRACE):
                _shutdown_all("页面全部关闭")
            elif pages > 0 and now - _last_seen > HEARTBEAT_TIMEOUT:
                _shutdown_all("页面心跳超时（可能已崩溃/强制关闭）")
        except Exception:
            pass

def _atexit_cleanup():
    try:
        _kill_all_engines()
    except Exception:
        pass

def db_init():
    try:
        conn = sqlite3.connect(DB_PATH)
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
        cols = [r[1] for r in conn.execute("PRAGMA table_info(games)").fetchall()]
        if "forbid" not in cols:
            conn.execute("ALTER TABLE games ADD COLUMN forbid INTEGER DEFAULT 0")
        if "moves_hash" not in cols:
            conn.execute("ALTER TABLE games ADD COLUMN moves_hash TEXT")
        if "deleted" not in cols:
            conn.execute("ALTER TABLE games ADD COLUMN deleted INTEGER DEFAULT 0")
        conn.commit()
        conn.close()
        return True
    except Exception as e:
        log("数据库初始化失败: %s" % e)
        return False

def moves_hash(moves):
    import hashlib
    try:
        norm = [[int(m[0]), int(m[1]), int(m[2])] for m in moves]
    except Exception:
        return None
    return hashlib.md5(
        json.dumps(norm, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ).hexdigest()

def prompt_version():
    try:
        prompts = get_prompts()
        if isinstance(prompts, dict) and prompts.get("version"):
            return str(prompts["version"])
    except Exception:
        pass
    return "builtin-v3-rational"

def db_save_game(rec):
    mh = moves_hash(rec.get("moves") or [])
    with DB_LOCK:
        conn = sqlite3.connect(DB_PATH)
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
                " result, winner, total, forbid, moves, win_probs, meta, moves_hash, deleted)"
                " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,0)",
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
                    json.dumps(rec.get("meta") or {}, ensure_ascii=False),
                    mh,
                ),
            )
            conn.commit()
            gid = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
            return gid, None, False
        finally:
            conn.close()

def db_list_games(limit=20, offset=0):
    conn = sqlite3.connect(DB_PATH)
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
    conn = sqlite3.connect(DB_PATH)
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

def load_config():
    for path in (CONFIG_FILE, OUTER_CONFIG):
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
    if not os.path.isfile(OUTER_PROMPTS):
        return {}
    try:
        with open(OUTER_PROMPTS, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception as e:
        log("读取提示词配置失败 %s：%s" % (OUTER_PROMPTS, e))
        return {}

def config_str(key, env_name, default):
    value = os.environ.get(env_name, "").strip()
    if value:
        return value
    return str(CONFIG.get(key) or default).strip()

def config_int(key, env_name, default):
    value = os.environ.get(env_name, "").strip()
    if value:
        try:
            return int(value)
        except ValueError:
            log("环境变量 %s 的值 %r 不是合法整数，已忽略" % (env_name, value))
    try:
        return int(CONFIG.get(key, default))
    except (TypeError, ValueError):
        return default

CONFIG = load_config()
PORT = config_int("port", "LLM_PORT", 8766)
API_KEY = config_str("api_key", "SENSENOVA_API_KEY", "")
MODEL = config_str("model", "LLM_MODEL", "deepseek-v4-pro")
TIMEOUT = config_int("timeout", "LLM_TIMEOUT", 90)

class LLMError(Exception):
    def __init__(self, message):
        super().__init__(message)
        self.message = message

def llm_chat(messages, max_tokens=MOVE_TOKENS, temperature=0.3, timeout=TIMEOUT):
    if not API_KEY:
        raise LLMError("未配置 API Key，请修改 gomoku/llm_config.json 后重启服务")
    body = {
        "model": MODEL,
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
        "thinking": {"type": "disabled"},
    }
    data = json.dumps(body).encode("utf-8")
    last_exc = None
    with LLM_LOCK:
        for attempt in range(1, MAX_RETRY + 2):
            req = urllib.request.Request(LLM_URL, data=data, headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + API_KEY,
                "User-Agent": "gomoku-llm-server/2.1",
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
                log("LLM HTTP %s: %s" % (e.code, detail))
                if e.code == 401:
                    raise LLMError("商汤接口返回 401：API Key 无效或已过期")
                if e.code == 429 or e.code >= 500:
                    if attempt > MAX_RETRY:
                        if e.code == 429:
                            raise LLMError("商汤接口返回 429：请求过于频繁（已自动重试 %d 次仍失败）" % MAX_RETRY)
                        raise LLMError("商汤接口返回 %s：服务暂时不可用" % e.code)
                    wait = RETRY_BASE_DELAY * (2 ** (attempt - 1))
                    ra = e.headers.get("Retry-After")
                    try:
                        if ra is not None:
                            wait = max(0.5, min(float(ra), 15))
                    except ValueError:
                        pass
                    log("商汤限流/不可用(HTTP %s)，%.1fs 后重试 %d/%d ..." % (e.code, wait, attempt, MAX_RETRY))
                    time.sleep(wait)
                    continue
                raise LLMError("商汤接口返回 %s：%s" % (e.code, detail))
            except LLMError:
                raise
            except Exception as e:
                last_exc = e
                log("LLM 请求失败: %s" % e)
                if attempt > MAX_RETRY:
                    break
                time.sleep(RETRY_BASE_DELAY * (2 ** (attempt - 1)))
                continue
    raise LLMError("无法连接商汤大模型服务，请检查网络后重试%s"
                   % ("（%s）" % last_exc if last_exc else ""))

def api_probe(force=False):
    now = time.time()
    if not force and now - PROBE_CACHE.get("time", 0.0) < PROBE_TTL:
        return PROBE_CACHE["ok"], PROBE_CACHE["err"]
    if not API_KEY:
        PROBE_CACHE.update(time=now, ok=False,
                           err="未配置 API Key，请修改 gomoku/llm_config.json 后重启服务")
        return PROBE_CACHE["ok"], PROBE_CACHE["err"]
    try:
        llm_chat([{"role": "user", "content": "只回复：ok"}],
                 max_tokens=1, temperature=0,
                 timeout=min(max(TIMEOUT, 5), 12))
        PROBE_CACHE.update(time=time.time(), ok=True, err="")
    except LLMError as e:
        PROBE_CACHE.update(time=time.time(), ok=False, err=e.message)
    return PROBE_CACHE["ok"], PROBE_CACHE["err"]

def board_from_moves(moves):
    b = [[EMPTY] * SIZE for _ in range(SIZE)]
    for i, mv in enumerate(moves):
        r, c = (mv[0], mv[1]) if isinstance(mv, (list, tuple)) else (mv["r"], mv["c"])
        if 0 <= r < SIZE and 0 <= c < SIZE and b[r][c] == EMPTY:
            b[r][c] = BLACK if i % 2 == 0 else WHITE
    return b

def move_text(moves):
    b = board_from_moves(moves)
    lines = ["   " + " ".join(LABELS)]
    for r in range(SIZE):
        lines.append("%2d %s" % (SIZE - r, " ".join({0: ".", 1: "X", 2: "O"}[b[r][c]] for c in range(SIZE))))
    return "\n".join(lines)

def coord_label(r, c):
    return LABELS[c] + str(15 - r)

def parse_move(text):
    if not text:
        return None
    t = text.strip()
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
    m = re.search(r"([A-Oa-o])\s*(\d{1,2})", t)
    if m:
        col = ord(m.group(1).upper()) - ord("A")
        row = 15 - int(m.group(2))
        return (row, col) if 0 <= row < SIZE and 0 <= col < SIZE else None
    m = re.search(r"(\d{1,2})\s*[,，;：\s]\s*(\d{1,2})", t)
    if m:
        r, c = int(m.group(1)), int(m.group(2))
        if 0 <= r < SIZE and 0 <= c < SIZE:
            return (r, c)
        return None
    m = re.search(r"(\d{1,2})\s*(\d{1,2})", t)
    if m:
        r, c = int(m.group(1)), int(m.group(2))
        if 0 <= r < SIZE and 0 <= c < SIZE:
            return (r, c)
    return None

def extract_think(text):
    if not text:
        return ""
    t = text.strip()
    m = re.search(r'"reason"\s*:\s*"([^"]*)"', t)
    if m:
        return m.group(1).strip()
    m = re.search(r'"think"\s*:\s*"([^"]*)"', t)
    if m:
        return m.group(1).strip()
    cleaned = re.sub(r'"move"\s*:\s*(\{[^{}]*\}|\[[^\]]*\]|"[^"]*")', "", t)
    cleaned = re.sub(r'[{}"\n]', " ", cleaned).strip()
    return cleaned[:80] if cleaned else ""

def extract_candidates(text):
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

def board_score(b, me):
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

DIRS4 = ((1, 0), (0, 1), (1, 1), (1, -1))

def _place_threat(b, r, c, color):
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
    t = _place_threat(b, r, c, color)
    if t[0]:
        return 1000
    if t[1]:
        return 500
    if t[2]:
        return 150
    if t[3]:
        return 80
    score = 0
    for dr, dc in DIRS4:
        rr, cc = r + dr, c + dc
        if 0 <= rr < SIZE and 0 <= cc < SIZE and b[rr][cc] == color:
            score += 8
    score += 6 - max(abs(r - 7), abs(c - 7))
    return max(score, 1)

def _has_four_pat(s):
    for i in range(5):
        w = s[i:i + 5]
        if w.count("1") == 4 and w.count("0") == 1:
            return True
    return False

def _has_live_three_pat(s):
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

def shield_move(moves, forbid=0):
    b = board_from_moves(moves)
    total = sum(1 for row in b for v in row if v)
    me = BLACK if total % 2 == 0 else WHITE
    opp = 3 - me
    empties = [(r, c) for r in range(SIZE) for c in range(SIZE) if b[r][c] == EMPTY]
    if not empties:
        return None
    def _ok(p):
        if forbid and me == BLACK:
            if _place_threat(b, p[0], p[1], BLACK)[0]:
                return True
            return not is_forbidden(b, p[0], p[1])
        return True
    for p in empties:
        if _place_threat(b, p[0], p[1], me)[0]:
            return p, "成五取胜"
    for p in empties:
        if _place_threat(b, p[0], p[1], opp)[0]:
            if _ok(p):
                return p, "堵对方成五"
    for p in empties:
        if _place_threat(b, p[0], p[1], me)[1]:
            if _ok(p):
                return p, "形成活四"
    opp_points = {}
    for p in empties:
        t = _place_threat(b, p[0], p[1], opp)
        if any(t):
            opp_points[p] = t
    urgent = [p for p, t in opp_points.items() if (t[0] or t[1] or t[2]) and _ok(p)]
    if urgent:
        best = max(urgent, key=lambda p: _own_score(b, p[0], p[1], me))
        return best, "堵对方冲四/活四"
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
    if opp_points:
        cand = [p for p in opp_points.keys() if _ok(p)]
        cand.sort(key=lambda p: _own_score(b, p[0], p[1], me), reverse=True)
        if not cand:
            return None
        for p in cand:
            b[p[0]][p[1]] = me
            still = False
            for q in empties:
                if q == p:
                    continue
                if any(_place_threat(b, q[0], q[1], opp)):
                    still = True
                    break
            b[p[0]][p[1]] = EMPTY
            if not still:
                return p, "堵对方活三"
        return cand[0], "堵对方活三（妥协）"
    return None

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

def build_review_prompt(req):
    history = req.get("history") or []
    me = req.get("me", BLACK)
    is_win = bool(req.get("isWin"))
    diff = req.get("diff", "")
    if not history:
        return None
    moves_seq = []
    for i, mv in enumerate(history):
        r, c = mv["r"], mv["c"]
        color = mv.get("color", BLACK if i % 2 == 0 else WHITE)
        tag = "你" if color == me else "AI"
        moves_seq.append("%d.%s(%d,%d)" % (i + 1, tag, r, c))
    b = board_from_moves([[m["r"], m["c"]] for m in history])
    total = sum(1 for row in b for v in row if v)
    outcome = "赢了" if is_win else ("输了" if total else "未分胜负")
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
    ) % ("\n".join(moves_seq), move_text([[m["r"], m["c"]] for m in history]))
    return sys_prompt, user_prompt

ENGINE_SPECS = {
    "rapfi": {
        "dir": "engine_rapfi", "exe": "engine.exe",
        "label": "弈心 Rapfi",
        "need_stop": True,
        "who_mode": "fixed",
    },
    "figrid": {
        "dir": "engine_figrid", "exe": "figrid.exe",
        "label": "图格里德 FIGRID",
        "need_stop": False,
        "who_mode": "engine_color",
    },
    "yixin": {
        "dir": "../yixin", "exe": "engine.exe",
        "label": "弈心 Yixin（六冠王·Rapfi 内核）",
        "need_stop": True,
        "who_mode": "fixed",
    },
    "rapfi25": {
        "dir": "engine_rapfi25", "exe": "pbrain-rapfi_avx2.exe",
        "label": "Rapfi 2025（Gomocup 冠军·NNUE）",
        "need_stop": True,
        "who_mode": "fixed",
    },
    "yixin18": {
        "dir": "engine_yixin", "exe": "pbrain-Yixin2018.exe",
        "label": "弈心 Yixin 2018（真六连冠·孙锴原创）",
        "need_stop": False,
        "who_mode": "fixed",
    },
}
ENGINE_LOCK = threading.RLock()
_engine_locks = {}

def _engine_key_lock(key):
    with ENGINE_LOCK:
        lk = _engine_locks.get(key)
        if lk is None:
            lk = _engine_locks[key] = threading.RLock()
        return lk

class EngineError(Exception):
    pass

class GomokuEngine:
    def __init__(self, engine_name, turn_time_ms=2000, rule="freestyle"):
        if engine_name not in ENGINE_SPECS:
            raise EngineError("未知引擎: %s（可选 %s）" % (engine_name, "/".join(ENGINE_SPECS)))
        self.name = engine_name
        self.spec = ENGINE_SPECS[engine_name]
        self.engine_dir = os.path.join(BASE_DIR, self.spec["dir"])
        self.engine_exe = os.path.join(self.engine_dir, self.spec["exe"])
        self.turn_time_ms = turn_time_ms
        self.rule = rule
        self.proc = None
        self._outq = queue.Queue()
        self._stderr_f = None

    def _pump(self):
        try:
            while True:
                line = self.proc.stdout.readline()
                if line == "":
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
        try:
            return self._outq.get(timeout=timeout)
        except queue.Empty:
            return None

    def _read_until(self, timeout):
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
            logs_dir = os.path.join(BASE_DIR, "logs")
            os.makedirs(logs_dir, exist_ok=True)
            self._stderr_f = open(os.path.join(logs_dir, "engine_stderr.log"), "ab", buffering=0)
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
            rule_bit = 4 if self.rule == "renju" else 0
            self._send("INFO rule %d" % rule_bit)
            self._send("INFO timeout_turn %d" % self.turn_time_ms)
            self._send("INFO timeout_match %d" % (self.turn_time_ms * 30 + 60000))
            self._send("INFO threads %d" % (4 if self.turn_time_ms >= 60000 else 1))
            while self._read_until(1) is not None:
                pass
            if self.spec["need_stop"]:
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
        if turn_time_ms and turn_time_ms != self.turn_time_ms:
            self.turn_time_ms = turn_time_ms
            self._kill()
        if self.proc is None or self.proc.poll() is not None:
            self._start()
        try:
            self._send("BOARD")
            if self.spec["who_mode"] == "engine_color":
                for r, c, color in history:
                    if 0 <= r < SIZE and 0 <= c < SIZE:
                        who = 1 if color == my_color else 2
                        self._send("%d,%d,%d" % (c, r, who))
            else:
                for r, c, color in history:
                    if 0 <= r < SIZE and 0 <= c < SIZE:
                        self._send("%d,%d,%d" % (c, r, color))
            self._send("DONE")
            resp = self._read_until(self.turn_time_ms / 1000.0 + 30)
            if resp is None:
                raise EngineError("引擎思考超时")
            if resp.startswith("ERROR"):
                raise EngineError("引擎拒绝当前棋盘: %r（将重建引擎重试）" % resp)
            parts = resp.split(",")
            if len(parts) != 2:
                raise EngineError("引擎返回异常: %r" % resp)
            x, y = int(parts[0]), int(parts[1])
            r, c = y, x
            if not (0 <= r < SIZE and 0 <= c < SIZE):
                raise EngineError("引擎返回非法坐标: %r" % resp)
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
MAX_ENGINE_CACHE = 4

def _drop_engine(key):
    old = _detach_engine(key)
    if old is not None:
        try:
            old._kill()
        except Exception:
            pass

def _detach_engine(key):
    with ENGINE_LOCK:
        old = _engine_singletons.pop(key, None)
        _engine_last_use.pop(key, None)
    return old

def get_engine(turn_time_ms, engine_name="rapfi", rule="freestyle"):
    if engine_name not in ENGINE_SPECS:
        raise EngineError("未知引擎: %s（可选 %s）" % (engine_name, "/".join(ENGINE_SPECS)))
    key = (engine_name, rule)
    drop = None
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
    if drop is not None:
        try:
            drop._kill()
        except Exception:
            pass
    if e.proc is None or e.proc.poll() is not None:
        e._start()
    return e

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _send(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _origin_ok(self):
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
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        if not self._origin_ok():
            self._send({"ok": False, "err": "forbidden origin"}, 403)
            return
        path, _, query = self.path.partition("?")
        if path != "/health":
            self._send({"ok": False, "err": "not found"}, 404)
            return
        payload = {
            "ok": True,
            "provider": "SenseNova",
            "model": MODEL,
            "key_ready": bool(API_KEY),
            "api_ok": None,
        }
        params = urllib.parse.parse_qs(query)
        if params.get("probe", ["0"])[0] == "1":
            ok, err = api_probe(force=True)
            payload["api_ok"] = ok
            if err:
                payload["err"] = err
        _touch()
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
        _touch()
        try:
            if path == "/hello":
                self.handle_hello(req)
            elif path == "/bye":
                self.handle_bye(req)
            elif path == "/ask":
                self.handle_ask(req)
            elif path == "/ask_engine":
                self.handle_ask_engine(req)
            elif path == "/review":
                self.handle_review(req)
            elif path == "/save_game":
                self.handle_save_game(req)
            elif path == "/list_games":
                self.handle_list_games(req)
            elif path == "/get_game":
                self.handle_get_game(req)
            else:
                self._send({"ok": False, "err": "not found"}, 404)
        except Exception as e:
            log("请求处理异常 %s: %r" % (path, e))
            try:
                self._send({"ok": False, "err": "internal error: %s" % e})
            except Exception:
                pass

    def handle_ask(self, req):
        moves = req.get("moves") or []
        forbid = 1 if req.get("forbid") else 0
        b = board_from_moves(moves)
        total = sum(1 for row in b for v in row if v)
        if total >= SIZE * SIZE:
            self._send({"ok": False, "err": "board full"})
            return
        if total == 0:
            self._send({"ok": True, "move": {"r": 7, "c": 7}})
            return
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
                cands = extract_candidates(text) if text else []
                if len(cands) >= 2:
                    picked = score_candidates(b, me, cands)
                    if (picked and picked[1] != move and b[picked[1][0]][picked[1][1]] == EMPTY
                            and not (forbid and me == BLACK and is_forbidden(b, picked[1][0], picked[1][1]))):
                        log("候选精算：%d 个候选中 %s（分 %d）优于 %s，已替换"
                            % (len(cands), coord_label(*picked[1]), picked[0], coord_label(*move)))
                        move = picked[1]
                        if think:
                            think = think[:70] + "（系统精算复核后选优）"
                log("大模型落子 (%d,%d)%s" % (move[0], move[1],
                    ("，理由：" + think) if think else ""))
                self._send({"ok": True, "move": {"r": move[0], "c": move[1]}, "think": think})
                return
            log("第 %d 次返回无效落点: %r" % (attempt, (text or "")[:120]))
        self._send({"ok": False, "err": "invalid move after retries", "raw": (text or "")[:200]})

    def handle_ask_engine(self, req):
        moves = req.get("moves") or []
        turn_ms = int(req.get("timeout") or 2000)
        engine_name = str(req.get("engine") or "rapfi").lower()
        forbid = 1 if req.get("forbid") else 0
        if engine_name == "fusion":
            from fusion_engine import fusion_move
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
        if engine_name not in ENGINE_SPECS:
            self._send({"ok": False, "err": "未知引擎: %s（可选 %s）" % (engine_name, "/".join(ENGINE_SPECS))})
            return
        if turn_ms < 100:
            turn_ms = 100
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
            my_color = BLACK if len(history) % 2 == 0 else WHITE
            rule = "renju" if forbid else "freestyle"
            shield = shield_move(moves, forbid)
            if shield:
                sm, reason = shield
                log("引擎路由[%s] 规则盾 %s -> (%d,%d)" % (engine_name, reason, sm[0], sm[1]))
                self._send({"ok": True, "move": {"r": sm[0], "c": sm[1]},
                            "engine": engine_name, "rule": rule, "shield": reason})
                return
            r = c = None
            last_err = None
            key = (engine_name, rule)
            with _engine_key_lock(key):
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

    def handle_hello(self, req):
        global _pages, _last_bye
        with _pages_lock:
            _pages += 1
            _last_bye = 0.0
        log("页面接入，活跃页面数=%d" % _pages)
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
        pass

def main():
    if not API_KEY:
        log("警告：未检测到 API Key，大模型调用将全部失败。")
        log("请设置系统环境变量 SENSENOVA_API_KEY，或填写 %s 后重启。" % CONFIG_FILE)
    db_init()
    threading.Thread(target=_guard, daemon=True).start()
    try:
        import atexit as _atexit
        import signal as _signal
        _atexit.register(_atexit_cleanup)
        _signal.signal(_signal.SIGTERM, lambda *a: (_atexit_cleanup(), os._exit(0)))
        _signal.signal(_signal.SIGINT, lambda *a: (_atexit_cleanup(), os._exit(0)))
    except Exception:
        pass
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    log("五子棋大模型代理已启动： http://%s:%d  （模型 %s）" % (HOST, PORT, MODEL))
    log("健康检查： http://127.0.0.1:%d/health" % PORT)
    log("生命周期：页面全部关闭 5s 后自动清理引擎并退出代理")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("已停止")
        _atexit_cleanup()

if __name__ == "__main__":
    main()
