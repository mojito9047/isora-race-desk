# Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
"""The guides as the race desk loads them.  Run: python3 tools/guides.py

guides/*.md are for everyone: they go into host/guides-data.js, which every visitor's browser loads.
guides/office/organizer.md is for the race office only: it goes into host/inc/organizer.php, which the server gives
to race office users and nobody else. Never put it in a script file.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
texts = {p.stem: p.read_text("utf-8") for p in sorted((ROOT / "guides").glob("*.md"))}
assert "organizer" not in texts, "the organizers' guide belongs in guides/office"
(ROOT / "host/guides-data.js").write_text("/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */\n/* Made by tools/guides.py from guides/*.md. Change those files, not this one. */\nconst GUIDES = " + json.dumps(texts, ensure_ascii=False, indent=1).replace("</", "<\\/") + ";\n", "utf-8", newline="\n")
office = (ROOT / "guides/office/organizer.md").read_text("utf-8")
assert "RACEDESKGUIDE" not in office
(ROOT / "host/inc/organizer.php").write_text("<?php\ndeclare(strict_types=1);\n\nnamespace Isora\\RaceDesk;\n\n/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */\n/* Made by tools/guides.py from guides/office/organizer.md. For the race office only. */\nreturn <<<'RACEDESKGUIDE'\n" + office.rstrip("\n") + "\nRACEDESKGUIDE;\n", "utf-8", newline="\n")
print("Wrote host/guides-data.js:", ", ".join(texts), "and host/inc/organizer.php")
