"""menus.js, the menu key's tree: well formed, and everything it types is there to call."""
import builtins
import json
import re
from pathlib import Path

from calc.session import Session

ROOT = Path(__file__).resolve().parent.parent
MENU = json.loads((ROOT / "menus.js").read_text().split("\nconst MENU =", 1)[1].strip().removesuffix(";"))


def items(menu, path=()):
    for entry in menu:
        if isinstance(entry[1], list):
            assert len(entry) == 2, entry
            yield from items(entry[1], (*path, entry[0]))
        else:
            yield (*path, entry[0]), entry


def test_menus_are_well_formed():
    def check(menu):
        labels = [entry[0] for entry in menu]
        assert len(labels) == len(set(labels)), labels
        for entry in menu:
            if isinstance(entry[1], list):
                check(entry[1])
            else:
                assert len(entry) == 3 and all(isinstance(part, str) and part for part in entry), entry
                assert entry[1].count("|") <= 1, entry

    check(MENU)


def test_the_top_menu_is_numbered():
    assert len(MENU) >= 9  # menu 1 … menu 9 all lead somewhere


def test_what_menus_type_exists():
    ns = Session().ns
    for path, (_, template, _) in items(MENU):
        for name in re.findall(r"(?<![\w.$\"])([A-Za-z_]\w*)\(", template):
            assert name in ns or hasattr(builtins, name), (path, name)
        if method := re.match(r"\.(\w+)", template):
            assert hasattr(ns["M"][[1, 2], [3, 4]], method[1]) or hasattr(ns["V"][1, 2, 3], method[1]), (path, method[1])
