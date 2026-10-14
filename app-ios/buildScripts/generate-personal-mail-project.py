#!/usr/bin/env python3
"""Generate an isolated, production-server mail project for a personal Apple team."""

import argparse
import json
import plistlib
import re
import subprocess
from pathlib import Path
from xml.sax.saxutils import escape


def normalize_setting_numbers(value):
    # XcodeGen's JSON reader can interpret numeric 0/1 as boolean NO/YES.
    # Build settings are strings; preserve -O0 instead of generating -ONO.
    if isinstance(value, dict):
        return {key: normalize_setting_numbers(item) for key, item in value.items()}
    if isinstance(value, list):
        return [normalize_setting_numbers(item) for item in value]
    if type(value) in (int, float):
        return str(value)
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--team", required=True, help="Apple development team ID")
    parser.add_argument("--bundle-id", required=True, help="Unique personal bundle ID")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Z0-9]{10}", args.team):
        parser.error("--team must be a ten-character Apple team ID")
    if not re.fullmatch(r"[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+", args.bundle_id):
        parser.error("--bundle-id must be a reverse-DNS bundle identifier")
    if args.bundle_id.startswith("de.tutao."):
        parser.error("Use a personal bundle ID, not an official Tuta identifier")

    root = Path(__file__).resolve().parents[2]
    ios = root / "app-ios"
    subprocess.run(["python3", str(ios / "buildScripts/generate-sidebar-icons.py")], check=True)
    output = root / "native-cache/ios-personal"
    output.mkdir(parents=True, exist_ok=True)
    resolved = output / "resolved-mail.json"
    subprocess.run(
        ["xcodegen", "dump", "--spec", str(ios / "mail-project.yml"),
         "--type", "json", "--file", str(resolved)], check=True
    )
    spec = json.loads(resolved.read_text())
    # dump has already merged these includes; do not resolve them a second time.
    spec.pop("include", None)
    spec["name"] = "TutaPersonal"
    spec["settings"]["base"]["DEVELOPMENT_TEAM"] = args.team
    spec["settings"]["base"]["bundleIdPrefix"] = args.bundle_id
    targets = spec["targets"]
    targets["tutanota"]["settings"]["configs"]["Debug Production"]["PRODUCT_NAME"] = "Tuta Fork"

    # All extensions use this fork's shared storage and credential namespace.
    # The default-mail-client entitlement requires Apple's separate approval.
    # iCloud and the official Calendar/Drive groups are not needed for mail login.
    for name in ("tutanota", "TutanotaShareExtension", "TutanotaNotificationExtension"):
        source = ios / name / f"{name}.entitlements"
        entitlements = plistlib.loads(source.read_bytes())
        for key in ("com.apple.developer.mail-client",
                    "com.apple.developer.icloud-container-identifiers",
                    "com.apple.developer.ubiquity-kvstore-identifier"):
            entitlements.pop(key, None)
        entitlements["com.apple.security.application-groups"] = ["group." + args.bundle_id]
        if "keychain-access-groups" in entitlements:
            entitlements["keychain-access-groups"] = ["$(AppIdentifierPrefix)" + args.bundle_id]
        destination = output / f"{name}.entitlements"
        destination.write_bytes(plistlib.dumps(entitlements))
        settings = targets[name]["settings"].setdefault("configs", {}).setdefault("Debug Production", {})
        settings["CODE_SIGN_ENTITLEMENTS"] = str(destination)

    for scope in (spec, *targets.values(), *spec.get("targetTemplates", {}).values()):
        if "settings" in scope:
            scope["settings"] = normalize_setting_numbers(scope["settings"])
    spec["settingGroups"] = normalize_setting_numbers(spec["settingGroups"])
    generated = output / "personal-mail.json"
    generated.write_text(json.dumps(spec, indent=2) + "\n")
    subprocess.run(
        ["xcodegen", "generate", "--spec", str(generated),
         "--project-root", str(ios), "--project", str(ios)], check=True
    )
    # Exclude the Calendar/Drive projects so their duplicate shared-framework
    # targets cannot be selected as implicit dependencies for this build.
    workspace = output / "TutaPersonal.xcworkspace"
    workspace.mkdir(exist_ok=True)
    projects = (root / "tuta-sdk/ios/tutasdk.xcodeproj", ios / "TutaPersonal.xcodeproj")
    entries = "\n".join(f'  <FileRef location="absolute:{escape(str(path))}"/>' for path in projects)
    (workspace / "contents.xcworkspacedata").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n<Workspace version="1.0">\n'
        + entries + "\n</Workspace>\n"
    )
    print(f"Personal workspace: {workspace}")
    print(f"App: Tuta Fork ({args.bundle_id}); team: {args.team}")
    print("Build scheme 'tuta prod', configuration 'Debug Production'.")


if __name__ == "__main__":
    main()
