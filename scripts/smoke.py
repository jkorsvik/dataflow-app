"""Browser regression checks for DataFlow and its downloaded standalone viewer.

Use --built for dist/, start the app on port 1420 or set DATAFLOW_URL. Use --portable to test the
single-file app without a server. Optionally set AXE_CORE to a local axe.min.js
file for automated WCAG A and AA checks. No database is used.
"""

import csv
import functools
import http.server
import io
import json
import os
import re
import shutil
import struct
import sys
import tempfile
import threading
import xml.etree.ElementTree as ET
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

URL = os.getenv("DATAFLOW_URL", "http://127.0.0.1:1420/")
SNOW = "Snowflake Medallion Lakehouse"
BANK = "Enterprise dbt Banking Warehouse (180 Objects)"
AXE_CORE = os.getenv("AXE_CORE")


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def audit(page, label):
    if not AXE_CORE:
        return
    if not page.evaluate("Boolean(window.axe)"):
        page.add_script_tag(path=AXE_CORE)
    issues = page.evaluate("""async () => (await axe.run({runOnly: {type:'tag',
        values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}})).violations
        .map(v => [v.id, v.nodes[0].target, v.nodes[0].failureSummary])""")
    assert not issues, (label, issues)
    print("  axe", label, flush=True)


def sample(page, title=SNOW):
    page.goto(URL)
    page.get_by_text(title, exact=True).first.click()
    page.locator(".canvas-frame > canvas").wait_for()


def choose(page, name):
    page.locator(".object-row").get_by_text(name, exact=True).click()
    expect(page.locator(".inspector h2")).to_have_text(name)


def key(page, shortcut="Escape"):
    page.keyboard.press(shortcut)


def search(page, query):
    key(page, "Control+k")
    page.get_by_role("combobox", name="Search lineage").fill(query)


def download(page, control):
    with page.expect_download() as event:
        control.click()
    return event.value.path().read_bytes()


def export(page, option, *, structure=None):
    button(page, "Export").click()
    menu = page.locator(".export-menu")
    if structure is not None:
        menu.get_by_label("Structure only").set_checked(structure)
    return download(page, button(menu, option))


def read_csv(page, panel):
    content = download(page, button(page.locator(panel), "Export CSV"))
    return list(csv.DictReader(io.StringIO(content.decode("utf-8"))))


def upload(
    page, data, filename="baseline.json", selector="[aria-label='Baseline file']"
):
    page.locator(selector).set_input_files(
        {
            "name": filename,
            "mimeType": "application/json"
            if filename.endswith(".json")
            else "text/plain",
            "buffer": data if isinstance(data, bytes) else json.dumps(data).encode(),
        }
    )


def payload(document):
    raw = document.split(b'<script id="dataflow-payload" type="application/json">', 1)[
        1
    ].split(b"</script>", 1)[0]
    return json.loads(raw)


def offline(browser, document, errors, *, portable=False):
    viewer = browser.new_page(
        color_scheme="light",
        reduced_motion="reduce",
        viewport={"width": 1440, "height": 900},
    )
    viewer.set_default_timeout(20000 if portable else 8000)
    viewer.on("pageerror", lambda ex: errors.append(str(ex)))
    viewer.on(
        "request",
        lambda req: (
            errors.append("Network requested " + req.url[:120])
            if req.url.startswith(("http:", "https:"))
            else None
        ),
    )
    viewer.route(re.compile(r"^https?://"), lambda route: route.abort())
    viewer.context.set_offline(True)
    if isinstance(document, Path):
        viewer.goto(document.resolve().as_uri())
    else:
        viewer.set_content(document.decode("utf-8"))
    expect(viewer.locator(".brand-mark")).to_be_visible()
    assert viewer.locator(".brand-mark").evaluate(
        "img => img.decode().then(() => img.naturalWidth > 0)"
    )
    if portable:
        version = json.loads(Path("package.json").read_text(encoding="utf-8"))[
            "version"
        ]
        expect(viewer.locator(".app-version")).to_have_text(f"v{version}")
        viewer.get_by_text(SNOW, exact=True).wait_for()
    else:
        viewer.locator(".canvas-frame > canvas").wait_for()
    return viewer


def check_headers(page):
    for width in [320, 350, 390, 600, 660, 768, 840, 900, 1024, 1100, 1280, 1440]:
        page.set_viewport_size({"width": width, "height": 820 if width < 640 else 900})
        page.evaluate(
            "() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
        )
        assert page.evaluate("""() => {
            const fits = [...document.querySelectorAll('header,.quick-search > span,.filter-ribbon,.canvas-dock,.inspector')]
                .every(el => el.scrollWidth <= el.clientWidth + 1);
            return fits && [...document.querySelectorAll('header button')].every(btn => {
                const r = btn.getBoundingClientRect();
                return r.right <= innerWidth && (!r.width ||
                    document.elementFromPoint(r.x + r.width/2,r.y + r.height/2)?.closest('button') === btn);
            });
        }"""), width


def check_trace(page):
    search(page, "gmv_usd")
    expect(page.locator('[role="option"]').first).to_contain_text("Trace column")
    initial = page.viewport_size
    for width in [320, 390, 480, 660]:
        page.set_viewport_size({"width": width, "height": 720})
        expect(page.locator(".result-action").first).to_be_visible()
        assert page.evaluate("""() => [...document.querySelectorAll(
            '.palette, .palette .search-modes, .palette .key-hints, .palette [role=option]'
        )].every(el => el.scrollWidth <= el.clientWidth + 1)"""), width
    page.set_viewport_size(initial)
    audit(page, "global search")
    key(page, "Enter")
    expect(page.locator(".trace-panel h2")).to_have_text("gmv_usd")
    expect(page.locator(".step-title")).to_have_count(6)
    page.locator(".step-title").first.click()
    evidence = page.locator(".step-detail")
    expect(evidence.locator("mark").first).to_have_text("gmv_usd")
    expect(evidence.locator("pre")).to_contain_text("SUM(f.amount_usd)")
    audit(page, "column evidence")
    rows = read_csv(page, ".trace-panel")
    assert len(rows) == 6 and {r["direction"] for r in rows} == {
        "upstream",
        "downstream",
    }
    assert rows[0]["mapping"] == "Aggregation"
    svg = export(page, "Vector SVG")
    assert "Aggregation" in "".join(ET.fromstring(svg).itertext())
    button(evidence, "Trace from here").click()
    expect(page.locator(".trace-panel h2")).to_have_text("amount_usd")
    key(page)
    expect(page.locator(".scope-bar")).to_have_count(0)
    choose(page, "mv_daily_gmv")


def check_impact(page):
    key(page, "i")
    dialog = page.get_by_role("dialog", name="Impact analysis")
    expect(dialog.locator(".report-summary")).to_contain_text("1 of 1")
    dialog.locator(".segment button").first.click()
    expect(dialog.locator(".report-summary")).to_contain_text("10 of 10")
    dialog.get_by_label("Distance").select_option("direct")
    expect(dialog.locator("tbody tr")).to_have_count(1)
    dialog.get_by_label("Distance").select_option("indirect")
    dialog.get_by_label("Filter impact").fill("raw")
    expect(dialog.locator("tbody tr")).to_have_count(4)
    audit(page, "impact report")
    rows = read_csv(page, "dialog")
    assert len(rows) == 4 and all(
        int(r["hops"]) > 1 and r["name"].startswith("raw.") for r in rows
    )
    dialog.locator("tbody button").first.click()
    expect(page.locator(".scope-bar")).to_contain_text("Shortest path")
    expect(page.locator(".scope-bar button").last).to_have_text("mv_daily_gmv")
    key(page)
    expect(dialog.get_by_label("Filter impact")).to_have_value("raw")
    expect(dialog.locator("tbody tr")).to_have_count(4)
    key(page)


def check_comparison(page, graph):
    button(page, "Compare snapshots").click()
    dialog = page.locator("dialog")
    upload(page, b"{not valid")
    expect(dialog.get_by_role("alert")).to_contain_text("valid graph")
    upload(page, graph)
    expect(dialog).to_contain_text("No changes found across 19 objects")
    button(dialog, "Change baseline").click()
    baseline = json.loads(json.dumps(graph))
    view = next(n for n in baseline["nodes"] if n["label"] == "mv_daily_gmv")
    view["definition"] = view["definition"].replace(
        "SUM(f.amount_usd)", "MAX(f.amount_usd)"
    )
    upload(page, baseline)
    expect(dialog.locator(".change-row")).to_have_count(2)
    dialog.locator(".change-row").first.click()
    expect(dialog.locator(".code-pair pre").first).to_contain_text("MAX(f.amount_usd)")
    expect(dialog.locator(".code-pair pre").last).to_contain_text("SUM(f.amount_usd)")
    expect(dialog.locator(".code-pair del")).to_have_text("MAX")
    expect(dialog.locator(".code-pair ins")).to_have_text("SUM")
    audit(page, "definition comparison")
    rows = read_csv(page, "dialog")
    assert [r["status"] for r in rows] == ["modified", "downstream"]
    assert rows[-1]["nearest_change"] == "gold.mv_daily_gmv"
    dialog.get_by_label("Search changes").fill("executive")
    assert len(read_csv(page, "dialog")) == 1
    dialog.get_by_label("Search changes").clear()
    button(dialog, "Inspect in current graph").click()
    expect(page.locator(".inspector h2")).to_have_text("mv_daily_gmv")


def check_marks(page):
    button(page, "Mark for DROP").click()
    page.get_by_title("Review DROP script").click()
    dialog = page.locator("dialog")
    dialog.get_by_text("1 DROP statement").wait_for()
    expect(dialog.locator("pre")).to_contain_text(
        "DROP MATERIALIZED VIEW IF EXISTS gold.mv_daily_gmv;"
    )
    assert "rpt_executive_kpis" not in dialog.inner_text()
    audit(page, "DROP review")
    dialog.get_by_text("Include downstream dependents").click()
    dialog.get_by_text("2 DROP statements").wait_for()
    assert "rpt_executive_kpis" in dialog.inner_text()
    key(page)
    page.get_by_title("Review DROP script").click()
    dialog.get_by_text("1 DROP statement").wait_for()
    key(page)
    page.get_by_title("Undo last DROP mark").click()
    expect(button(page, "Mark for DROP")).to_be_visible()


def check_views(page):
    button(page, "Views").click()
    button(page, "Matrix").click()
    table = page.locator(".architecture-table")
    table.locator("button").first.click()
    audit(page, "matrix cell")
    assert len(read_csv(page, ".analysis-options")) == 19
    button(page, "Show in graph").click()
    expect(page.locator(".scope-bar")).to_contain_text("3 objects")
    key(page)
    expect(table.locator("button").first).to_have_attribute("aria-pressed", "true")
    button(page, "Views").click()
    button(page, "Coupling").click()
    expect(page.locator(".analysis-options")).to_contain_text("11 cross-group links")
    assert len(read_csv(page, ".analysis-options")) == 20
    table.locator("button").first.click()
    audit(page, "coupling pair")
    button(page, "Show in graph").click()
    expect(page.locator(".scope-bar")).to_contain_text("4 links")
    key(page)
    expect(page.locator(".analysis-selection")).to_contain_text("4 links")
    button(page, "Views").click()
    button(page, "Graph").click()


def check_filters(page):
    search(page, "schema:gold")
    key(page, "Enter")
    expect(page.locator(".object-row")).to_have_count(6)
    search(page, "raw.orders")
    key(page, "Enter")
    expect(page.locator(".scope-bar")).to_contain_text("Outside current filters")
    key(page)
    expect(page.locator(".object-row")).to_have_count(6)
    button(page, "Reset").click()
    expect(page.locator(".object-row")).to_have_count(19)
    search(page, "SUM(f.amount_usd)")
    key(page, "Enter")
    expect(page.locator(".inspector pre")).to_contain_text("SUM(f.amount_usd)")
    key(page)
    button(page, "Filters").click()
    page.get_by_label("Show column links").check()
    page.get_by_title("Switch to vertical layout").wait_for()
    expect(page.get_by_title("Expand columns")).to_have_attribute(
        "aria-pressed", "true"
    )
    page.get_by_title("Switch to vertical layout").click()
    expect(page.get_by_label("Show column links")).not_to_be_checked()
    page.get_by_title("Expand columns").click()
    page.get_by_text("Objects (19)").click()


def check_workspace(page):
    choose(page, "mv_daily_gmv")
    button(page, "Mark for DROP").click()
    check_headers(page)
    button(page, "Views").click()
    button(page, "Save workspace locally").click()
    page.get_by_text("Workspace saved on this device").wait_for()
    page.reload()
    page.get_by_text("Saved workspaces", exact=True).wait_for()
    page.locator(".saved-row").first.locator("button").first.click()
    expect(button(page, "Mark for DROP")).to_be_visible()
    expect(page.get_by_title("Review DROP script")).to_have_count(0)
    page.locator(".canvas-frame > canvas").focus()
    key(page, "ArrowRight")
    expect(page.locator(".object-address")).not_to_have_text("gold.mv_daily_gmv")
    button(page, "Compare snapshots").click()
    page.locator(".baseline-picker section button").first.click()
    expect(page.locator("dialog")).to_contain_text("No changes found")
    key(page)
    page.get_by_title("DataFlow home").click()
    page.get_by_role("button", name="Remove", exact=False).first.click()
    expect(page.get_by_text("Saved workspaces", exact=True)).to_have_count(0)


def check_inputs(page, graph):
    button(page, "Paste SQL").click()
    area = page.locator("textarea")
    area.fill("definitely invalid")
    key(page, "Control+Enter")
    page.locator("dialog [role=alert]").wait_for()
    expect(area).to_have_value("definitely invalid")
    audit(page, "paste error")
    area.fill("create view sales as select amount from orders;")
    key(page, "Control+Enter")
    choose(page, "sales")
    button(page, "SQL").click()
    expect(page.locator(".inspector pre")).to_contain_text("create view sales")
    page.get_by_title("DataFlow home").click()
    upload(page, graph, "reopened.json", "#root input[type=file]")
    expect(page.locator(".object-row")).to_have_count(19)
    assert json.loads(export(page, "Graph JSON"))["nodes"] == graph["nodes"]
    page.get_by_title("DataFlow home").click()
    page.get_by_text("Trace gmv_usd").click()
    expect(page.locator(".trace-panel h2")).to_have_text("gmv_usd")
    key(page)
    expect(page.locator(".inspector h2")).to_have_text("mv_daily_gmv")


def check_dbt_sources(page):
    model = (
        b"{{ config(materialized='view') }}\nselect amount from {{ ref('payments') }}"
    )
    manifest = {
        "sources": {"source.demo.orders": {"name": "orders", "source_name": "demo"}},
        "nodes": {
            "model.demo.revenue": {
                "name": "revenue",
                "resource_type": "model",
                "depends_on": {"nodes": ["source.demo.orders"]},
            }
        },
    }
    for name, data in [("revenue.sql", model), ("manifest.json", manifest)]:
        page.get_by_title("DataFlow home").click()
        upload(page, data, name, "#root input[type=file]")
        expect(page.locator(".scope-size")).to_have_text("2 objects · 1 link")
        button(page, "Compare snapshots").click()
        upload(page, data, name)
        expect(page.locator("dialog")).to_contain_text(
            "No changes found across 2 objects"
        )
        key(page)


def check_scale(page):
    sample(page, BANK)
    expect(page.locator(".group-bar")).to_contain_text("16 of 16")
    expect(page.get_by_label("Folder depth")).to_have_value("1")
    canvas = page.locator(".canvas-frame > canvas")
    canvas.focus()
    key(page, "ArrowRight")
    expect(page.locator(".canvas-frame [role=status]")).to_contain_text(
        "Enter to expand"
    )
    key(page, "Enter")
    expect(page.locator(".group-bar")).to_contain_text("15 of 16")
    button(page, "Collapse all").click()
    page.get_by_label("Folder depth").select_option("0")
    expect(page.locator(".group-bar")).to_contain_text("41 of 41")
    search(page, "hub_customer")
    key(page, "Enter")
    expect(page.locator(".inspector h2")).to_have_text("hub_customer")
    key(page, "i")
    owners = page.get_by_label("Owner", exact=True)
    owners.select_option(index=1)
    owner = owners.input_value()
    rows = read_csv(page, "dialog")
    assert rows and all(r["owner"] == owner for r in rows)
    audit(page, "dbt owners")
    key(page)
    sample(page, "Denodo VQL Enterprise Platform")
    page.locator(".coverage").click()
    expect(page.locator("dialog")).to_contain_text("7 of 17 links")
    expect(page.locator(".coverage-dialog .dialog-scroll button")).to_have_count(10)
    audit(page, "missing mappings")
    key(page)


def check_touch(page):
    page.set_viewport_size({"width": 390, "height": 860})
    sample(page)
    canvas = page.locator(".canvas-frame > canvas")
    expect(page.locator(".object-sheet")).to_be_visible()
    scale = page.locator(".canvas-dock .scale")
    expect(scale).to_have_text(re.compile(r"[123]\d%"))
    start = int(scale.inner_text()[:-1])
    box = canvas.bounding_box()
    session = page.context.new_cdp_session(page)

    def pinch(event, points):
        session.send(
            "Input.dispatchTouchEvent",
            {
                "type": event,
                "touchPoints": [
                    {"x": x, "y": int(box["y"] + box["height"] * 0.45), "id": i + 1}
                    for i, x in enumerate(points)
                ],
            },
        )

    pinch("touchStart", [157, 223])
    for x in range(0, 115, 15):
        pinch("touchMove", [157 - x, 223 + x])
    pinch("touchEnd", [])
    page.wait_for_function(
        "start => parseInt(document.querySelector('.canvas-dock .scale').textContent) > start*2",
        arg=start,
    )
    session.detach()
    button(page, "Hide filters and objects").click()
    button(page, "Show filters and objects").click()
    choose(page, "mv_daily_gmv")
    audit(page, "phone inspector")
    button(page, "Display").click()
    expect(page.get_by_label("Group by")).to_be_visible()
    key(page)
    button(page, "Columns (4)").click()
    page.get_by_title("Trace gmv_usd").click()
    expect(page.locator(".trace-panel")).to_be_visible()
    field = page.locator(".scope-bar code")
    assert field.inner_text() == "gmv_usd"
    assert field.evaluate("el => el.scrollWidth <= el.clientWidth")
    expect(scale).to_have_text(re.compile(r"(7[5-9]|8\d|9[0-2])%"))
    button(page, "Fit graph").click()
    expect(scale).to_have_text(re.compile(r"[1234]\d%"))
    audit(page, "phone column trace")
    page.set_viewport_size({"width": 320, "height": 790})
    assert field.inner_text() == "gmv_usd"
    assert field.evaluate("el => el.scrollWidth <= el.clientWidth")
    page.set_viewport_size({"width": 1440, "height": 900})


def check_exports(page, browser, errors, graph):
    assert b"flowchart" in export(page, "Mermaid")
    png = export(page, "PNG image · up to 2×")
    assert (
        png.startswith(b"\x89PNG\r\n\x1a\n")
        and max(struct.unpack(">II", png[16:24])) <= 8192
    )
    document = export(page, "Standalone HTML")
    assert payload(document)["graph"] == graph
    assert b"SIL Open Font License" in document
    viewer = offline(browser, document, errors)
    check_trace(viewer)
    check_impact(viewer)
    check_comparison(viewer, graph)
    check_marks(viewer)
    viewer.close()

    limited = json.loads(export(page, "Graph JSON", structure=True))
    assert len(limited["nodes"]) == 19
    assert all(
        n["definition"] is None and n["metadata"] == {} for n in limited["nodes"]
    )
    assert limited["edges"] == graph["edges"]
    limited_doc = export(page, "Standalone HTML")
    assert b"SUM(f.amount_usd)" not in limited_doc
    assert payload(limited_doc)["graph"] == limited
    viewer = offline(browser, limited_doc, errors)
    button(viewer, "Compare snapshots").click()
    upload(viewer, graph)
    expect(viewer.locator("dialog")).to_contain_text("Structure only.")
    expect(viewer.locator("dialog")).to_contain_text("No changes found")
    viewer.close()


def check_portable(browser, errors, *, from_file=False):
    app = Path("dist-portable/DataFlow.html")
    page = offline(
        browser, app if from_file else app.read_bytes(), errors, portable=True
    )
    page.get_by_text(SNOW, exact=True).click()
    expect(page.locator(".object-row")).to_have_count(19)
    graph = json.loads(export(page, "Graph JSON"))
    assert len(graph["edges"]) == 20
    check_exports(page, browser, errors, graph)
    page.get_by_title("DataFlow home").click()
    check_inputs(page, graph)
    page.get_by_title("DataFlow home").click()
    upload(page, b"\xff\xfe\x01", "incomplete.sql", "#root input[type=file]")
    expect(page.get_by_role("alert")).to_contain_text("UTF-16")
    upload(
        page,
        "CREATE TABLE src(x INT); CREATE VIEW dest AS SELECT x FROM src;".encode(
            "utf-16"
        ),
        "sales.sql",
        "#root input[type=file]",
    )
    choose(page, "dest")
    report = export(page, "Standalone HTML", structure=False)
    assert [edge["source"] for edge in payload(report)["graph"]["edges"]] == ["src"]
    button(page, "Compare snapshots").click()
    baseline = json.dumps(payload(report)["graph"]).encode("utf-16-be")
    upload(page, b"\xfe\xff" + baseline)
    expect(page.locator("dialog")).to_contain_text("No changes found")
    page.keyboard.press("Escape")
    if from_file:
        with tempfile.TemporaryDirectory(prefix="DataFlow Å ") as directory:
            path = Path(directory) / "Sales review.html"
            path.write_bytes(report)
            viewer = offline(browser, path, errors)
            expect(viewer.locator(".object-row")).to_have_count(2)
            choose(viewer, "dest")
            viewer.close()
    page.close()
    print(
        "Passed portable app, SQL import, parsing, snapshots and report generation offline"
    )


def check() -> None:
    with sync_playwright() as playwright:
        channel = os.getenv("BROWSER_CHANNEL")
        browser = playwright.chromium.launch(
            channel=channel,
            executable_path=None
            if channel
            else os.getenv("CHROMIUM") or shutil.which("chromium"),
        )
        errors = []
        if sys.argv[1:] in (["--portable"], ["--portable-file"]):
            check_portable(browser, errors, from_file=sys.argv[1] == "--portable-file")
            assert not errors, errors
            browser.close()
            return
        page = browser.new_page(
            color_scheme="light",
            reduced_motion="reduce",
            viewport={"width": 1440, "height": 900},
        )
        page.set_default_timeout(7000)
        page.on("pageerror", lambda ex: errors.append(str(ex)))
        page.goto(URL)
        page.get_by_text(SNOW, exact=True).wait_for()
        audit(page, "home")
        page.get_by_title("Switch to dark theme").click()
        audit(page, "dark home")
        page.get_by_text(SNOW, exact=True).click()
        page.locator(".object-row").first.wait_for()
        audit(page, "dark graph")
        graph = json.loads(export(page, "Graph JSON"))
        check_headers(page)
        check_trace(page)
        check_impact(page)
        check_comparison(page, graph)
        check_marks(page)
        print("Passed search, column evidence, impact, compare and DROP", flush=True)
        page.get_by_title("Switch to light theme").click()
        check_views(page)
        check_filters(page)
        check_workspace(page)
        check_inputs(page, graph)
        check_dbt_sources(page)
        print(
            "Passed analysis views, filters, workspace and input recovery", flush=True
        )
        check_scale(page)
        check_touch(page)
        print("Passed grouping, dbt owners, missing mappings and touch", flush=True)
        sample(page)
        check_exports(page, browser, errors, graph)
        for path in sys.argv[1:]:
            document = Path(path).read_bytes()
            data = payload(document)
            viewer = offline(browser, document, errors)
            count = len(data["graph"]["nodes"])
            assert count > 0
            expect(viewer.locator(".coverage")).to_be_visible()
            if data["graph"]["dialect"] == "snowflake" and count == 19:
                check_trace(viewer)
            viewer.close()
            print("Verified offline file", path, flush=True)
        assert not errors, errors
        print(
            "Passed image, full and structure-only exports and offline interactions",
            flush=True,
        )
        browser.close()


def check_built() -> None:
    global URL
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory="dist")
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        URL = f"http://127.0.0.1:{server.server_port}/"
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            check()
        finally:
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    try:
        if sys.argv[1:2] == ["--built"]:
            sys.argv.pop(1)
            check_built()
        else:
            check()
    except Exception as error:
        if os.getenv("GITHUB_ACTIONS"):
            message = " ".join(str(error).split())[:600].replace("%", "%25")
            print(
                f"::error title=Browser check failed::{type(error).__name__} {message}"
            )
        raise
