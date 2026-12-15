# Signing and verifying a desktop build

The public test branches produce unsigned Windows packages and ad hoc signed Mac packages. They are for evaluation. A matching SHA-256 identifies a build. A trusted signature also identifies its publisher. Leave operating system security controls enabled.

## Prepare a trusted workspace

Use the reviewed commit in an isolated checkout on a dedicated signing host. Keep private keys outside the checkout and out of logs. Use a certificate store or protected keychain. Signing credentials belong only on that host. The public test workflows have no signing step.

Install the toolchain and native dependencies from the [build guide](../README.md). Run `bun install --frozen-lockfile`, `bun scripts/check-release.ts`, `bun run typecheck`, `bun run test`, `bun run build:wasm` and `python scripts/test_release.py` before provisioning signing access. Use Python 3.12 or newer and the Rust target matching the signing machine.

## Windows x64

Use a current code-signing certificate in the current user's personal store. Its provider must make its private key available to Windows SignTool. PowerShell 7 and the Windows SDK are required.

1. Configure `WINDOWS_CERTIFICATE_THUMBPRINT` with the certificate's 40 hexadecimal digits. This identifies the certificate in the store. The file digest algorithm is SHA-256.
2. Set `WINDOWS_TIMESTAMP_URL` to the public RFC 3161 endpoint supplied by the issuer. Prefer HTTPS where available. Do not embed credentials.
3. Run `python scripts/build_signed.py`. The script checks for one current certificate with a private key. Tauri signs the executable for each package, then builds NSIS and WiX installers. The script requires a valid Authenticode signature and timestamp on each installer with a matching publisher thumbprint.
4. Test each package on a clean Windows VM. Check each installed executable with `pwsh -NoProfile -File scripts/verify_signature.ps1 -Path "C:\path\to\dataflow.exe"` using the same expected thumbprint. This check needs only the public certificate identity. Test upgrade and uninstall separately for each installer format.

The automated unsigned installer tests check the executable byte for byte after Tauri marks its bundle type. Signing changes those bytes. Verify the signature on the installed executable for a signed build. New publishers may still encounter SmartScreen reputation checks.

## macOS

Run separately on Intel and Apple silicon. Install the Developer ID Application certificate with its private key in a protected keychain. Set `APPLE_SIGNING_IDENTITY` to the full name reported by `security find-identity -v -p codesigning`. Provide exactly one supported notarization method in the secure environment.

- With App Store Connect, set `APPLE_API_ISSUER`, `APPLE_API_KEY` and `APPLE_API_KEY_PATH`. The last variable is the path of an existing private key outside this repository.
- With an Apple account, set `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID`. Use an app-specific password and the team belonging to the certificate.

Run `python scripts/build_signed.py`. Tauri submits the app to Apple for notarization. The script verifies the DMG, its installed app, the app archive, the specified identity, the stapled app ticket, Gatekeeper assessment and launch. Review the DMG separately if your distribution policy requires a stapled disk image.

## Release checks

The helper only copies verified packages into the Cargo target directory under `verified/<version>/DataFlow-<platform>`. It refuses to overwrite an existing verified folder. Use a clean build directory for each candidate. Neither signing nor running the manual Actions workflow publishes a release.

Retest the actual signed files before distribution. Collect the six reviewed artifact folders under a single directory. Run `python scripts/release_manifest.py path/to/artifacts` and verify all 13 file hashes against the collected packages. Keep this manifest together with those exact files. The existing tag workflow builds a fresh set of test packages without publisher credentials. It cannot publish the locally signed set unchanged.

See Tauri's [Windows signing](https://v2.tauri.app/distribute/sign/windows/) and [macOS signing and notarization](https://v2.tauri.app/distribute/sign/macos/) guides for provider and toolchain details.
