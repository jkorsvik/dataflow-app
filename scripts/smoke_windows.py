"""Drive the installed WebView2 app through Windows UI Automation."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory

import uiautomation as ui
from comtypes import COMError


def notice(message: str) -> None:
    print("::notice title=Windows test::" + message, flush=True)


def wait_for(window, label, check):
    """Read only this test window. React may replace controls between calls."""
    deadline = time.monotonic() + 30
    names = []
    while time.monotonic() < deadline:
        try:
            controls = [
                (control, " ".join(control.Name.split()))
                for control, _ in ui.WalkControl(window)
            ]
            names = [
                name
                for control, name in controls
                if name
                and control.ControlType
                in (ui.ControlType.ButtonControl, ui.ControlType.EditControl)
            ]
            result = check(controls)
            if result:
                return result
        except COMError:
            pass
        time.sleep(0.25)
    raise AssertionError(
        f"Missing {label}. Visible controls: {' | '.join(names)[-480:]}"
    )


def button(window, pattern):
    return wait_for(
        window,
        pattern,
        lambda controls: next(
            (
                control
                for control, name in controls
                if re.fullmatch(pattern, name)
                and control.ControlType == ui.ControlType.ButtonControl
                and control.IsEnabled
            ),
            None,
        ),
    )


def activate(control) -> None:
    invoke = control.GetPattern(ui.PatternId.InvokePattern)
    if invoke:
        invoke.Invoke()
    elif expand := control.GetPattern(ui.PatternId.ExpandCollapsePattern):
        expand.Expand()
    else:
        control.GetLegacyIAccessiblePattern().DoDefaultAction()


def check_window(window) -> None:
    version = json.loads(Path("package.json").read_text(encoding="utf-8"))["version"]
    # UI Automation can expose React's "v" and its version as two text runs.
    wait_for(
        window,
        "version",
        lambda items: any(name in (version, f"v{version}") for _, name in items),
    )
    activate(button(window, r"Trace\s*gmv_usd"))
    print(f"Found DataFlow v{version} and opened the Snowflake trace", flush=True)

    def mappings(items):
        return (
            sum(
                1
                for control, name in items
                if re.search(r"\d+\s*hops?", name)
                and control.ControlType == ui.ControlType.ButtonControl
            )
            == 6
        )

    wait_for(window, "six trace mappings", mappings)
    activate(button(window, r"Aggregation.*amount_usd.*gold\.fct_orders"))
    wait_for(
        window,
        "SQL evidence",
        lambda items: "SUM(f.amount_usd)" in "".join(name for _, name in items),
    )
    notice("Six mappings and SQL evidence passed")
    activate(button(window, "DataFlow home"))
    activate(button(window, "Paste SQL"))
    editor = wait_for(
        window,
        "SQL editor",
        lambda items: next(
            (
                control
                for control, name in items
                if name == "SQL, VQL, or dbt manifest"
                and control.ControlType == ui.ControlType.EditControl
            ),
            None,
        ),
    )
    sql = "CREATE TABLE orders(amount INT); CREATE VIEW sales AS SELECT amount FROM orders;"
    editor.SetFocus()
    editor.GetPattern(ui.PatternId.ValuePattern).SetValue(sql)
    activate(button(window, "Explore lineage"))
    for name in ("orders", "sales"):
        button(window, name + r"\s*1\s*column")
    notice(f"Installed DataFlow {version} passed WebView2, trace and SQL checks")


def check_app(exe: Path, profile: Path) -> None:
    # Only this instance gets an isolated test profile and accessibility tree.
    env = os.environ | {
        "WEBVIEW2_USER_DATA_FOLDER": str(profile),
        "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS": "--force-renderer-accessibility",
    }
    app = subprocess.Popen([str(exe)], cwd=exe.parent, env=env)
    try:
        window = ui.Control(
            searchDepth=1,
            SubName="DataFlow",
            Compare=lambda c, _: c.ProcessId == app.pid,
        )
        if not window.Exists(40, 0.25):
            raise RuntimeError(
                f"No installed DataFlow window. Exit code = {app.poll()}"
            )
        print("Found the installed application window", flush=True)
        check_window(window)
    finally:
        if app.poll() is None:
            app.terminate()
            app.wait(timeout=15)


if __name__ == "__main__":
    try:
        with TemporaryDirectory(ignore_cleanup_errors=True) as temp:
            check_app(Path(sys.argv[1]).resolve(strict=True), Path(temp))
    except Exception as error:
        message = " ".join(str(error).split())[:600].replace("%", "%25")
        print(f"::error title=Installed app failed::{type(error).__name__} {message}")
        raise
