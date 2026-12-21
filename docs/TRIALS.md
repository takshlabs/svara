# Svara Pilot releases

The pilot runs on Apple Silicon Macs with macOS 14 or later and on Windows 11 x64. On Mac, extract the ZIP and move Svara Pilot to Applications. On Windows, run the installer and open Svara from the Start menu. Enter the same access code that you used to download Svara. An internet connection is required to use the studio.

[Download Svara Pilot](https://svara-pilot.lowkal-audio-737a.workers.dev/download)

## Keep your pilot work

1. In Svara, open **Settings → Library** and select **Save library backup**. Save the `.svara` file outside the pilot app.
2. Keep audio files from linked folders in their original locations. The backup includes tracks copied into Svara, artwork, sets, playlists, cues, edits, transitions, and library preferences.
3. When you first open the next version, select **Restore library backup** during library setup. Select the saved file before you add music or skip setup.

The studio locks seven days after you activate it. You can still save a backup from the expiry screen. Then you can remove the pilot.

## Prepare a candidate

1. Use a clean checkout of the candidate commit. Install Node.js 22.13 or later and run `npm ci` and `npm run build`.
2. Set `TRIAL_URL=https://svara-pilot.lowkal-audio-737a.workers.dev` for both packaging commands. Set `TAAL_RELEASE_DIR` to the candidate output directory. Run `bash desktop/trial-mac.sh` and `bash desktop/windows.sh` on Apple Silicon. The Windows build requires the .NET 10 SDK and NSIS. Both packages include the local audio tools.
3. Upload both files to the private R2 bucket. Use the keys `releases/<tag>/Svara-Mac.zip` and `releases/<tag>/Svara-Windows-Setup.exe`. Upload the exact `dist/app.js` as `ui/<SHA-256>.js` in the same bucket. Use the SHA-256 of the file bytes. Keep the keys for all active releases.
4. Create a private GitHub draft prerelease for the candidate commit. Attach both installers and the SHA-256 checksums. Set the temporary `SVARA_PILOT_QA_CODE` Actions secret. Push the version tag to run the Windows installer check.
5. Verify the Mac package with `bash test/trial-mac.sh`. Check activation and library setup from the candidate build. Review the Windows installer and analysis results in GitHub Actions. To repeat the installer test, run **Pilot validation** with the release tag.

For Mac distribution, set `MAC_SIGN_IDENTITY` to the Developer ID Application identity and `MAC_NOTARY_PROFILE` to the notarytool keychain profile. The script signs the app, submits it, staples the ticket, and verifies the archive. Without these settings, it makes an ad hoc QA package. The Windows installer is unsigned.

## Publish

1. Use the same version tag in GitHub and in the release keys in R2. Switch both downloads together by deploying the Worker with the matching `PILOT_RELEASE` value.
2. Verify the download page with a fresh QA code. Download both packages and compare their checksums with the GitHub release assets. Revoke the QA codes after the tests. Remove the temporary Actions secret.
3. Publish the GitHub prerelease. Share the pilot download link. Testers need an access code and can download without GitHub access.

Use the previous `PILOT_RELEASE` value to restore an earlier pair of downloads. Existing installations fetch the interface for their own build. Keep that interface object available while those installations are in use.

## Access codes

Run `node licensing/invite.mjs --remote issue 1` to issue a code. Save the code in a private location. Use `--remote list` to check activation and expiry. Use `--remote revoke <id-or-code>` to revoke a code.
