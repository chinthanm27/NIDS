"""Builds dist/website: the download page plus NIDS-Setup.zip, which needs no Python or Node on the user's PC.

    backend\\.venv\\Scripts\\python packaging\\build.py        (Windows, after setup.cmd)
"""
from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess
import sys
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND, FRONTEND, HERE = ROOT / "backend", ROOT / "frontend", ROOT / "packaging"
CACHE, DIST = HERE / "cache", ROOT / "dist"
PACKAGE = DIST / "NIDS-Setup"
APP = PACKAGE / "app"
NEXT_DIST = ".next-package"  # must match next.config.mjs
PYTHON = "3.11.9"
PYTHON_URL = f"https://www.python.org/ftp/python/{PYTHON}/python-{PYTHON}-embed-amd64.zip"


def run(*cmd, **kw) -> str:
    r = subprocess.run([str(c) for c in cmd], capture_output=True, text=True, encoding="utf-8", errors="replace", **kw)
    if r.returncode:
        sys.exit(f"{cmd[0]} failed:\n{r.stdout[-3000:]}\n{r.stderr[-3000:]}")
    return r.stdout


def signed_by(exe: Path, who: str) -> None:
    out = run("powershell", "-NoProfile", "-Command",
              f"$s = Get-AuthenticodeSignature -LiteralPath '{exe}'; \"$($s.Status)|$($s.SignerCertificate.Subject)\"")
    if not out.startswith("Valid|") or who not in out:
        sys.exit(f"{exe.name} is not validly signed by {who}: {out.strip()}")


def build_python() -> None:
    CACHE.mkdir(exist_ok=True)
    archive = CACHE / PYTHON_URL.rsplit("/", 1)[1]
    if not archive.exists():
        tmp = archive.with_suffix(".part")
        urllib.request.urlretrieve(PYTHON_URL, tmp)
        tmp.replace(archive)
    home = APP / "python"
    with zipfile.ZipFile(archive) as z:
        z.extractall(home)
    signed_by(home / "python.exe", "Python Software Foundation")
    # this file fixes the import path, so the bundled Python ignores any other Python on the PC
    (home / "python311._pth").write_text("python311.zip\n.\nLib\\site-packages\n..\\backend\n", encoding="ascii")
    frozen = CACHE / "constraints.txt"
    frozen.write_text(run(sys.executable, "-m", "pip", "freeze"), encoding="utf-8")
    wanted = CACHE / "requirements.txt"
    lines = [f"-r {(BACKEND / 'requirements-collector.txt').as_posix()}"]
    lines += [x for x in (BACKEND / "requirements.txt").read_text().split() if not x.startswith("asyncpg")]  # SQLite only
    wanted.write_text("\n".join(lines), encoding="utf-8")
    site = home / "Lib" / "site-packages"
    run(sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--no-compile", "--target", site,
        "--only-binary=:all:", "--platform", "win_amd64", "--python-version", "3.11", "--implementation", "cp",
        "-r", wanted, "-c", frozen)
    shutil.rmtree(site / "bin", ignore_errors=True)
    for d in [p for p in site.rglob("tests") if p.is_dir()]:
        shutil.rmtree(d, ignore_errors=True)


def build_web() -> None:
    tsconfig = FRONTEND / "tsconfig.json"
    before = tsconfig.read_bytes()
    try:  # `next build` adds the extra output folder to tsconfig.json
        run("cmd", "/c", "npx next build", cwd=FRONTEND,
            env={**os.environ, "NS_PACKAGE": "1", "NEXT_PUBLIC_API_URL": "http://localhost:8000"})
    finally:
        tsconfig.write_bytes(before)
    out = FRONTEND / NEXT_DIST
    shutil.copytree(out / "standalone", APP / "frontend")
    shutil.copytree(out / "static", APP / "frontend" / NEXT_DIST / "static")
    for f in (APP / "frontend").glob(".env*"):
        f.unlink()
    node = Path(shutil.which("node"))
    (APP / "node").mkdir()
    shutil.copy2(node, APP / "node" / "node.exe")
    signed_by(APP / "node" / "node.exe", "OpenJS Foundation")


def copy_sources() -> None:
    for name in ("app", "collector"):
        shutil.copytree(BACKEND / name, APP / "backend" / name, ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copy2(HERE / "accounts.env", APP / "backend" / "app" / "accounts.env")
    for f in ("start-live.cmd", "start-live.ps1", "stop-live.cmd", "stop-live.ps1", "create-shortcut.ps1"):
        shutil.copy2(ROOT / f, APP / f)
    for f in ("Uninstall NIDS.cmd", "uninstall.ps1", "README.txt"):
        shutil.copy2(HERE / f, APP / f)
    for f in ("Install NIDS.cmd", "install.ps1", "README.txt"):
        shutil.copy2(HERE / f, PACKAGE / f)


def scrub_and_check() -> None:
    """The package must not contain this PC's folder names, keys, accounts or history."""
    folder = str(FRONTEND)
    spellings = [folder.replace("\\", "\\\\"), folder.replace("\\", "/"), folder]
    for f in (APP / "frontend").rglob("*"):
        if f.suffix in (".js", ".json", ".html", ".rsc") and "node_modules" not in f.parts:
            text = f.read_text("utf-8", "surrogateescape")
            new = text
            for s in spellings:
                new = new.replace(s, ".")
            if new != text:
                f.write_text(new, "utf-8", "surrogateescape", newline="")
    secrets = []
    if (BACKEND / ".env").exists():
        secrets = re.findall(r"^NS_(?:AUTH_SECRET|INGEST_KEY)=(\S{16,})", (BACKEND / ".env").read_text("utf-8"), re.M)
    home = Path.home()
    needles = [s.encode() for s in (*secrets, str(home), home.as_posix(), str(home).replace("\\", "\\\\"))]
    bad = []
    for f in PACKAGE.rglob("*"):
        if f.is_file():
            if f.name == ".env" or f.suffix in (".db", ".log") or any(n in f.read_bytes() for n in needles):
                bad.append(str(f.relative_to(PACKAGE)))
    if bad:
        sys.exit("Private data found in the package:\n" + "\n".join(bad[:20]))


def make_zip() -> None:
    site = DIST / "website"
    site.mkdir()
    target = site / "NIDS-Setup.zip"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for f in sorted(PACKAGE.rglob("*")):
            if f.is_file():
                z.write(f, f.relative_to(DIST))
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    size = f"{target.stat().st_size / 1e6:.0f} MB"
    page = (ROOT / "website" / "index.html").read_text("utf-8")
    (site / "index.html").write_text(page.replace("{{SIZE}}", size).replace("{{SHA256}}", digest)
                                     .replace("{{DOWNLOAD}}", os.environ.get("NS_DOWNLOAD_URL", target.name)), "utf-8")
    print(f"{target}  {size}\nsha256 {digest}")


if __name__ == "__main__":
    if DIST.exists():
        shutil.rmtree(DIST)
    APP.mkdir(parents=True)
    copy_sources()
    with ThreadPoolExecutor() as pool:
        for job in [pool.submit(build_python), pool.submit(build_web)]:
            job.result()
    scrub_and_check()
    make_zip()
