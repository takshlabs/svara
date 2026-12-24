# Svara Pilot releases

The pilot runs on Apple Silicon Macs with macOS 14 or later and on Windows 11 x64. On Windows, run the installer and open Svara Pilot from the Start menu. Enter the same access code that you used to download Svara. An internet connection is required to use the studio.

[Download Svara Pilot](https://svara-pilot.lowkal-audio-737a.workers.dev/download)

## Install on Mac

1. Open `Svara-Mac.dmg`.
2. In Finder, open the **Svara Pilot** disk. Drag Svara Pilot to the **Applications** shortcut.
3. Open **Svara Pilot** from Applications. Enter your access code.

macOS can block the first launch of the ad hoc signed pilot. If you expect the download and trust its source, open **System Settings → Privacy & Security** after you try to launch Svara. Select **Open Anyway** for Svara Pilot if the option is available. Confirm that you want to open the app. [Apple’s guide to opening apps safely](https://support.apple.com/en-us/102445)

For earlier pilot releases, open the ZIP file and move Svara Pilot to Applications.

## Keep your pilot work

1. In Svara, open **Settings → Library** and select **Save library backup**. Save the `.svara` file outside the pilot app.
2. Keep audio files from linked folders in their original locations. The backup includes tracks copied into Svara, artwork, sets, playlists, cues, edits, transitions, and library preferences.
3. When you first open the next version, select **Restore library backup** during library setup. Select the saved file before you add music or skip setup.

The studio locks seven days after you activate it. You can still save a backup from the expiry screen. Then you can remove the pilot. If you receive a new access code for a later pilot round, enter it on the expiry screen.

Svara checks the access code about every 30 seconds. A short connection problem does not close the studio. If the connection stays down for about a minute, Svara shows the activation screen and reconnects by itself when the connection returns.

## Prepare a candidate

1. Use a clean checkout of the candidate commit. Install Node.js 22.13 or later and run `npm ci` and `npm run build`.
2. Set `TRIAL_URL=https://svara-pilot.lowkal-audio-737a.workers.dev` for both packaging commands. Set `TAAL_RELEASE_DIR` to the candidate output directory. Run `bash desktop/trial-mac.sh` and `bash desktop/windows.sh` on Apple Silicon. The Windows build requires the .NET 10 SDK and NSIS. Both packages include the local audio tools.
3. Upload both files to the private R2 bucket. Use the keys `releases/<tag>/Svara-Mac.dmg` and `releases/<tag>/Svara-Windows-Setup.exe`. The download page uses the Mac ZIP for earlier releases that have no DMG. Upload the exact `dist/app.js` as `ui/<SHA-256>.js` in the same bucket. Use the SHA-256 of the file bytes. Keep the keys for all active releases.
4. Create a private GitHub draft prerelease for the candidate commit. Attach both installers and the SHA-256 checksums. Set the temporary `SVARA_PILOT_QA_CODE` Actions secret. Push the version tag to run the Windows installer check.
5. Verify the Mac package with `bash test/trial-mac.sh`. Check activation and library setup from the candidate build. Review the Windows installer and analysis results in GitHub Actions. To repeat the installer test, run **Pilot validation** with the release tag.

The default Mac build uses ad hoc signing and needs no Apple developer account. Use it for the invited pilot. For a notarized build, set `MAC_SIGN_IDENTITY` to the Developer ID Application identity and `MAC_NOTARY_PROFILE` to the notarytool keychain profile. The script signs the app and the disk image, submits the disk image, and staples the ticket. The Windows installer is unsigned.

## Publish

Keep `main` at the level of the distributed app. Use feature and release branches for work before distribution.

1. When the candidate passes validation, bring the tested app commit and the matching download service changes into `main`. Fetch `origin/main`. Verify that it contains the release tag commit with `git merge-base --is-ancestor <tag> origin/main`. Check that its app source matches the source used to build both installers.
2. Use the same version tag in GitHub and in the release keys in R2. Switch both downloads together by deploying the Worker with the matching `PILOT_RELEASE` value.
3. Verify the download page with a fresh QA code. Download both packages and compare their checksums with the GitHub release assets. Revoke the QA codes after the tests. Remove the temporary Actions secret.
4. Publish the GitHub prerelease. Share the pilot download link. Testers need an access code and can download without GitHub access.

Use the previous `PILOT_RELEASE` value to restore an earlier pair of downloads. Restore the matching source on `main` with a revert commit. Existing installations fetch the interface for their own build. Keep that interface object available while those installations are in use.

## Access codes

Run `node licensing/invite.mjs --remote issue 1` to issue a code. Save the code in a private location. Use `--remote list` to check activation and expiry. Use `--remote revoke <id-or-code>` to revoke a code.
