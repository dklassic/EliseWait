#!/usr/bin/env python3
"""Measure offline startup of an installed EliseWait build with ADB."""

import argparse
import json
import re
import statistics
import subprocess
import time
import uuid
import xml.etree.ElementTree as ET


PACKAGE = "tw.elisewait.app"
ACTIVITY = f"{PACKAGE}/.MainActivity"
MARKER_TAG = "EliseWaitBenchmark"
FULLY_DRAWN = re.compile(rf"Fully drawn {re.escape(ACTIVITY)}: \+(\S+)")
DURATION = re.compile(r"(?:(\d+)m)?(?:(\d+)s)?(\d+)ms")


def verify_home_screen(adb, run_id):
    snapshot = f"/data/local/tmp/elisewait-startup-{run_id}.xml"
    adb("shell", "uiautomator", "dump", snapshot)
    try:
        view = ET.fromstring(adb("exec-out", "cat", snapshot))
        if not any(
            node.get("package") == PACKAGE
            and node.get("resource-id") == "home-sorting"
            and node.get("enabled") == "true"
            and node.get("clickable") == "true"
            for node in view.iter("node")
        ):
            raise RuntimeError("Home did not present its sorting shortcut after startup.")
    finally:
        adb("shell", "unlink", snapshot)


def cold_launch(adb, run_id):
    adb("shell", "am", "force-stop", PACKAGE)
    adb("shell", "log", "-t", MARKER_TAG, run_id)
    start = adb(
        "shell", "am", "start", "-W", "-a", "android.intent.action.MAIN",
        "-c", "android.intent.category.LAUNCHER", "-n", ACTIVITY,
    )
    first_frame = re.search(r"^TotalTime:\s*(\d+)$", start, re.MULTILINE)
    if not first_frame or not re.search(r"^Status:\s*ok$", start, re.MULTILINE):
        raise RuntimeError(f"Activity launch failed:\n{start}")

    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        log = adb(
            "logcat", "-d", "-v", "brief", f"{MARKER_TAG}:I", "ActivityTaskManager:I", "*:S",
        )
        if run_id in log:
            after_marker = log.rsplit(run_id, 1)[1]
            event = FULLY_DRAWN.search(after_marker)
            if event:
                elapsed = DURATION.fullmatch(event.group(1))
                if elapsed is None:
                    raise RuntimeError(f"Unexpected fully drawn duration: {event.group(1)}")
                minutes, seconds, milliseconds = (int(part or 0) for part in elapsed.groups())
                verify_home_screen(adb, run_id)
                return {
                    "first_frame_ms": int(first_frame.group(1)),
                    "fully_drawn_ms": minutes * 60_000 + seconds * 1_000 + milliseconds,
                }
        time.sleep(0.25)
    raise RuntimeError(f"No fully drawn event after launch {run_id}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adb", default="adb", help="Path to the ADB executable")
    parser.add_argument("--serial", required=True, help="Device serial from adb devices")
    parser.add_argument("--samples", type=int, default=5)
    args = parser.parse_args()
    if args.samples < 1:
        parser.error("--samples must be positive")

    def adb(*arguments):
        return subprocess.run(
            [args.adb, "-s", args.serial, *arguments],
            check=True, capture_output=True, text=True, timeout=25,
        ).stdout.strip()

    wifi = adb("shell", "settings", "get", "global", "wifi_on")
    cellular = adb("shell", "settings", "get", "global", "mobile_data")
    features = adb("shell", "pm", "list", "features").splitlines()
    if wifi != "0" or ("feature:android.hardware.telephony" in features and cellular != "0"):
        raise SystemExit("Turn off Wi-Fi and mobile data before running the offline benchmark.")
    if not adb("shell", "pm", "path", PACKAGE):
        raise SystemExit("Install the EliseWait build on the selected device first.")

    samples = [cold_launch(adb, uuid.uuid4().hex) for _ in range(args.samples)]
    print(json.dumps({
        "device": adb("shell", "getprop", "ro.product.model"),
        "sdk": adb("shell", "getprop", "ro.build.version.sdk"),
        "samples": samples,
        "median_ms": {key: statistics.median(sample[key] for sample in samples) for key in samples[0]},
    }, indent=2))


if __name__ == "__main__":
    main()
