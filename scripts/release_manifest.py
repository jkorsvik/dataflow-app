"""Only assemble complete desktop releases from the six platform artifacts."""

import hashlib
import json
import re
import sys
from pathlib import Path


def expected_files(version: str) -> dict[str, set[str]]:
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:-rc\.\d+)?", version):
        raise ValueError("Unexpected release version")
    base = f"DataFlow_{version}"
    expected = {
        "portable": {"DataFlow.html"},
        "windows-x64": {f"{base}_x64-setup.exe", f"{base}_x64_en-US.msi"},
    }
    for label, mac, deb, rpm, image in (
        ("x64", "x64", "amd64", "x86_64", "amd64"),
        ("arm64", "aarch64", "arm64", "aarch64", "aarch64"),
    ):
        expected[f"macos-{label}"] = {f"{base}_{mac}.dmg", f"{base}_{mac}.app.tar.gz"}
        expected[f"linux-{label}"] = {
            f"{base}_{deb}.deb",
            f"DataFlow-{version}-1.{rpm}.rpm",
            f"{base}_{image}.AppImage",
        }
    return {f"DataFlow-{name}": files for name, files in expected.items()}


def manifest(folder: Path, version: str) -> str:
    expected = expected_files(version)
    if {item.name for item in folder.iterdir()} != expected.keys():
        raise ValueError("Incomplete or unexpected platform artifacts")
    checksums: dict[str, str] = {}
    for artifact, files in expected.items():
        directory = folder / artifact
        if directory.is_symlink() or not directory.is_dir():
            raise ValueError(f"Invalid artifact folder: {artifact}")
        actual = {item.name for item in directory.iterdir()}
        if actual != files:
            raise ValueError(
                f"Unexpected or missing files in {artifact}: {sorted(actual ^ files)}"
            )
        for name in files:
            path = directory / name
            if (
                name in checksums
                or path.is_symlink()
                or not path.is_file()
                or not path.stat().st_size
            ):
                raise ValueError(f"Empty, duplicate or invalid release file: {name}")
            with path.open("rb") as stream:
                checksums[name] = hashlib.file_digest(stream, "sha256").hexdigest()
    return "".join(f"{checksums[name]}  {name}\n" for name in sorted(checksums))


if __name__ == "__main__":
    try:
        version = json.loads(Path("package.json").read_text(encoding="utf-8"))[
            "version"
        ]
        checksums = manifest(Path(sys.argv[1]), version)
        Path("SHA256SUMS.txt").write_text(checksums, encoding="ascii")
        print(checksums)
        print(
            f"::notice title=Release manifest::{len(checksums.splitlines())} files verified for DataFlow {version}."
        )
    except (ValueError, OSError) as error:
        print(f"::error title=Release manifest::{error}")
        raise
