"""Exercise the installed Tauri app in an isolated Windows CI runner."""

import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


def notice(message: str) -> None:
    if os.getenv("GITHUB_ACTIONS"):
        print("::notice title=Windows test::" + message, flush=True)


def check_app(exe: Path, profile: Path) -> None:
    # Only the test process gets this temporary WebView2 profile and loopback port.
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    env = os.environ | {
        "WEBVIEW2_USER_DATA_FOLDER": str(profile),
        "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS": f"--remote-debugging-port={port}",
    }
    with sync_playwright() as playwright:
        app = subprocess.Popen([str(exe)], cwd=exe.parent, env=env)
        try:
            notice("Launched the installed binary with a temporary WebView2 profile")
            deadline = time.monotonic() + 60
            endpoint = f"http://127.0.0.1:{port}"
            local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            while True:
                if app.poll() is not None:
                    raise RuntimeError(f"DataFlow exited with code {app.returncode}")
                try:
                    with local.open(endpoint + "/json/version", timeout=2) as response:
                        details = json.load(response)
                    break
                except OSError:
                    if time.monotonic() >= deadline:
                        raise RuntimeError(
                            "WebView2 did not start its test endpoint in 60s. "
                            f"Profile created = {any(profile.iterdir())}"
                        ) from None
                    time.sleep(0.5)
            notice("Connected to " + details["Browser"])
            browser = playwright.chromium.connect_over_cdp(
                details["webSocketDebuggerUrl"], timeout=15000, no_defaults=True
            )
            context = browser.contexts[0]
            page = context.pages[0] if context.pages else context.wait_for_event("page")
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on(
                "console",
                lambda entry: (
                    notice("WebView2 error " + " ".join(entry.text.split())[:240])
                    if entry.type == "error"
                    else None
                ),
            )
            version = json.loads(Path("package.json").read_text(encoding="utf-8"))[
                "version"
            ]
            expect(page.locator(".app-version")).to_have_text(
                f"v{version}", timeout=30000
            )
            assert page.evaluate("() => Boolean(window.__TAURI_INTERNALS__)")
            notice("Home screen and Tauri bridge passed")
            page.get_by_text("Trace gmv_usd", exact=True).click()
            expect(page.locator(".step-title")).to_have_count(6)
            page.locator(".step-title").first.click()
            expect(page.locator(".step-detail pre")).to_contain_text(
                "SUM(f.amount_usd)"
            )
            notice("Six mappings and SQL evidence passed")
            page.get_by_title("DataFlow home").click()
            page.get_by_role("button", name="Paste SQL").click()
            page.locator("textarea").fill(
                "CREATE TABLE orders(amount INT); "
                "CREATE VIEW sales AS SELECT amount FROM orders;"
            )
            page.get_by_role("button", name="Explore lineage").click()
            expect(page.locator(".object-row")).to_have_count(2)
            assert not errors, errors
            notice(
                f"Installed DataFlow {version} passed WebView2, trace and SQL checks"
            )
        finally:
            if app.poll() is None:
                app.terminate()
                app.wait(timeout=15)


if __name__ == "__main__":
    try:
        with TemporaryDirectory(ignore_cleanup_errors=True) as temp:
            check_app(Path(sys.argv[1]).resolve(strict=True), Path(temp))
    except Exception as error:
        if os.getenv("GITHUB_ACTIONS"):
            message = " ".join(str(error).split())[:600].replace("%", "%25")
            print(
                f"::error title=Installed app failed::{type(error).__name__} {message}"
            )
        raise
