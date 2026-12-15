"""Write Xcode export options for a local IPA or an internal TestFlight upload."""

import argparse
import os
import plistlib
from pathlib import Path


def export_options(team, profile, destination, internal):
    return {
        "method": "app-store-connect",
        "destination": destination,
        "signingStyle": "manual",
        "teamID": team,
        "provisioningProfiles": {"tw.elisewait.app": profile},
        "manageAppVersionAndBuildNumber": False,
        "testFlightInternalTestingOnly": internal,
    }


if __name__ == "__main__":
    spec = argparse.ArgumentParser(description=__doc__)
    spec.add_argument("destination", choices=["export", "upload"])
    spec.add_argument("output", type=Path)
    spec.add_argument("--internal", action="store_true")
    arguments = spec.parse_args()
    if arguments.destination == "upload" and not arguments.internal:
        spec.error("This workflow uploads only internal TestFlight builds.")
    arguments.output.write_bytes(
        plistlib.dumps(
            export_options(
                os.environ["APPLE_TEAM_ID"],
                os.environ["APPLE_PROFILE_NAME"],
                arguments.destination,
                arguments.internal,
            )
        )
    )
