# Private Taalsamhit trial

The seven-day trial starts at the first activation. Each code works on one installation. The tester must stay online while they use the app. At expiry, the app locks and shows how to remove the trial. The startup screen gives the price of a later version, ₹99 per month. This pilot is free.

[Live pilot download page](https://taalsamhit-trials.lowkal-audio-737a.workers.dev/download)

## Cloudflare setup

Run these steps from the project root.

1. Sign in via `npx -y wrangler@4.176.0 login`. Use `npx -y wrangler@4.176.0 whoami` to check the Cloudflare account.
2. Create the `taalsamhit-trials` D1 database. Put its ID in `licensing/wrangler.toml`. Run `npx -y wrangler@4.176.0 d1 execute DB -c licensing/wrangler.toml --remote --file licensing/schema.sql`.
3. Create the `taalsamhit-private-trials` R2 bucket. Keep the bucket private. The Worker serves both packages through `/download` after it checks a license code. A download does not start the trial.
4. Run `npm run build` and `cp dist/app.js licensing/ui.txt`. Deploy with `npx -y wrangler@4.176.0 deploy -c licensing/wrangler.toml`. Set `TRIAL_URL` to the resulting HTTPS origin without a trailing slash. Keep the app bundle in `licensing/ui.txt` fixed for this pilot. Use a separate Worker for a later build if it needs to run at the same time.
5. Build the Mac ZIP with `bash desktop/trial-mac.sh`. To build the Windows Setup EXE on Mac, install the .NET 10 SDK and NSIS, then run `bash desktop/windows.sh`. The script produces `release/Taalsamhit-Windows-Setup.exe`. Upload both packages to `taalsamhit-private-trials` with Wrangler. Use the file names as object names. Without `TRIAL_URL`, the build is for local startup tests only.
6. Issue a QA code and check `/download` from a clean system. Try an invalid code. On Mac, extract and open the ZIP. On Windows, run Setup. Activate, restart, and verify import, playback, and export. Test expiry and revocation with separate QA codes. Revoke the QA codes at the end of the test.

## Tester codes

Run `node licensing/invite.mjs --remote issue 10` to issue ten codes. To save them to a private file, run `(umask 077; node licensing/invite.mjs --remote issue 10 > release/pilot-codes.txt)` once. Keep an owner-only record of which tester gets each code. Give each tester the URL ending in `/download` and their own code. The same code works on the download page and in the app.

`node licensing/invite.mjs --remote list` shows the IDs, expiration times, and revocation status. Use `node licensing/invite.mjs --remote revoke <id-or-code>` to end the access for a specific code. The seven days include days when the tester does not open the app.

## Test on Windows without a PC

1. On an Apple Silicon Mac, install Parallels Desktop. Select **Get Windows 11 from Microsoft** in the setup wizard. Use a valid Windows license. Windows 11 Arm can run this x64 build through emulation. [Parallels Windows 11 setup](https://kb.parallels.com/au/125375)
2. In the VM, open the trial download page. Use a QA code and select **Windows Setup (x64)**.
3. Open `Taalsamhit-Windows-Setup.exe` and complete setup. Enter the same code in the Taalsamhit window. To open Taalsamhit again, use the Start menu.
4. Import a WAV or MP3, play it, and export a set. Close the window, then start the app again. Use a separate QA code for a second VM, and check that a code from the first VM cannot activate it.
5. For a native x64 check, repeat the test on a Windows 11 x64 cloud VM. The Parallels guest uses x64 emulation.

The Mac build supports Apple Silicon and macOS 14 or later. It uses an ad hoc signature. Windows Setup installs the x64 app for the current user and adds it to the Start menu. The app uses the WebView2 Runtime inside its own window and connects to its background library service through a Windows named pipe. You can remove the app from Settings under **Installed apps**. Test startup on a clean system before you share the link.

## Suggested message

Here is your private Taalsamhit trial. Use your license code to download and activate the app. On Windows, open the Setup EXE. On Mac, extract the ZIP before you open the app. Your seven days start when you activate. Stay online while you use the app. Please send me your OS version and what happened if something does not work.
