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
SCRIPTS = [
    "joomla/js/mount.js",
    "app/lib.js",
    "app/core.js",
    "app/public.js",
    "app/admin.js",
    "app/admin-inbox.js",
    "app/admin-season.js",
    "app/admin-entries.js",
    "app/admin-fees.js",
    "app/admin-people.js",
    "app/admin-results.js",
    "app/admin-share.js",
    "host/sync.js",
    "joomla/js/joomla.js",
    "host/crew.js",
    "host/pay.js",
    "host/raceday.js",
    "host/ratings.js",
    "host/finder.js",
    "host/photo.js",
    "host/papers.js",
    "host/safety.js",
    "host/guides-data.js",
    "host/guide.js",
]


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
    # on a phone, the race desk (moved to the end of the body by its script) is all that shows
    text += ".fullonly,.homehint{display:none}.rd.full{min-height:100vh;min-height:100dvh}.rd.full .brand.fullonly{display:flex;font-size:21px;padding-block:6px;order:0}.rd.full .brand svg{width:24px}.rd.full .site.fullonly{display:inline-flex;order:0;margin-left:auto;color:var(--on);font-size:14px;text-underline-offset:3px;min-height:44px;align-items:center}.rd.full #acct{order:0;margin-left:12px}.rd.full #acct a{font-size:14px}.rd.full .homehint{display:block;margin:28px 12px 20px;padding-top:12px;border-top:1px solid var(--line);font-size:14px;max-width:none}@media(display-mode:standalone){.rd.full .homehint{display:none}}@media print{.fullonly,.homehint{display:none!important}}\n"
    fonts += ("@media screen and (max-width:760px){html.rd-full body>:not(#racedesk):not(#racedesk-users){display:none!important}html.rd-full,html.rd-full body{margin:0!important;padding:0!important;background:#fff!important;height:auto!important;min-height:0!important;overflow:visible!important}"
              "#racedesk-users{font:16px/1.5 system-ui,sans-serif;color:#1c2b30;min-height:100vh}#racedesk-users .rd-bar{display:flex;justify-content:space-between;align-items:center;gap:12px;background:#07485a;padding:4px 12px}#racedesk-users .rd-bar a{color:#fff;min-height:44px;display:inline-flex;align-items:center;font-size:14px}#racedesk-users .rd-bar a:first-child{font-weight:600;font-size:18px;text-decoration:none}"
              "#racedesk-users .rd-body{padding:16px 14px 32px}#racedesk-users .rd-body input:not([type=checkbox]):not([type=radio]):not([type=hidden]),#racedesk-users .rd-body select{width:100%;max-width:100%;box-sizing:border-box;font-size:16px}#racedesk-users .rd-body .input-group{flex-wrap:nowrap}#racedesk-users .rd-body [class*=col-]{width:100%;max-width:100%;flex:0 0 100%;margin-left:0}}\n")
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
