"""Capture Wallpaper Engine's own pop-out render as a JPEG frame stream.

Wallpaper Engine owns the real renderer (video / scene / web).  This helper
only locates that pop-out window, parks it off-screen, and sends PrintWindow
frames to the Node daemon over stdout using [uint32 length][JPEG bytes].
Requires Pillow and the bundled Python runtime; no third-party native modules.
"""
from __future__ import annotations

import argparse
import ctypes
import ctypes.wintypes as wt
import io
import json
import signal
import struct
import sys
import time

from PIL import Image

user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
user32.SetProcessDPIAware()

GWL_EXSTYLE = -20
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_APPWINDOW = 0x00040000
SWP_NOZORDER = 0x0004
SWP_NOACTIVATE = 0x0010
SWP_NOOWNERZORDER = 0x0200
PW_RENDERFULLCONTENT = 2
DIB_RGB_COLORS = 0
OFFSCREEN_X, OFFSCREEN_Y = -20000, -20000

user32.GetWindowLongPtrW.argtypes = [wt.HWND, ctypes.c_int]
user32.GetWindowLongPtrW.restype = ctypes.c_ssize_t
user32.SetWindowLongPtrW.argtypes = [wt.HWND, ctypes.c_int, ctypes.c_ssize_t]
user32.SetWindowLongPtrW.restype = ctypes.c_ssize_t
user32.PrintWindow.argtypes = [wt.HWND, wt.HDC, wt.UINT]
user32.PrintWindow.restype = wt.BOOL
user32.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
user32.GetWindowRect.restype = wt.BOOL
user32.IsWindow.argtypes = [wt.HWND]
user32.IsWindow.restype = wt.BOOL
user32.SetWindowPos.argtypes = [wt.HWND, wt.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.UINT]
user32.SetWindowPos.restype = wt.BOOL
gdi32.CreateDIBSection.argtypes = [wt.HDC, ctypes.c_void_p, wt.UINT, ctypes.POINTER(ctypes.c_void_p), wt.HANDLE, wt.DWORD]
gdi32.CreateDIBSection.restype = wt.HBITMAP
gdi32.CreateCompatibleDC.argtypes = [wt.HDC]
gdi32.CreateCompatibleDC.restype = wt.HDC
gdi32.SelectObject.argtypes = [wt.HDC, wt.HGDIOBJ]
gdi32.SelectObject.restype = wt.HGDIOBJ
gdi32.DeleteObject.argtypes = [wt.HGDIOBJ]
gdi32.DeleteDC.argtypes = [wt.HDC]


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wt.DWORD), ("biWidth", wt.LONG), ("biHeight", wt.LONG),
        ("biPlanes", wt.WORD), ("biBitCount", wt.WORD), ("biCompression", wt.DWORD),
        ("biSizeImage", wt.DWORD), ("biXPelsPerMeter", wt.LONG), ("biYPelsPerMeter", wt.LONG),
        ("biClrUsed", wt.DWORD), ("biClrImportant", wt.DWORD),
    ]


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def find_window(title: str, timeout: float) -> int | None:
    deadline = time.monotonic() + timeout
    user32_enum = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

    while time.monotonic() < deadline:
        matches: list[int] = []

        def callback(hwnd, _lparam):
            n = user32.GetWindowTextLengthW(hwnd)
            if n:
                buf = ctypes.create_unicode_buffer(n + 1)
                user32.GetWindowTextW(hwnd, buf, n + 1)
                if buf.value == title:
                    matches.append(hwnd)
            return True

        user32.EnumWindows(user32_enum(callback), 0)
        if matches:
            return matches[0]
        time.sleep(0.08)
    return None


def rect_of(hwnd: int) -> tuple[int, int, int, int]:
    rect = wt.RECT()
    if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
        return (0, 0, 0, 0)
    return (rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top)


def park_and_resize(hwnd: int, width: int, height: int) -> None:
    exstyle = user32.GetWindowLongPtrW(hwnd, GWL_EXSTYLE)
    new_style = (int(exstyle) & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW
    user32.SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style)
    flags = SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER
    ok = user32.SetWindowPos(hwnd, 0, OFFSCREEN_X, OFFSCREEN_Y, width, height, flags)
    # Some scenes reset their size on the first rendered frame; nudge again.
    for _ in range(3):
        time.sleep(0.08)
        left, top, w, h = rect_of(hwnd)
        if left == OFFSCREEN_X and top == OFFSCREEN_Y and w == width and h == height:
            return
        user32.SetWindowPos(hwnd, 0, OFFSCREEN_X, OFFSCREEN_Y, width, height, flags)
    if not ok:
        log("WARN SetWindowPos failed")


def main() -> int:
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    parser = argparse.ArgumentParser()
    parser.add_argument("--title", required=True)
    parser.add_argument("--width", type=int, required=True)
    parser.add_argument("--height", type=int, required=True)
    parser.add_argument("--fps", type=float, default=18)
    parser.add_argument("--quality", type=int, default=82)
    parser.add_argument("--wait", type=float, default=14)
    args = parser.parse_args()
    width, height = args.width, args.height
    if width < 160 or height < 120 or width > 7680 or height > 4320:
        log(f"ERROR invalid capture size {width}x{height}")
        return 4

    hwnd = find_window(args.title, args.wait)
    if not hwnd:
        log(f"ERROR window '{args.title}' was not found")
        return 2
    park_and_resize(hwnd, width, height)
    _, _, actual_w, actual_h = rect_of(hwnd)
    log("READY " + json.dumps({"hwnd": hwnd, "width": actual_w, "height": actual_h}, ensure_ascii=False))
    if actual_w <= 0 or actual_h <= 0:
        log("ERROR could not size Wallpaper Engine popup")
        return 4
    # If WE clamped the window, use the real rectangle so the bitmap matches it.
    width, height = actual_w, actual_h

    bi = BITMAPINFOHEADER()
    bi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
    bi.biWidth = width
    bi.biHeight = -height
    bi.biPlanes = 1
    bi.biBitCount = 32
    bi.biCompression = 0
    bits = ctypes.c_void_p()
    memdc = gdi32.CreateCompatibleDC(None)
    bitmap = gdi32.CreateDIBSection(None, ctypes.byref(bi), DIB_RGB_COLORS, ctypes.byref(bits), None, 0)
    old = gdi32.SelectObject(memdc, bitmap)
    if not memdc or not bitmap or not bits.value:
        log("ERROR could not allocate capture bitmap")
        return 5

    running = True

    def stop(_signum, _frame):
        nonlocal running
        running = False

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)

    out = sys.stdout.buffer
    interval = 1.0 / max(1.0, args.fps)
    frame_bytes = width * height * 4
    started = time.monotonic()
    next_at = started
    frames = 0
    stats_frames = 0
    stats_at = started
    failures = 0
    try:
        while running:
            if not user32.IsWindow(hwnd):
                log("GONE wallpaper popup closed")
                return 3
            ok = user32.PrintWindow(hwnd, memdc, PW_RENDERFULLCONTENT)
            if not ok:
                failures += 1
                if failures in (20, 80):
                    log(f"WARN PrintWindow failed ({failures}x), still trying")
                if failures >= 150:
                    log("ERROR PrintWindow repeatedly failed")
                    return 5
                time.sleep(interval)
                continue
            failures = 0
            raw = ctypes.string_at(bits.value, frame_bytes)
            image = Image.frombuffer("RGBA", (width, height), raw, "raw", "BGRA", 0, 1).convert("RGB")
            buffer = io.BytesIO()
            image.save(buffer, "JPEG", quality=args.quality, optimize=False, progressive=False, subsampling=2)
            jpeg = buffer.getvalue()
            try:
                out.write(struct.pack(">I", len(jpeg)))
                out.write(jpeg)
                out.flush()
            except (BrokenPipeError, ConnectionAbortedError, OSError):
                return 0
            frames += 1
            stats_frames += 1
            now = time.monotonic()
            if now - stats_at >= 1.0:
                log("STATS " + json.dumps({"fps": round(stats_frames / (now - stats_at), 1), "frames": frames, "kb": round(len(jpeg) / 1024)}))
                stats_frames = 0
                stats_at = now
            next_at += interval
            delay = next_at - time.monotonic()
            if delay > 0.001:
                time.sleep(min(delay, 0.05))
            elif delay < -interval:
                next_at = time.monotonic()
    finally:
        try:
            gdi32.SelectObject(memdc, old)
            gdi32.DeleteObject(bitmap)
            gdi32.DeleteDC(memdc)
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(0)
