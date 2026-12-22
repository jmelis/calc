"""menus.yaml, the menu key's tree: well formed, read the way app.js reads it, and
everything it types is there to call."""
import builtins
import re
from pathlib import Path

import yaml

from calc.session import Session

ROOT = Path(__file__).resolve().parent.parent
MENU = yaml.safe_load((ROOT / "menus.yaml").read_text())


def is_item(value):
    return isinstance(value, str) or (isinstance(value, dict) and ("type" in value or is_theme(value)))


def is_theme(value):
    return isinstance(value, dict) and isinstance(value.get("theme"), str)


def items(menu, path=()):
    for label, value in menu.items():
        if is_theme(value):
            continue
        if is_item(value):
            yield (*path, label), value if isinstance(value, str) else value["type"]
        else:
            yield from items(value, (*path, label))


def test_menus_are_well_formed():
    """Labels and what they type are strings (YAML reads some words as numbers or booleans),
    and no label is all digits (a JavaScript object would put it first)."""

    def check(menu):
        assert isinstance(menu, dict) and menu, menu
        for label, value in menu.items():
            assert isinstance(label, str) and not label.isdigit(), label
            if isinstance(value, str):
                assert value.count("|") <= 1, (label, value)
            elif is_theme(value):
                assert set(value) <= {"theme", "about"}, (label, value)
            elif is_item(value):
                assert set(value) <= {"type", "about"}, (label, value)
                assert all(isinstance(part, str) for part in value.values()), (label, value)
                assert value["type"].count("|") <= 1, (label, value)
            else:
                check(value)

    check(MENU)


def test_the_top_menu_is_numbered():
    assert len(MENU) >= 9  # menu 1 … menu 9 all lead somewhere


def test_what_menus_type_exists():
    ns = Session().ns
    for path, template in items(MENU):
        for name in re.findall(r"(?<![\w.$\"])([A-Za-z_]\w*)\(", template):
            assert name in ns or hasattr(builtins, name), (path, name)
        if method := re.match(r"\.(\w+)", template):
            assert hasattr(ns["M"][[1, 2], [3, 4]], method[1]) or hasattr(ns["V"][1, 2, 3], method[1]), (path, method[1])


def test_themes_are_the_ones_app_css_has():
    """graphite is :root's own colours; every other theme has its block."""
    css = (ROOT / "app.css").read_text()
    listed = [value["theme"] for value in MENU["more"]["themes"].values()]
    assert sorted(listed) == sorted(["graphite", *re.findall(r'^\[data-theme="(\w+)"\]', css, re.M)])
