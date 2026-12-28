# Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
"""Builds dist/pkg_racedesk.zip, the file to upload in Joomla under System, Install, Extensions.  Run: python3 joomla/build.py

The rules (host/inc), the pages (app) and the shared scripts (host) are copied in, so both versions run the same code.
"""
import io
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HERE = ROOT / "joomla"
SCRIPTS = ["joomla/js/mount.js", "app/lib.js", "app/core.js", "app/public.js", "app/admin.js", "host/sync.js", "joomla/js/joomla.js", "host/crew.js", "host/pay.js", "host/raceday.js", "host/ratings.js", "host/finder.js", "host/photo.js", "host/papers.js", "host/safety.js", "host/guides-data.js", "host/guide.js"]


def css() -> tuple[str, str]:
    """The app's styles moved into its shadow root. Fonts and the print rule have to stay on the page itself."""
    text = (ROOT / "app/app.css").read_text("utf-8") + (ROOT / "host/host.css").read_text("utf-8")
    fonts = "".join(re.findall(r"@font-face\{[^}]*\}\n?", text))
    text = re.sub(r"@font-face\{[^}]*\}\n?", "", text)
    text = re.sub(r":root\[data-theme=\w+\]\{[^}]*\}", "", text)
    text = text.replace(":root{color-scheme:light dark;", ":host{all:initial;display:block;color-scheme:light;", 1)
    text = text.replace(":root", ":host").replace("body>header", ".rd>header").replace("body{margin:0;", ".rd{", 1)
    # the site's template has margins of its own, which leave little room on a phone
    text += "@media(max-width:640px){.wrap{padding-inline:8px}#nav a{padding-inline:3px;margin-right:3px;font-size:14px}#nav a:first-child{margin-left:-3px}}\n"
    assert not re.search(r"(?<![-\w])body", text), "a page-level rule was missed"
    page = fonts + "@media print{html:has(#racedesk[data-route=admin-crewsheet]) body :not(:has(#racedesk)):not(#racedesk){display:none!important}}\n"
    return text, page


def script() -> str:
    # one scope, so nothing meets the site's own scripts
    return "(() => {\n" + "\n".join((ROOT / name).read_text("utf-8") for name in SCRIPTS) + "\n})();\n"


def zipped(files: dict[str, bytes]) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name in sorted(files):
            z.writestr(name, files[name])
    return out.getvalue()


def tree(folder: Path) -> dict[str, bytes]:
    return {p.relative_to(folder).as_posix(): p.read_bytes() for p in folder.rglob("*") if p.is_file()}


def main() -> None:
    com = tree(HERE / "com_racedesk")
    for p in (ROOT / "host/inc").glob("*.php"):
        if p.name not in ("config.sample.php", "config.php"):
            guarded = re.sub(r"(namespace Isora\\RaceDesk;\n)", r"\1\n\\defined('_JEXEC') or die;\n", p.read_text("utf-8"), count=1)
            assert "_JEXEC" in guarded, p
            com[f"admin/lib/{p.name}"] = guarded.encode()
    if (ROOT / "host/inc/yb-fleetsheet-template.xlsx").exists():  # YB Tracking's own workbook, theirs and not ISORA's: see THIRD-PARTY.md
        com["admin/lib/yb-fleetsheet-template.xlsx"] = (ROOT / "host/inc/yb-fleetsheet-template.xlsx").read_bytes()
    else:
        print("Note: host/inc/yb-fleetsheet-template.xlsx is missing, so this build cannot make YB fleet sheets. See THIRD-PARTY.md.")
    seed = (ROOT / "seed.json").read_text("utf-8")
    assert "RACEDESKSEED" not in seed
    com["admin/lib/seed.php"] = f"<?php\n\n\\defined('_JEXEC') or die;\n\nreturn <<<'RACEDESKSEED'\n{seed}\nRACEDESKSEED;\n".encode()
    app, page = css()
    com |= {"media/app.css": app.encode(), "media/page.css": page.encode(), "media/app.js": script().encode()}
    com |= {f"media/fonts/{p.name}": p.read_bytes() for p in (ROOT / "host/fonts").iterdir()}
    package = tree(HERE / "pkg_racedesk") | {"packages/com_racedesk.zip": zipped(com), "packages/plg_user_racedesk.zip": zipped(tree(HERE / "plg_user_racedesk")), "packages/plg_task_racedesk.zip": zipped(tree(HERE / "plg_task_racedesk"))}
    versions = set(re.findall(r"<version>(.*?)</version>", "".join(p.read_text("utf-8") for p in HERE.rglob("*.xml"))))
    assert len(versions) == 1, versions
    target = ROOT / "dist/pkg_racedesk.zip"
    target.parent.mkdir(exist_ok=True)
    target.write_bytes(zipped(package))
    print(f"Built {target.relative_to(ROOT)}, version {versions.pop()}, {target.stat().st_size} bytes")


if __name__ == "__main__":
    main()
