# Build a release

The release workflow runs when you push a version tag such as `v0.8.2`. It checks the tag against the version in `package.json`. It builds an Apple Silicon ZIP and a Windows x64 NSIS installer. It records SHA-256 checksums and attaches both files to a draft release.

The tagged commit must contain the workflow and both packagers, including `desktop/windows-app.sh`. Apple Silicon builds need macOS 14 or later, Node.js 22.13 or later, FFmpeg, and FFprobe. The Windows installer includes Node.js and FFmpeg. Use Windows 11 with the WebView2 runtime for the installation test.

The workflow packages the standard desktop builds. The separate hosted account deployment still requires the account service configuration and its database migrations.

## Windows installer check

Run Windows installer QA from the Actions tab on `main`. Enter the draft tag and the full commit SHA for the previous Windows version in `main` history.

The runner verifies the draft installer's SHA-256 digest. It tests a clean install, first launch, an upgrade with an existing library, and uninstall. Repeat this check after you replace a draft installer.

## Signing

| Platform | GitHub Actions secrets | Repository variables |
| --- | --- | --- |
| macOS | `MACOS_CERTIFICATE_BASE64`, `MACOS_CERTIFICATE_PASSWORD` | `MACOS_SIGNING_IDENTITY` |
| Windows | `WINDOWS_CERTIFICATE_BASE64`, `WINDOWS_CERTIFICATE_PASSWORD` | Optional `WINDOWS_TIMESTAMP_URL` |

The macOS certificate must contain a Developer ID Application identity. The Windows certificate must support Authenticode. Set all required fields for a platform together.

Without a certificate, macOS builds have an ad hoc signature and Windows installers are unsigned. Use those artifacts for internal testing. Developer ID signing does not notarize the Mac app. Apply the required notarization and verify Gatekeeper before public distribution.

If the draft already has assets, review those files before you rerun the release job. The workflow preserves existing uploads and stops if their checksums differ from the new build.

## Required checks

Use the always-run `ci-shared` job as a required check after it reports on a PR. It runs the shared build and tests when relevant paths change. Use the macOS and Windows results when their workflows run. Requiring a workflow that a path filter can skip can block a PR.

In GitHub, open Settings → Rules → Rulesets. Apply the ruleset to `main`. Require a PR, `ci-shared`, and linear history. Block force pushes and branch deletion. In Settings → General, enable squash merging. Review the automatic head-branch deletion setting with the maintainers before you enable it.

Check secret scanning, push protection, and Dependabot alerts in Settings → Advanced Security.
