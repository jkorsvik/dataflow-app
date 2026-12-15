"""Build on a trusted signing machine, with no key material in the checkout.

The public test workflows never invoke this script. See docs/signing.md.
"""

from __future__ import annotations

import json
import os
import platform
import re
import shutil
import subprocess
from collections.abc import Mapping
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


def windows_config(env: Mapping[str, str]) -> dict[str, object]:
    thumbprint = env.get("WINDOWS_CERTIFICATE_THUMBPRINT", "").strip().upper()
    if not re.fullmatch("[A-F0-9]{40}", thumbprint):
        raise ValueError(
            "Set the 40-digit certificate thumbprint for the current user's signing key."
        )
    url = env.get("WINDOWS_TIMESTAMP_URL", "").strip()
    server = urlsplit(url)
    if (
        server.scheme not in {"http", "https"}
        or not server.hostname
        or server.username is not None
        or server.query
        or server.fragment
        or any(char.isspace() for char in url)
    ):
        raise ValueError(
            "Provide the public RFC 3161 timestamp URL from your signing provider."
        )
    return {
        "certificateThumbprint": thumbprint,
        "digestAlgorithm": "sha256",
        "timestampUrl": url,
        "tsp": True,
    }


def mac_config(env: Mapping[str, str]) -> dict[str, str]:
    identity = env.get("APPLE_SIGNING_IDENTITY", "").strip()
    if not re.fullmatch(r"Developer ID Application: .+ \([A-Z0-9]{10}\)", identity):
        raise ValueError(
            "A Developer ID Application identity in the signing keychain is required."
        )
    api = ("APPLE_API_ISSUER", "APPLE_API_KEY", "APPLE_API_KEY_PATH")
    apple_id = ("APPLE_ID", "APPLE_PASSWORD", "APPLE_TEAM_ID")
    use_api = any(env.get(key) for key in api)
    if use_api and any(env.get(key) for key in apple_id):
        raise ValueError("Configure only one Apple notarization method.")
    if not all(env.get(key) for key in (api if use_api else apple_id)):
        raise ValueError(
            "Complete the notarization credentials in the secure environment."
        )
    if use_api:
        key_path = Path(env["APPLE_API_KEY_PATH"]).resolve()
        if not key_path.is_file() or key_path.is_relative_to(ROOT):
            raise ValueError("Provide a private key file outside the repository.")
    elif not identity.endswith(f"({env['APPLE_TEAM_ID']})"):
        raise ValueError("The Apple ID team and certificate team must match.")
    return {"signingIdentity": identity}


def run(*args: str | Path, **overrides: str) -> None:
    subprocess.run(args, check=True, cwd=ROOT, env=os.environ | overrides)


def build() -> None:
    system = platform.system()
    arch = platform.machine().lower()
    if system == "Windows" and arch in {"x86_64", "amd64"}:
        config = {"windows": windows_config(os.environ)}
        run(
            "pwsh", "-NoProfile", "-File", "scripts/verify_signature.ps1", "-CheckStore"
        )
        target, bundles, label = "x86_64-pc-windows-msvc", "nsis,msi", "windows-x64"
    elif system == "Darwin" and arch in {"arm64", "x86_64"}:
        config = {"macOS": mac_config(os.environ)}
        target = ("aarch64" if arch == "arm64" else "x86_64") + "-apple-darwin"
        bundles, label = "app,dmg", "macos-arm64" if arch == "arm64" else "macos-x64"
    else:
        raise SystemExit("Use a trusted Windows x64 or native macOS signing machine.")

    run("bun", "scripts/check-release.ts")
    run(
        "bun",
        "run",
        "tauri",
        "build",
        "--ci",
        "--target",
        target,
        "--config",
        json.dumps({"bundle": config}),
        "--bundles",
        bundles,
        "--",
        "--locked",
    )
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    # Match Cargo even when a protected runner sets its own target directory.
    metadata = json.loads(
        subprocess.check_output(
            [
                "cargo",
                "metadata",
                "--no-deps",
                "--format-version",
                "1",
                "--manifest-path",
                "src-tauri/Cargo.toml",
            ],
            cwd=ROOT,
        )
    )
    outputs = Path(metadata["target_directory"])
    bundle = outputs / target / "release/bundle"
    with TemporaryDirectory(dir=outputs) as work:
        staging = Path(work)
        if system == "Windows":
            for folder, name in [
                ("nsis", f"DataFlow_{version}_x64-setup.exe"),
                ("msi", f"DataFlow_{version}_x64_en-US.msi"),
            ]:
                file = bundle / folder / name
                run(
                    "pwsh",
                    "-NoProfile",
                    "-File",
                    "scripts/verify_signature.ps1",
                    "-Path",
                    file,
                )
                shutil.copy2(file, staging / name)
        else:
            suffix = "aarch64" if arch == "arm64" else "x64"
            name = f"DataFlow_{version}_{suffix}"
            dmg = bundle / "dmg" / f"{name}.dmg"
            shutil.copy2(dmg, staging / dmg.name)
            run(
                "tar",
                "-czf",
                staging / f"{name}.app.tar.gz",
                "-C",
                bundle / "macos",
                "DataFlow.app",
            )
            run(
                "bash",
                "scripts/test_macos.sh",
                REQUIRE_SIGNING="true",
                INSTALLERS=str(staging),
            )
        dest = outputs / "verified" / version / f"DataFlow-{label}"
        shutil.copytree(staging, dest)
    print(f"Verified signed packages in {dest}")


if __name__ == "__main__":
    build()
