"""Check native Linux packages on a matching GitHub runner with its own Xvfb display."""

from __future__ import annotations

import hashlib
import json
import os
import platform
import signal
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory

from package_hashes import expected_hash


def run(*args: str | Path, cwd: Path | None = None) -> str:
    return subprocess.check_output(
        args, cwd=cwd, text=True, stderr=subprocess.PIPE, timeout=90
    ).strip()


def check_home(binary: Path, name: str, folder: Path) -> None:
    env = os.environ | {
        "HOME": str(folder),
        "XDG_CONFIG_HOME": str(folder / "config"),
        "XDG_CACHE_HOME": str(folder / "cache"),
        "XDG_DATA_HOME": str(folder / "data"),
        "GDK_BACKEND": "x11",
        "LIBGL_ALWAYS_SOFTWARE": "1",
        "OMP_THREAD_LIMIT": "1",
    }
    app = subprocess.Popen([binary], env=env, cwd=folder, start_new_session=True)
    try:
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            if app.poll() is not None:
                raise RuntimeError(
                    f"{name} exited with {app.returncode} before rendering"
                )
            try:
                window = run(
                    "xdotool", "search", "--onlyvisible", "--name", "^DataFlow$"
                ).splitlines()[0]
            except (IndexError, subprocess.CalledProcessError):
                time.sleep(0.25)
                continue
            capture = folder / "window.png"
            run("import", "-window", window, capture)
            text = run("tesseract", capture, "stdout", "--psm", "11").lower()
            if "paste sql" in text or "explore a sample" in text:
                print(
                    f"::notice title=Linux launch::{name} displayed the DataFlow home screen on {platform.machine()}."
                )
                return
            time.sleep(0.7)
        raise RuntimeError(f"No rendered home screen in {name}")
    finally:
        if app.poll() is None:
            os.killpg(app.pid, signal.SIGTERM)
            try:
                app.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(app.pid, signal.SIGKILL)
                app.wait(timeout=5)


def check(build: Path, temp: Path) -> None:
    machine = platform.machine()
    arch = {"x86_64": "amd64", "aarch64": "arm64"}[machine]
    version = json.loads(Path("src-tauri/tauri.conf.json").read_text())["version"]
    installers = Path("installers").resolve()
    (deb,) = installers.glob("*.deb")
    (rpm,) = installers.glob("*.rpm")
    (image,) = installers.glob("*.AppImage")
    for key, expected in [
        ("Package", "data-flow"),
        ("Version", version),
        ("Architecture", arch),
    ]:
        assert run("dpkg-deb", "-f", deb, key) == expected, f"Unexpected Debian {key}"
    expected_rpm = "data-flow " + version.replace("-rc.", "~rc.") + " " + machine
    actual_rpm = run("rpm", "-qp", "--qf", "%{NAME} %{VERSION} %{ARCH}", rpm)
    assert actual_rpm == expected_rpm, f"Unexpected RPM metadata {actual_rpm}"
    run("rpmkeys", "--checksig", "--nosignature", rpm)
    run("dpkg-deb", "-x", deb, temp / "deb")
    (temp / "rpm").mkdir()
    run("bsdtar", "-xf", rpm, "-C", temp / "rpm")

    built = build.read_bytes()
    for package in ("deb", "rpm"):
        folder = temp / package
        binary = folder / "usr/bin/dataflow"
        assert binary.stat().st_mode & 0o555 == 0o555, (
            f"{package} executable permissions"
        )
        assert hashlib.sha256(binary.read_bytes()).hexdigest() == expected_hash(
            built, package
        ), f"{package} unexpected executable digest"
        launcher = folder / "usr/share/applications/DataFlow.desktop"
        assert launcher.stat().st_mode & 0o444 == 0o444, (
            f"{package} launcher permissions"
        )
        assert "Exec=dataflow" in launcher.read_text().splitlines(), (
            f"{package} launcher"
        )
        assert "not found" not in run("ldd", binary), f"{package} missing library"
    print(
        f"::notice title=Linux packages::Verified DEB and RPM {version} for {machine}, launchers, binary hashes and linked libraries."
    )

    # Running the extracted AppDir avoids a FUSE or privileged mount dependency.
    run(image, "--appimage-extract", cwd=temp)
    for name, path in [
        ("DEB", "deb/usr/bin/dataflow"),
        ("RPM", "rpm/usr/bin/dataflow"),
        ("AppImage", "squashfs-root/AppRun"),
    ]:
        home = temp / f"{name} profile"
        home.mkdir()
        check_home(temp / path, name, home)


if __name__ == "__main__":
    try:
        with TemporaryDirectory() as staging:
            check(Path(sys.argv[1]), Path(staging))
    except Exception as error:
        detail = getattr(error, "stderr", None) or ""
        message = " ".join(f"{error} {detail}".split())[:500].replace("%", "%25")
        print(f"::error title=Linux packages::{type(error).__name__} {message}")
        raise
