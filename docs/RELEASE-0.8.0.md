# Srāva 0.8.0 desktop preview

This build is for local tests. The product website is a separate project. The live pilot is unchanged.

## Test the app

For a quick test from the source folder, run `npm run dev` with a temporary `TAAL_HOME`. Open the URL in the terminal. The development app uses the Srāva theme and does not need an account. Existing theme selections stay in the library. Select **Settings → Appearance → Reset** to apply the new default.

Use a test library. Keep a backup of your current library and the previous installer. The Mac and Windows shells display the name Srāva Pilot. The Windows installer can replace the previous pilot program.

1. Keep the matching `release/local.env` file next to the `Preview-Service` folder. Keep both on the test computer. Do not publish the key file.
2. On Mac, run `Preview-Service/Start.command`. Open `Svara-Mac.dmg` and start Srāva Pilot. The image requires Apple Silicon and macOS 14 or later.
3. On Windows x64, install `Svara-Windows-Setup.exe`. Run `Preview-Service/Start.cmd` and start Srāva Pilot. The script can use the installed Node runtime.
4. Keep the terminal open. Use a test email address. Enter the six-digit code from the terminal.
5. Finish setup. Save a set. Open Settings and select Account. Select Sync now.
6. Sign out. Check that playback and editing stop. Save a backup and export a playlist.

The test service listens on this computer only. Each test computer has its own local service. Use one shared staging service to test physical computers together. The local preview has no live billing, email, plan management or device portal.

## Srāva interface

The workspace grows with the window. Track cards use the available width. The Srāva theme uses Outfit for labels and headings, and Geist Mono for numbers.

RGB shows bass in red, mids in green, and highs in blue. The app measures new imports as part of audio analysis. It measures older tracks as you view them if it can read the audio file. Tracks without measured colors use the amplitude waveform if available.

## Account rules

- A new email account gets 14 days. A valid pilot code adds 30 days. Each account can use three computers.
- A signed pass lasts up to 14 days. Access can end sooner if the plan ends. The service allows three days for renewal and seven days for payment retries.
- After access ends, an open stream can finish. New playback, editing and imports stop. Appearance, layout, backup and export stay available.
- The first account that syncs owns the library link. Another account cannot sync that library. This version stores its token in a local file. OS key storage is planned for 0.9.0.
- Svara sends track metadata, file names and sizes, edits, playlists, sets, mixes, the basket and match preferences. It excludes audio, artwork and full file paths.
- On first sync, local values take priority. Remote values fill gaps. Svara combines cues and tags. Concurrent changes to the same set structure create a second copy.
- A missing track shows “Not on this device”. Import the matching file to play it. Removing a placeholder hides it on this computer. Removing a local track syncs the removal. Svara can delete its own managed copy. It leaves original files in user folders.
- D1 stores accounts and plans. Each account has a separate Durable Object for synced records. Checkout defers charges until existing coverage ends. Account deletion requests immediate cancellation.

## Upgrade and release checks

The local preview places data in a separate Preview-0.8.0 folder. A build with an HTTPS service uses the pilot data location. It can also use the earlier Taalsamhit Trial folder. Schema version 2 adds sync state. Restore a portable backup during setup before the first sync. Do not rely on an older app to open the new database.

The test Mac built the disk image and the Windows x64 installer. The Mac signature is ad hoc. The Windows package is unsigned. The Windows checks cover cross-compilation and package contents. Native Windows install, WebView2, upgrade and uninstall tests are still open. Browser tests use temporary libraries. The optional CLAP model was absent.

Before public distribution, verify these items.

- Configure [Svara Cloud](../cloud/README.md), signing keys, D1, Durable Objects, R2 and a verified mail sender. Check real email delivery, sync, recovery and offline expiry on two computers.
- Connect the separate account portal. Confirm the price, business details, support and refund terms. Complete Razorpay onboarding, plan setup and webhook tests before enabling billing. Confirm tax requirements with the accountant.
- Test upgrades and rollback on copies of pilot libraries. Sign both builds. Notarize the Mac build. Verify the installed apps, checksums and downloads before publishing.
