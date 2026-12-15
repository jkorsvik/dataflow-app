"""Metadata, signing prerequisites and package integrity checks without credentials."""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from build_signed import mac_config, windows_config
from package_hashes import MARKER, TYPES, expected_hash
from release_manifest import expected_files, manifest

VERSION = "1.2.0-rc.1"


class SigningTests(unittest.TestCase):
    def test_windows_requires_key_and_timestamp(self):
        thumbprint = "a1" * 20
        env = {"WINDOWS_CERTIFICATE_THUMBPRINT": thumbprint}
        with self.assertRaises(ValueError):
            windows_config({})
        for url in [
            "",
            "https://name@timestamp.invalid",
            "https://test.invalid/?secret=1",
        ]:
            with self.assertRaises(ValueError):
                windows_config(env | {"WINDOWS_TIMESTAMP_URL": url})
        config = windows_config(
            env | {"WINDOWS_TIMESTAMP_URL": "https://timestamp.invalid"}
        )
        self.assertEqual(config["certificateThumbprint"], thumbprint.upper())
        self.assertEqual(config["digestAlgorithm"], "sha256")
        self.assertTrue(config["tsp"])

    def test_apple_requires_matching_team(self):
        env = {
            "APPLE_SIGNING_IDENTITY": "Developer ID Application: Example (ABC1234567)"
        }
        with self.assertRaises(ValueError):
            mac_config(env)
        auth = env | {
            "APPLE_ID": "developer@example.invalid",
            "APPLE_PASSWORD": "example",
            "APPLE_TEAM_ID": "ABC1234567",
        }
        for key, value in [
            ("APPLE_SIGNING_IDENTITY", "-"),
            ("APPLE_TEAM_ID", "XYZ1234567"),
            ("APPLE_API_ISSUER", "second"),
        ]:
            with self.assertRaises(ValueError):
                mac_config(auth | {key: value})
        self.assertEqual(
            mac_config(auth), {"signingIdentity": env["APPLE_SIGNING_IDENTITY"]}
        )

    def test_apple_key_stays_outside_repository_and_config(self):
        env = {
            "APPLE_SIGNING_IDENTITY": "Developer ID Application: Example (ABC1234567)",
            "APPLE_API_ISSUER": "example",
            "APPLE_API_KEY": "example",
            "APPLE_API_KEY_PATH": __file__,
        }
        with self.assertRaises(ValueError):
            mac_config(env)
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "signing-key.p8"
            file.touch()
            env["APPLE_API_KEY_PATH"] = str(file)
            self.assertNotIn(tmp, json.dumps(mac_config(env)))


class BundleTests(unittest.TestCase):
    def test_expected_hash_contract(self):
        binary = b"hello" + MARKER + b"world"
        for key, suffix in TYPES.items():
            expected = hashlib.sha256(
                b"hello__TAURI_BUNDLE_TYPE_VAR_" + suffix + b"world"
            ).hexdigest()
            self.assertEqual(expected_hash(binary, key), expected)
        for data in [b"", binary + binary]:
            with self.assertRaises(ValueError):
                expected_hash(data, "exe")

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for name, files in expected_files(VERSION).items():
            folder = self.root / name
            folder.mkdir()
            for filename in files:
                (folder / filename).write_bytes(filename.encode())
        self.file = self.root / "DataFlow-portable" / "DataFlow.html"

    def test_checksum_list_is_complete_and_stable(self):
        lines = manifest(self.root, VERSION).splitlines()
        self.assertEqual(len(lines), 13)
        names = []
        for line in lines:
            digest, name = line.split("  ", 1)
            names.append(name)
            self.assertEqual(digest, hashlib.sha256(name.encode()).hexdigest())
        self.assertEqual(names, sorted(set(names)))
        self.assertEqual(len(expected_files("1.2.0")), 6)
        with self.assertRaises(ValueError):
            expected_files("latest")

    def test_incomplete_or_extra_download_is_rejected(self):
        self.file.write_bytes(b"")
        with self.assertRaises(ValueError):
            manifest(self.root, VERSION)
        self.file.rename(self.file.with_suffix(".bak"))
        with self.assertRaises(ValueError):
            manifest(self.root, VERSION)
        self.file.write_bytes(b"candidate")
        with self.assertRaises(ValueError):
            manifest(self.root, VERSION)

    def test_invalid_artifact_group_is_rejected(self):
        (self.root / "DataFlow-extra").mkdir()
        with self.assertRaises(ValueError):
            manifest(self.root, VERSION)


if __name__ == "__main__":
    unittest.main()
