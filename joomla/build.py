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
    "app/admin-day.js",
    "app/admin-fees.js",
    "app/admin-people.js",
    "app/admin-results.js",
    "app/admin-share.js",
    "host/sync.js",
    "joomla/js/joomla.js",
    "host/crew.js",
    "host/crew-member.js",
    "host/crew-owner.js",
    "host/crew-office.js",
    "host/crew-sheets.js",
    "host/details.js",
    "host/entrymail.js",
    "host/boats.js",
    "host/pay.js",
    "host/raceday.js",
    "host/manager.js",
    "host/ratings.js",
    "host/finder.js",
    "host/photo.js",
    "host/papers.js",
    "host/safety.js",
    "host/guides-data.js",
    "host/guide.js",
    "host/privacy.js",
]


def css() -> tuple[str, str]:
    """The styles as two files: app.css for inside the shadow root the app draws in, and page.css for the website's own
    page around it. Fonts work only from the page itself, so they go into the second."""
    text = (ROOT / "app/app.css").read_text("utf-8") + (ROOT / "host/host.css").read_text("utf-8")
    fonts = "".join(re.findall(r"@font-face \{[^}]*\}\n", text))
    text = re.sub(r"@font-face \{[^}]*\}\n", "", text)
    # The website decides between light and dark, and the race desk stays light in it.
    text = re.sub(r":root\[data-theme='\w+'\] \{[^}]*\}\n", "", text)
    # What the styles say about the page (:root and body) holds for the app's own box instead. "all: initial" keeps the
    # template's fonts and colours out.
    for old, new in [
        (":root {\n  color-scheme: light dark;", ":host {\n  all: initial;\n  display: block;\n  color-scheme: light;"),
        ("body {\n  margin: 0;", ".rd {"),
    ]:
        assert text.count(old) == 1, old
        text = text.replace(old, new)
    text = text.replace(":root", ":host").replace("body > header", ".rd > header")
    assert not re.search(r"(?<![-\w])body(?![\w-])", re.sub(r"/\*.*?\*/", "", text, flags=re.S)), "a page-level rule was missed"
    return text + (HERE / "css/inside.css").read_text("utf-8"), fonts + (HERE / "css/page.css").read_text("utf-8")


def version() -> str:
    """The version in the manifests. Joomla reads one from each part, and they have to be the same."""
    found = set(re.findall(r"<version>(.*?)</version>", "".join(p.read_text("utf-8") for p in HERE.rglob("*.xml"))))
    assert len(found) == 1, found
    return found.pop()


def script() -> str:
    """All the scripts as one, inside one scope, so that no name in them meets a name in the website's own scripts.
    @VERSION@ in mount.js, at the bottom of every page, becomes the version."""
    text = "\n".join((ROOT / name).read_text("utf-8") for name in SCRIPTS)
    assert text.count("@VERSION@") == 1, "the place for the version"
    return "(() => {\n" + text.replace("@VERSION@", version()) + "\n})();\n"


def zipped(files: dict[str, bytes]) -> bytes:
    """A zip file made in memory from { path: content }."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name in sorted(files):
            z.writestr(name, files[name])
    return out.getvalue()


def tree(folder: Path) -> dict[str, bytes]:
    """Every file in a folder, as { path: content }."""
    return {p.relative_to(folder).as_posix(): p.read_bytes() for p in folder.rglob("*") if p.is_file()}


def main() -> None:
    """Puts the component together from joomla/com_racedesk and the shared code, then the package with its plugins."""
    com = tree(HERE / "com_racedesk")
    # The shared PHP goes in as it is, with Joomla's usual line added so that no file can be opened by its address.
    for p in (ROOT / "host/inc").glob("*.php"):
        if p.name not in ("config.sample.php", "config.php"):
            guarded = re.sub(r"(namespace Isora\\RaceDesk;\n)", r"\1\n\\defined('_JEXEC') or die;\n", p.read_text("utf-8"), count=1)
            assert "_JEXEC" in guarded, p
            com[f"admin/lib/{p.name}"] = guarded.encode()
    if (ROOT / "host/inc/yb-fleetsheet-template.xlsx").exists():  # YB Tracking's own workbook, theirs and not ISORA's: see THIRD-PARTY.md
        com["admin/lib/yb-fleetsheet-template.xlsx"] = (ROOT / "host/inc/yb-fleetsheet-template.xlsx").read_bytes()
    else:
        print("Note: host/inc/yb-fleetsheet-template.xlsx is missing, so this build cannot make YB fleet sheets. See THIRD-PARTY.md.")
    # The starting data as a PHP file, so that it cannot be downloaded from the website.
    seed = (ROOT / "seed.json").read_text("utf-8")
    assert "RACEDESKSEED" not in seed
    com["admin/lib/seed.php"] = f"<?php\n\n\\defined('_JEXEC') or die;\n\nreturn <<<'RACEDESKSEED'\n{seed}\nRACEDESKSEED;\n".encode()
    app, page = css()
    com |= {"media/app.css": app.encode(), "media/page.css": page.encode(), "media/app.js": script().encode()}
    com |= {f"media/fonts/{p.name}": p.read_bytes() for p in (ROOT / "host/fonts").iterdir()}
    package = tree(HERE / "pkg_racedesk") | {"packages/com_racedesk.zip": zipped(com)} | {
        f"packages/{name}.zip": zipped(tree(HERE / name)) for name in ("plg_user_racedesk", "plg_authentication_racedesk", "plg_task_racedesk")
    }
    target = ROOT / "dist/pkg_racedesk.zip"
    target.parent.mkdir(exist_ok=True)
    target.write_bytes(zipped(package))
    print(f"Built {target.relative_to(ROOT)}, version {version()}, {target.stat().st_size} bytes")


if __name__ == "__main__":
    main()
