#!/usr/bin/env python3
"""Local daily WeChat Moments auto-publisher (no Codex quota required)."""

import argparse
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
DAILY_DIR = DATA_DIR / "daily-moments"
STATE_PATH = DATA_DIR / "state.json"
LOG_PATH = DATA_DIR / "autopublish.log"
HELPER = ROOT / "wechat_ui_helper"
LOCAL_CREATE = ROOT / "local-create.py"
TZ = timezone(timedelta(hours=8))

SLOTS = {
    "14": ("AURA 素白医美", "每日自动发圈 · 素白医美"),
    "22": ("AURA 香水或护肤品", "每日自动发圈 · 香水护肤"),
}


def log(msg: str) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S")
    line = f"[{ts}] {msg}"
    print(line, flush=True)
    with LOG_PATH.open("a", encoding="utf-8") as f:
        f.write(line + "\n")


def notify(title: str, message: str) -> None:
    t = str(title).replace('"', '\\"')
    m = str(message).replace('"', '\\"')
    try:
        subprocess.run(
            ["/usr/bin/osascript", "-e", f'display notification "{m}" with title "{t}" sound name "Glass"'],
            check=False,
            timeout=3,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except Exception:
        pass


def pbcopy(text: str) -> None:
    env = {**os.environ, "LANG": "en_US.UTF-8", "LC_ALL": "en_US.UTF-8"}
    subprocess.run(["/usr/bin/pbcopy"], input=text.encode("utf-8"), env=env, check=True)


def run_helper(*args: str) -> dict | list:
    res = subprocess.run([str(HELPER), *args], capture_output=True, text=True, check=True)
    return json.loads(res.stdout)


def activate_wechat() -> None:
    run_helper("activate")


def ensure_wechat_running() -> None:
    pg = subprocess.run(["/usr/bin/pgrep", "-x", "WeChat"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if pg.returncode != 0:
        subprocess.run(["/usr/bin/open", "-a", "/Applications/WeChat.app"], check=True)
        for _ in range(20):
            time.sleep(0.5)
            if subprocess.run(["/usr/bin/pgrep", "-x", "WeChat"], stdout=subprocess.DEVNULL).returncode == 0:
                break
        time.sleep(1.5)


def find_window(predicate, timeout: float = 0.0) -> dict | None:
    deadline = time.time() + timeout
    while True:
        wins = run_helper("windows")
        for w in wins:
            if predicate(w):
                return w
        if time.time() >= deadline:
            return None
        time.sleep(0.25)


def is_moments_feed(w: dict) -> bool:
    title = w.get("title", "")
    width = w.get("width", 0)
    height = w.get("height", 0)
    if title == "朋友圈" and width >= 400 and height >= 500:
        return True
    return title == "" and 415 <= width <= 520 and 520 <= height <= 620


def is_open_panel(w: dict) -> bool:
    title = w.get("title", "")
    width = w.get("width", 0)
    height = w.get("height", 0)
    if title == "选择文件" and width >= 400:
        return True
    # NSOpenPanel runs in XPC Powerbox (880x448); in launchd its title is redacted to ""
    return title == "" and width >= 720 and 380 <= height <= 520


def is_compose_modal(w: dict) -> bool:
    title = w.get("title", "")
    width = w.get("width", 0)
    height = w.get("height", 0)
    return title in ("朋友圈", "") and 320 <= width <= 405 and 430 <= height <= 540


def is_main_wechat(w: dict) -> bool:
    title = w.get("title", "")
    width = w.get("width", 0)
    height = w.get("height", 0)
    if title == "微信" and width >= 500:
        return True
    return title == "" and width >= 500 and height >= 480 and not is_open_panel(w)


def is_goto_sheet(w: dict, panel: dict) -> bool:
    """Identify the 前往文件夹 sheet attached to the open panel.

    Title may be redacted to "" under launchd (no Screen Recording), so accept both.
    Height lower bound is 40: after pasting a full path the candidate list may shrink.
    """
    title = w.get("title", "")
    width = w.get("width", 0)
    height = w.get("height", 0)
    if title not in ("", "前往文件夹"):
        return False
    if not (380 <= width <= 560):
        return False
    if not (40 <= height <= 420):
        return False
    if is_open_panel(w) or is_main_wechat(w):
        return False
    if w["x"] < panel["x"] - 20:
        return False
    if w["x"] + width > panel["x"] + panel["width"] + 20:
        return False
    if w["y"] < panel["y"] - 20:
        return False
    if w["y"] + height > panel["y"] + panel["height"] + 40:
        return False
    return True


def ensure_wechat_window_visible() -> None:
    ensure_wechat_running()
    # Reopen main window if closed with red X, bring to front, and unminimize any minimized window
    subprocess.run(["/usr/bin/open", "-a", "/Applications/WeChat.app"], check=False, timeout=5)
    time.sleep(0.5)
    activate_wechat()


def open_file_picker() -> dict:
    ensure_wechat_window_visible()

    # Clean up any leftover picker/sheet from a previous aborted run first.
    if find_window(is_open_panel):
        cancel_picker()

    # Fast path: detached 朋友圈 window is already open
    feed = find_window(is_moments_feed, timeout=1.5)
    if feed:
        activate_wechat()
        time.sleep(0.25)
        run_helper("click", str(feed["x"] + feed["width"] - 32), str(feed["y"] + 25), "15")
        panel = find_window(is_open_panel, timeout=2.5)
        if panel:
            return panel

    # Ensure main window is open and switched to 朋友圈
    main_win = find_window(is_main_wechat, timeout=4.0)
    if not main_win:
        # Wait 3.0s and retry the search once before giving up.
        time.sleep(3.0)
        main_win = find_window(is_main_wechat, timeout=2.0)
    if not main_win:
        raise RuntimeError("未找到微信主窗口（请确认微信已登录且未锁屏）")

    activate_wechat()
    time.sleep(0.25)
    try:
        run_helper("menu", "窗口", "朋友圈")
    except Exception:
        pass
    time.sleep(1.0)

    # Re-check if detached 朋友圈 window appeared
    feed = find_window(is_moments_feed, timeout=0.8)
    if feed:
        activate_wechat()
        time.sleep(0.25)
        run_helper("click", str(feed["x"] + feed["width"] - 32), str(feed["y"] + 25), "15")
        panel = find_window(is_open_panel, timeout=2.5)
        if panel:
            return panel

    # Main window Moments header: support both 3-pane (width > 980, right 相册 split open) and 2-pane layouts
    main_win = find_window(is_main_wechat, timeout=2.0) or main_win
    w = main_win["width"]
    cam_candidates = (
        [(548, 26), (w - 73, 26)] if w > 980 else [(w - 73, 26), (548, 26)]
    )
    for round_idx in range(2):
        if round_idx == 1:
            activate_wechat()
            time.sleep(0.25)
            try:
                run_helper("menu", "窗口", "朋友圈")
            except Exception:
                pass
            time.sleep(1.2)
            main_win = find_window(is_main_wechat, timeout=2.0) or main_win
            w = main_win["width"]
            cam_candidates = (
                [(548, 26), (w - 73, 26)] if w > 980 else [(w - 73, 26), (548, 26)]
            )
        for dx, dy in cam_candidates:
            activate_wechat()
            time.sleep(0.2)
            run_helper("click", str(main_win["x"] + dx), str(main_win["y"] + dy), "15")
            panel = find_window(is_open_panel, timeout=1.5)
            if panel:
                return panel

    # Fallback: pop out detached 朋友圈 window via ❏ icon, then click its top-right camera
    pop_candidates = [(591, 25), (w - 30, 28)] if w > 980 else [(w - 30, 28), (591, 25)]
    for dx, dy in pop_candidates:
        activate_wechat()
        time.sleep(0.2)
        run_helper("click", str(main_win["x"] + dx), str(main_win["y"] + dy), "15")
        feed = find_window(is_moments_feed, timeout=2.0)
        if feed:
            activate_wechat()
            time.sleep(0.25)
            run_helper("click", str(feed["x"] + feed["width"] - 32), str(feed["y"] + 25), "15")
            panel = find_window(is_open_panel, timeout=3.0)
            if panel:
                return panel

    try:
        log(f"open_file_picker failed; windows={json.dumps(run_helper('windows'), ensure_ascii=False)}")
    except Exception:
        pass
    raise RuntimeError("点击朋友圈相机后未弹出“选择文件”窗口（请确认微信在朋友圈界面且未锁屏）")


def front_bundle() -> str:
    asn = subprocess.run(["/usr/bin/lsappinfo", "front"], capture_output=True, text=True).stdout.strip()
    out = subprocess.run(
        ["/usr/bin/lsappinfo", "info", "-only", "bundleid", asn], capture_output=True, text=True
    ).stdout
    return out


def cancel_picker() -> None:
    """Close the 前往文件夹 sheet (single Escape) and the file picker (mouse click only)."""
    if is_goto_frontmost():
        run_helper("hotkey", "escape")
        time.sleep(0.5)
    p = find_window(is_open_panel)
    if p:
        run_helper("click", str(p["x"] + p["width"] - 147), str(p["y"] + p["height"] - 32), "15")
        time.sleep(0.5)


def is_panel_frontmost() -> bool:
    """Z-order check: WeChat frontmost AND the 选择文件 panel is the TOPMOST window.

    ROOT CAUSE: `wechat_ui_helper activate` raises every WeChat window (AXRaise), which
    pulls the main chat window forward and steals the XPC NSOpenPanel's keyboard focus,
    so a pasted file path gets sent into the active chat as a message.
    `windows` returns z-order (front to back): only wins[0] being the open panel means
    the panel really holds the focus.
    """
    if "com.tencent.xinWeChat" not in front_bundle():
        return False
    wins = run_helper("windows")
    return bool(wins) and is_open_panel(wins[0])


def is_goto_frontmost() -> bool:
    """Z-order check: the 前往文件夹 sheet is the TOPMOST window over the open panel."""
    if "com.tencent.xinWeChat" not in front_bundle():
        return False
    wins = run_helper("windows")
    if len(wins) < 2:
        return False
    return is_open_panel(wins[1]) and is_goto_sheet(wins[0], wins[1])


def is_compose_frontmost() -> bool:
    """Z-order check: WeChat frontmost AND the Moments compose modal is the TOPMOST window."""
    if "com.tencent.xinWeChat" not in front_bundle():
        return False
    wins = run_helper("windows")
    return bool(wins) and is_compose_modal(wins[0])


def focus_open_panel(panel: dict) -> dict:
    """Give the XPC open panel real keyboard focus by clicking its blank toolbar area.

    NEVER calls activate_wechat(): raising the main chat window steals the panel's
    focus and the pasted path would be sent to the chat instead of the panel.
    """
    run_helper("click", str(panel["x"] + 387), str(panel["y"] + 32), "15")
    time.sleep(0.5)
    if not is_panel_frontmost():
        cancel_picker()
        raise RuntimeError("选择文件窗口未在最顶层，已安全中止（未发送任何按键）")
    return panel


def safe_hotkey(*args: str, mode: str = "picker") -> None:
    """Press keys ONLY when the target window really holds focus (z-order wins[0] check).

    mode="picker": NEVER calls activate_wechat(); the 选择文件 panel must be frontmost
    (used only for Cmd+Shift+G).
    mode="goto": NEVER calls activate_wechat(); the 前往文件夹 sheet must be frontmost
    (used for Cmd+A / Cmd+V / Return).
    mode="compose": the Moments compose modal must be frontmost.
    Otherwise press nothing, clean up with the mouse and abort safely.
    """
    if mode == "picker":
        if is_panel_frontmost():
            run_helper("hotkey", *args)
            return
        # One recovery attempt: re-click the panel toolbar, then re-check once.
        panel = find_window(is_open_panel)
        if panel:
            run_helper("click", str(panel["x"] + 387), str(panel["y"] + 32), "15")
            time.sleep(0.5)
            if is_panel_frontmost():
                run_helper("hotkey", *args)
                return
        cancel_picker()
        raise RuntimeError(f"选择文件窗口未在最顶层，已安全中止且未发送任何按键（{' '.join(args)}）")
    if mode == "goto":
        # NEVER calls activate_wechat(); the 前往文件夹 sheet must be frontmost.
        if is_goto_frontmost():
            run_helper("hotkey", *args)
            return
        time.sleep(0.4)
        if is_goto_frontmost():
            run_helper("hotkey", *args)
            return
        cancel_picker()
        raise RuntimeError("未检测到“前往文件夹”输入框，已安全中止（未发送任何按键）")
    # mode == "compose"
    if is_compose_frontmost():
        run_helper("hotkey", *args)
        return
    time.sleep(0.3)
    if is_compose_frontmost():
        run_helper("hotkey", *args)
        return
    raise RuntimeError("朋友圈发布弹窗未获得焦点，已安全中止")


def publish_to_wechat(image_path: Path, copy_text: str, dry_publish: bool = False) -> None:
    open_file_picker()
    time.sleep(0.6)
    panel = find_window(is_open_panel, timeout=2.0)
    if not panel:
        raise RuntimeError("未找到“选择文件”窗口，已安全中止")

    # ROOT CAUSE FIX: from here on NEVER call activate_wechat(). Raising the main chat
    # window steals the XPC open panel's keyboard focus, and the pasted path would be
    # sent into the active chat as a message. All focus handling goes through the
    # z-order checks (is_panel_frontmost / is_compose_frontmost) instead.
    focus_open_panel(panel)

    # Go to the exact file path via Cmd+Shift+G + Select-all + clipboard paste + ONE Return,
    # then click 打开. Retry the full Cmd+Shift+G localization once if column-view async
    # selection under high load hadn't enabled 打开 yet.
    resolved_path = str(image_path.resolve())
    modal = None
    for pick_attempt in range(2):
        paste_wait = 0.65 if pick_attempt == 0 else 0.85
        select_wait = 0.9 if pick_attempt == 0 else 1.1

        pbcopy(resolved_path)
        safe_hotkey("g", "cmd,shift", mode="picker")

        # Wait up to 2.0s for the 前往文件夹 sheet to appear (checked every 0.15s).
        deadline = time.time() + 2.0
        goto_ready = False
        while time.time() < deadline:
            if is_goto_frontmost():
                goto_ready = True
                break
            time.sleep(0.15)
        if not goto_ready:
            cancel_picker()
            raise RuntimeError("按下前往文件夹后未弹出输入框，已安全中止")

        # All sheet keys go through the strict mode="goto" z-order gate (never activate_wechat()).
        safe_hotkey("a", "cmd", mode="goto")
        time.sleep(0.15)
        safe_hotkey("v", "cmd", mode="goto")
        time.sleep(paste_wait)
        safe_hotkey("return", mode="goto")  # the only Return we send (locate the file)

        # Wait up to 2.5s for the sheet to close and the panel to regain focus.
        deadline = time.time() + 2.5
        restored = False
        while time.time() < deadline:
            if is_panel_frontmost():
                restored = True
                break
            time.sleep(0.15)
        if not restored:
            cancel_picker()
            raise RuntimeError("前往文件夹未关闭，已安全中止")

        time.sleep(select_wait)
        if not is_panel_frontmost():
            cancel_picker()
            raise RuntimeError("前往文件夹未关闭，已安全中止")
        # No second Return: refresh the panel, then click the bottom-right 打开 button.
        panel = find_window(is_open_panel) or panel
        run_helper("click", str(panel["x"] + panel["width"] - 62), str(panel["y"] + panel["height"] - 32), "15")

        modal = find_window(is_compose_modal, timeout=4.0)
        if modal:
            break
        if pick_attempt == 0 and is_panel_frontmost():
            try:
                log(f"WARN 打开后未弹出发布弹窗，重新定位路径再试; windows={json.dumps(run_helper('windows'), ensure_ascii=False)}")
            except Exception:
                pass
            continue
        break

    if not modal:
        try:
            log(
                f"compose modal missing; front={front_bundle().strip()!r} "
                f"windows={json.dumps(run_helper('windows'), ensure_ascii=False)}"
            )
        except Exception:
            pass
        cancel_picker()
        raise RuntimeError("选择图片后未出现朋友圈发布弹窗")

    # Do NOT activate_wechat(): the compose modal must keep its own focus.
    run_helper("click", str(modal["x"] + 120), str(modal["y"] + 55), "15")
    time.sleep(0.35)
    pbcopy(copy_text)
    safe_hotkey("v", "cmd", mode="compose")
    time.sleep(0.5)

    if dry_publish:
        time.sleep(0.6)
        modal = find_window(is_compose_modal, timeout=2.0) or modal
        # Bottom-left 取消 — absolutely NEVER click 发表 in a drill.
        run_helper("click", str(modal["x"] + 115), str(modal["y"] + modal["height"] - 51), "15")
        deadline = time.time() + 5.0
        while time.time() < deadline:
            time.sleep(0.3)
            wins = run_helper("windows")
            if wins and 240 <= wins[0].get("width", 0) <= 320 and 120 <= wins[0].get("height", 0) <= 190:
                confirm = wins[0]
                # Click 不保留 (bottom-left of the "将此次编辑保留？" prompt)
                run_helper("click", str(confirm["x"] + 78), str(confirm["y"] + 115), "15")
                time.sleep(0.5)
            if not find_window(is_compose_modal):
                return
        log("WARN test-picker: 点击取消后发布弹窗 5s 内未关闭")
        return

    modal = find_window(is_compose_modal, timeout=2.0) or modal
    run_helper("click", str(modal["x"] + 240), str(modal["y"] + modal["height"] - 51), "15")

    deadline = time.time() + 8.0
    while time.time() < deadline:
        time.sleep(0.4)
        if not find_window(is_compose_modal):
            return
    raise RuntimeError("点击“发表”后发布弹窗未关闭，请检查微信界面")


def record_published(post_dir: Path, slot: str, topic: str, title: str, copy_text: str, image_path: Path) -> None:
    now_iso = datetime.now(TZ).isoformat(timespec="seconds")
    (post_dir / "status.json").unlink(missing_ok=True)
    (post_dir / "published").write_text(
        json.dumps(
            {
                "publishedAt": now_iso,
                "slot": slot,
                "topic": topic,
                "method": "local-autopublish",
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    if STATE_PATH.exists():
        state = json.loads(STATE_PATH.read_text(encoding="utf-8"))
        state.setdefault("history", []).insert(
            0,
            {
                "id": f"hist-{int(time.time() * 1000)}",
                "postId": f"daily-{post_dir.name}",
                "brand": topic,
                "title": title,
                "text": copy_text,
                "mediaType": "image",
                "mediaPath": str(image_path),
                "publishedAt": now_iso,
            },
        )
        state["lastPublishedAt"] = now_iso
        STATE_PATH.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="Daily WeChat Moments auto-publisher")
    parser.add_argument("slot", choices=["14", "22"], help="Daily schedule slot (14 or 22)")
    parser.add_argument("--dry-run", action="store_true", help="Check/generate content without posting to WeChat")
    parser.add_argument(
        "--test-picker",
        action="store_true",
        help="Safe drill: run the full file-picker flow but end on 取消 (never posts, never records)",
    )
    parser.add_argument("--date", help="Override YYYY-MM-DD date")
    args = parser.parse_args()

    topic, title = SLOTS[args.slot]
    date_str = args.date or datetime.now(TZ).strftime("%Y-%m-%d")
    post_dir = DAILY_DIR / f"{date_str}-{args.slot}"

    trust = run_helper("trust")
    log(f"Start slot={args.slot} ({topic}) dir={post_dir.name} trust={json.dumps(trust)} dry_run={args.dry_run}")

    if (post_dir / "published").exists() and not args.test_picker:
        log(f"Skip {post_dir.name}: already published")
        return 0

    creative_path = post_dir / "creative.json"
    image_path = post_dir / "image.jpg"
    if not creative_path.exists() or not image_path.exists():
        log(f"Generating creative & image via local-create.py for {topic}...")
        proc = subprocess.run(
            [sys.executable, str(LOCAL_CREATE), str(post_dir), topic],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout or "unknown error").strip().splitlines()[-1]
            log(f"ERROR local-create.py failed: {proc.stderr or proc.stdout}")
            notify("AURA 自动发圈生成失败", f"{date_str}-{args.slot}: {err[:120]}")
            return 1

    creative = json.loads(creative_path.read_text(encoding="utf-8"))
    copy_text = creative["copy"]

    if args.test_picker:
        # Safe drill: full picker flow with dry_publish=True (ends on 取消, never 发表).
        # Never calls record_published, never writes `published`, never touches state.json.
        try:
            publish_to_wechat(image_path, copy_text, dry_publish=True)
            log("Test-picker completed cleanly")
            return 0
        except Exception as exc:
            log(f"ERROR test-picker failed: {exc}")
            return 1

    if args.dry_run:
        log(f"Dry-run ready: copy={copy_text!r} image={image_path}")
        return 0

    last_exc: Exception | None = None
    for attempt in range(3):
        try:
            publish_to_wechat(image_path, copy_text)
            record_published(post_dir, args.slot, topic, title, copy_text, image_path)
            log(f"Published {post_dir.name} successfully")
            notify("AURA 朋友圈已自动发布", f"{topic}：{copy_text[:48]}")
            return 0
        except Exception as exc:
            last_exc = exc
            if attempt < 2:
                log(f"WARN publish attempt {attempt + 1} failed: {exc}; retrying in 20s")
                try:
                    cancel_picker()
                except Exception:
                    pass
                time.sleep(20)
    log(f"ERROR publish failed: {last_exc}")
    notify("AURA 自动发圈失败", f"{date_str}-{args.slot}: {str(last_exc)[:120]}")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
