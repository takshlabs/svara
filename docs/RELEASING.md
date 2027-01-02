# Build a release

The release workflow runs when you push a version tag such as `v0.8.2`. It checks the tag against the version in `package.json`. It builds an Apple Silicon disk image (DMG) and a Windows x64 NSIS installer. It records SHA-256 checksums and attaches both files to a draft release.

The tagged commit must contain the workflow and both packagers, including `desktop/windows-app.sh`. Apple Silicon builds need macOS 14 or later, Node.js 22.13 or later, FFmpeg, and FFprobe. The Windows installer includes Node.js and FFmpeg. Use Windows 11 with the WebView2 runtime for the installation test.

The workflow packages the standard desktop builds. The separate hosted account deployment still requires the account service configuration and its database migrations.

To serve the installers through the Worker, upload the verified Mac DMG as `releases/<tag>/Svara-Mac.dmg` and the verified Windows installer as `releases/<tag>/Svara-Windows-Setup.exe` in the private R2 bucket. Set `RELEASE` to the same tag only after both files are available.

## Windows installer check

Run Windows installer QA from the Actions tab on `main`. Enter the draft tag and the full commit SHA for the previous Windows version in `main` history.

The runner verifies the draft installer's SHA-256 digest. It tests a clean install, first launch, an upgrade with an existing library, and uninstall. Repeat this check after you replace a draft installer.

## Signing

| Platform | GitHub Actions secrets | Repository variables |
| --- | --- | --- |
| macOS signing | `MACOS_CERTIFICATE_BASE64`, `MACOS_CERTIFICATE_PASSWORD` | `MACOS_SIGNING_IDENTITY` |
| macOS notarization | `MACOS_NOTARY_KEY_BASE64`, `MACOS_NOTARY_KEY_ID`, `MACOS_NOTARY_ISSUER_ID` | |
| Windows | `WINDOWS_CERTIFICATE_BASE64`, `WINDOWS_CERTIFICATE_PASSWORD` | Optional `WINDOWS_TIMESTAMP_URL` |

Export the macOS Developer ID Application certificate and private key as a password-protected PKCS#12 file. Import the Base64 file contents and password as GitHub Actions secrets. Set `MACOS_SIGNING_IDENTITY` to the certificate's full identity. For notarization, use an App Store Connect team API key that can submit notarization requests. Set `MACOS_NOTARY_KEY_BASE64` to the encoded `.p8` file, and set the key ID and issuer ID as separate secrets. Keep the certificate and API key outside Git.

The Windows certificate must support Authenticode. Set the certificate and password for each platform together.

Run `npm run mac` and `bash desktop/package-mac.sh` to build the same Mac disk image locally. Set `TAAL_RELEASE_DIR` to change the output folder. When the notarization settings are present, the packager submits the signed DMG to Apple, staples the ticket, and checks Gatekeeper before it saves the file. Use ad hoc Mac builds, Mac builds without notarization, and unsigned Windows installers for internal testing.

If the draft already has assets, review those files before you rerun the release job. The workflow preserves existing uploads and stops if their checksums differ from the new build.

## Required checks

Use the always-run `ci-shared` job as a required check after it reports on a PR. It runs the shared build and tests when relevant paths change. Use the macOS and Windows results when their workflows run. Requiring a workflow that a path filter can skip can block a PR.

In GitHub, open Settings → Rules → Rulesets. Apply the ruleset to `main`. Require a PR, `ci-shared`, and linear history. Block force pushes and branch deletion. In Settings → General, enable squash merging. Review the automatic head-branch deletion setting with the maintainers before you enable it.

Check secret scanning, push protection, and Dependabot alerts in Settings → Advanced Security.
