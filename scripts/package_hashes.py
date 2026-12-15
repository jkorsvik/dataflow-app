"""Expected SHA-256 of each unsigned Tauri executable, including its package marker."""

import hashlib
import sys
from pathlib import Path

# Tauri patches the marker once per bundle, then restores the original build.
# See tauri-bundler/src/bundle.rs, patch_binary. Never rewrite an installed file.
MARKER = b"__TAURI_BUNDLE_TYPE_VAR_UNK"
TYPES = {"exe": b"NSS", "msi": b"MSI", "deb": b"DEB", "rpm": b"RPM", "AppImage": b"APP"}


def expected_hash(binary: bytes, package: str) -> str:
    if binary.count(MARKER) != 1:
        raise ValueError("Expected exactly one Tauri bundle marker in the build")
    return hashlib.sha256(
        binary.replace(MARKER, MARKER[:-3] + TYPES[package], 1)
    ).hexdigest()


if __name__ == "__main__":
    data = Path(sys.argv[1]).read_bytes()
    for kind in sys.argv[2:]:
        print(f"{kind}={expected_hash(data, kind)}")
