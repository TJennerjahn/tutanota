#!/usr/bin/env python3
"""Package the web client's original SVG icons as UIKit template images."""
import json
import re
from pathlib import Path

root = Path(__file__).resolve().parents[2]
source = (root / "src/ui/base/icons/Icons.ts").read_text()
output = root / "app-ios/tutanota/Assets.xcassets/NativeSidebarIcons"
output.mkdir(parents=True, exist_ok=True)

def write_if_changed(path, text):
    if not path.exists() or path.read_text() != text:
        path.write_text(text)

for name, svg in re.findall(r"^\s*(\w+): `(<svg.*?</svg>)`,", source, re.MULTILINE):
    # Parameterized icons need their web caller's parameters and are not sidebar icons.
    if "{" in svg:
        continue
    folder = output / f"Sidebar{name}.imageset"
    folder.mkdir(exist_ok=True)
    write_if_changed(folder / "icon.svg", svg)
    write_if_changed(folder / "Contents.json", json.dumps({
        "images": [{"filename": "icon.svg", "idiom": "universal"}],
        "info": {"author": "xcode", "version": 1},
        "properties": {"preserves-vector-representation": True, "template-rendering-intent": "template"},
    }, indent=2) + "\n")
