"""KioskSign.exe (PyInstaller, klasör modu) üretir. Windows'ta: python packaging/build_exe.py"""
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sep = ";" if os.name == "nt" else ":"
cmd = [
    sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir",
    "--name", "KioskSign",
    "--distpath", str(ROOT / "dist"), "--workpath", str(ROOT / "build" / "pyi"), "--specpath", str(ROOT / "build"),
    "--add-data", f"{ROOT / 'web'}{sep}web",
    "--add-data", f"{ROOT / 'assets'}{sep}assets",
    "--collect-submodules", "uvicorn",
    "--collect-submodules", "server",
    "--hidden-import", "multipart",
    "--collect-all", "zeroconf",
    "--collect-all", "fitz",
    "--exclude-module", "pkg_resources",
    "--exclude-module", "setuptools",
]
if os.name == "nt":
    cmd += ["--noconsole", "--icon", str(ROOT / "web" / "icons" / "kiosksign.ico")]
cmd.append(str(ROOT / "launcher.py"))
subprocess.run(cmd, check=True, cwd=ROOT)

# Yazılabilir/ayarlanabilir dosyalar exe'nin yanına
out = ROOT / "dist" / "KioskSign"
(out / "config.json").write_text((ROOT / "config.json").read_text(encoding="utf-8"), encoding="utf-8")
(out / "tools").mkdir(exist_ok=True)
print("Hazır:", out)
