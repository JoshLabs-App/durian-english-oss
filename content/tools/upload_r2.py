#!/usr/bin/env python3
"""把 content/build/<ID>/audio/*.m4a 上传到 Cloudflare R2。

App 不再把音频打进包（397 MB 过 Google Play 的 200 MB 上限），改成从 R2 点播 +
本地缓存。这里只上传 m4a：wav 是 TTS 的中间产物（2.2 G），不进 R2 也不进 App。

R2 对象键与 App 里的资源 key 一一对应，方便对照：
    content/build/US-A1-001/audio/full.m4a  ->  lessons/US-A1-001/audio/full.m4a
拼出的 URL 就是  <公开基址>/lessons/US-A1-001/audio/full.m4a

鉴权优先读 ~/.config/cloudflare/token（账户级 API Token `joshlabs-infra`，长期有效），
读不到再回退本机 wrangler 的 OAuth token（几小时就过期）。脚本是增量的，随时重跑
接着传即可。

用法：
    python3 content/tools/upload_r2.py            # 增量上传全部课程
    python3 content/tools/upload_r2.py --only US-A1-001 --only US-A1-002
    python3 content/tools/upload_r2.py --approved-only   # 只传 approved/published
    python3 content/tools/upload_r2.py --dry-run
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ACCOUNT_ID = "YOUR_CLOUDFLARE_ACCOUNT_ID"
BUCKET = os.environ.get("R2_BUCKET", "durianenglish-media")
KEY_PREFIX = "lessons"
API = "https://api.cloudflare.com/client/v4"
TOKEN_FILE = Path.home() / ".config" / "cloudflare" / "token"
WRANGLER_CONFIG = Path.home() / ".wrangler" / "config" / "default.toml"

REPO_ROOT = Path(__file__).resolve().parents[2]
BUILD_DIR = REPO_ROOT / "content" / "build"

# 音频一旦上传就不再原地改（改内容要换文件名），所以可以长缓存。
CACHE_CONTROL = "public, max-age=31536000, immutable"
SHIPPABLE = {"approved", "published"}

_token_lock = threading.Lock()
_token: str | None = None


def read_token(force_reload: bool = False) -> str:
    """取 API token。优先长期有效的账户级 token，回退 wrangler 登录态。

    多线程共用一份；401 时可强制重读（wrangler 那条路径的 token 几小时就过期，
    用户在别的终端刷新后不必重启本脚本）。
    """
    global _token
    with _token_lock:
        if _token is not None and not force_reload:
            return _token
        if TOKEN_FILE.exists():
            value = TOKEN_FILE.read_text(encoding="utf8").strip()
            if value:
                _token = value
                return _token
        try:
            text = WRANGLER_CONFIG.read_text(encoding="utf8")
        except FileNotFoundError:
            sys.exit(f"没有 {TOKEN_FILE}，也没有 {WRANGLER_CONFIG}。"
                     f"把 Cloudflare API Token 写进前者，或跑 `npx wrangler login`。")
        m = re.search(r'oauth_token\s*=\s*"([^"]+)"', text)
        if not m:
            sys.exit(f"{WRANGLER_CONFIG} 里没有 oauth_token，先跑 `npx wrangler login`。")
        _token = m.group(1)
        return _token


def request(method: str, url: str, *, body: bytes | None = None, headers: dict | None = None,
            retries: int = 5) -> dict | bytes:
    """带 401 重取 token、429/5xx 退避的请求。返回解析后的 JSON 或原始 bytes。"""
    for attempt in range(1, retries + 1):
        req = urllib.request.Request(url, data=body, method=method)
        req.add_header("Authorization", f"Bearer {read_token()}")
        for k, v in (headers or {}).items():
            req.add_header(k, v)
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                raw = resp.read()
            try:
                return json.loads(raw)
            except json.JSONDecodeError:
                return raw
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf8", "replace")[:300]
            if e.code == 401:
                # token 过期：重读一次配置文件（用户可能刚在另一个终端刷新过）。
                read_token(force_reload=True)
                if attempt == retries:
                    sys.exit(f"token 无效或已过期（{TOKEN_FILE} / wrangler）。修好后重跑，会接着传。")
            elif e.code in (408, 429, 500, 502, 503, 504):
                if attempt == retries:
                    raise RuntimeError(f"{method} {url} -> {e.code} {detail}")
            else:
                raise RuntimeError(f"{method} {url} -> {e.code} {detail}")
            time.sleep(min(2 ** attempt, 30))
        except (urllib.error.URLError, TimeoutError) as e:
            if attempt == retries:
                raise RuntimeError(f"{method} {url} -> {e}")
            time.sleep(min(2 ** attempt, 30))
    raise RuntimeError("unreachable")


def object_url(key: str) -> str:
    # key 里的 "/" 要保留成路径分隔符，其余字符转义。
    safe = urllib.parse.quote(key, safe="")
    return f"{API}/accounts/{ACCOUNT_ID}/r2/buckets/{BUCKET}/objects/{safe.replace('%2F', '/')}"


def list_existing(prefix: str) -> dict[str, int]:
    """列出 bucket 里已有的对象，返回 key -> size。用来做增量。"""
    found: dict[str, int] = {}
    cursor = ""
    while True:
        qs = {"per_page": "1000", "prefix": prefix}
        if cursor:
            qs["cursor"] = cursor
        url = f"{API}/accounts/{ACCOUNT_ID}/r2/buckets/{BUCKET}/objects?{urllib.parse.urlencode(qs)}"
        data = request("GET", url)
        if not data.get("success"):
            raise RuntimeError(f"列举失败：{data.get('errors')}")
        for obj in data.get("result", []):
            found[obj["key"]] = obj.get("size", -1)
        cursor = (data.get("result_info") or {}).get("cursor") or ""
        if not cursor:
            return found


def collect(only: list[str], approved_only: bool) -> tuple[list[tuple[Path, str]], list[str]]:
    """扫 content/build，返回 [(本地文件, R2 key)] 与跳过的课程 ID。"""
    if not BUILD_DIR.is_dir():
        sys.exit(f"找不到 {BUILD_DIR}")
    items: list[tuple[Path, str]] = []
    skipped: list[str] = []
    for lesson_dir in sorted(p for p in BUILD_DIR.iterdir() if p.is_dir()):
        lesson_id = lesson_dir.name
        if only and lesson_id not in only:
            continue
        meta = lesson_dir / "lesson.json"
        if not meta.exists():
            continue
        if approved_only:
            status = json.loads(meta.read_text(encoding="utf8")).get("status")
            if status not in SHIPPABLE:
                skipped.append(lesson_id)
                continue
        audio_dir = lesson_dir / "audio"
        if not audio_dir.is_dir():
            continue
        for f in sorted(audio_dir.iterdir()):
            # 只传 m4a：wav 是中间产物，2.2 G，不该占 R2 也没人读。
            if f.suffix.lower() != ".m4a" or not f.is_file():
                continue
            items.append((f, f"{KEY_PREFIX}/{lesson_id}/audio/{f.name}"))
    return items, skipped


def upload(path: Path, key: str) -> None:
    request("PUT", object_url(key), body=path.read_bytes(), headers={
        "Content-Type": "audio/mp4",
        "Cache-Control": CACHE_CONTROL,
    })


def human(n: int) -> str:
    for unit in ("B", "K", "M", "G"):
        if n < 1024 or unit == "G":
            return f"{n:.1f}{unit}" if unit != "B" else f"{n}B"
        n /= 1024
    return str(n)


def main() -> None:
    ap = argparse.ArgumentParser(description="上传课程音频到 Cloudflare R2")
    ap.add_argument("--only", action="append", default=[], metavar="LESSON_ID",
                    help="只传指定课程，可重复")
    ap.add_argument("--approved-only", action="store_true",
                    help="只传 status 为 approved / published 的课")
    ap.add_argument("--force", action="store_true", help="忽略增量，全部重传")
    ap.add_argument("--dry-run", action="store_true", help="只看要传什么，不真传")
    ap.add_argument("--concurrency", type=int, default=int(os.environ.get("R2_CONCURRENCY", "8")))
    args = ap.parse_args()

    items, skipped = collect(args.only, args.approved_only)
    total_bytes = sum(p.stat().st_size for p, _ in items)
    print(f"bucket {BUCKET}｜本地待选 {len(items)} 个 m4a，共 {human(total_bytes)}"
          + (f"，跳过未过审 {len(skipped)} 课" if skipped else ""))

    if args.force:
        pending = items
    else:
        print("列举 R2 已有对象…", flush=True)
        existing = list_existing(f"{KEY_PREFIX}/")
        print(f"R2 上已有 {len(existing)} 个对象")
        # 大小不一致也重传：TTS 重跑后同名文件内容会变。
        pending = [(p, k) for p, k in items
                   if existing.get(k, -1) != p.stat().st_size]

    pending_bytes = sum(p.stat().st_size for p, _ in pending)
    print(f"需要上传 {len(pending)} 个，共 {human(pending_bytes)}")
    if not pending or args.dry_run:
        if args.dry_run:
            for p, k in pending[:20]:
                print(f"  would put {k}")
            if len(pending) > 20:
                print(f"  … 还有 {len(pending) - 20} 个")
        return

    done = 0
    failed: list[tuple[str, str]] = []
    lock = threading.Lock()
    started = time.time()

    def worker(item: tuple[Path, str]) -> None:
        nonlocal done
        path, key = item
        try:
            upload(path, key)
        except Exception as e:  # 单个失败不打断整批，最后汇总
            with lock:
                failed.append((key, str(e)[:200]))
        with lock:
            done += 1
            if done % 50 == 0 or done == len(pending):
                elapsed = time.time() - started
                rate = done / elapsed if elapsed else 0
                left = (len(pending) - done) / rate if rate else 0
                print(f"  {done}/{len(pending)}  {rate:.1f}/s  剩约 {left/60:.1f} 分钟",
                      flush=True)

    with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
        list(pool.map(worker, pending))

    print(f"完成：成功 {len(pending) - len(failed)}，失败 {len(failed)}，"
          f"耗时 {(time.time() - started)/60:.1f} 分钟")
    if failed:
        for key, err in failed[:20]:
            print(f"  失败 {key}: {err}")
        print("失败的重跑本脚本即可（增量会自动只补缺的）。")
        sys.exit(1)


if __name__ == "__main__":
    main()
