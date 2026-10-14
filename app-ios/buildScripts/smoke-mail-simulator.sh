#!/usr/bin/env bash
# Run against an installed mail app. A successful simctl launch alone does not
# detect UIKit aborting immediately afterwards (for example, without UIScene).
set -euo pipefail

if [[ $# -ne 1 ]]; then
    echo "Usage: $0 <booted simulator UUID>" >&2
    exit 2
fi

TUTA_REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TUTA_LOG_DIR="$TUTA_REPO_ROOT/artifacts/ios-development"
mkdir -p "$TUTA_LOG_DIR"

TUTA_LAUNCH_OUTPUT=$(xcrun simctl launch --terminate-running-process \
    --stdout="$TUTA_LOG_DIR/stdout.log" --stderr="$TUTA_LOG_DIR/stderr.log" \
    "$1" de.tutao.tutanota)
echo "$TUTA_LAUNCH_OUTPUT"
TUTA_PID="${TUTA_LAUNCH_OUTPUT##*: }"
if [[ ! "$TUTA_PID" =~ ^[0-9]+$ ]]; then
    echo "Could not determine the launched app's process ID." >&2
    exit 1
fi

for ((second = 0; second < 15; second++)); do
    sleep 1
    if ! kill -0 "$TUTA_PID" 2>/dev/null; then
        echo "Tuta Mail exited during startup. See $TUTA_LOG_DIR and macOS DiagnosticReports." >&2
        exit 1
    fi
done

echo "PASS: Tuta Mail remained running for 15 seconds (PID $TUTA_PID)."
echo "Also verify the login screen and production connectivity in the simulator."
