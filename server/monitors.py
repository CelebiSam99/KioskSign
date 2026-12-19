"""Bağlı monitörleri listeler (Windows). Diğer sistemlerde boş liste döner."""
import os


def list_monitors():
    if os.name != "nt":
        return []
    import ctypes
    from ctypes import wintypes
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass
    out = []
    PROC = ctypes.WINFUNCTYPE(ctypes.c_int, wintypes.HMONITOR, wintypes.HDC,
                              ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)

    def cb(h, dc, rc, lp):
        r = rc.contents
        out.append({"x": r.left, "y": r.top, "w": r.right - r.left, "h": r.bottom - r.top})
        return 1

    ctypes.windll.user32.EnumDisplayMonitors(None, None, PROC(cb), 0)
    # ana monitör (0,0) başa; sonra soldan sağa
    out.sort(key=lambda m: (m["x"] != 0 or m["y"] != 0, m["x"], m["y"]))
    for i, m in enumerate(out, 1):
        m["index"] = i
        m["primary"] = i == 1
    return out
