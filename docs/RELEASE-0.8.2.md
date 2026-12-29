# Srāva 0.8.2

## Start screen and sign-in

Builds with accounts open on a start screen until you sign in. Builds without accounts (development, QA and pilot) skip it.

- Sign in with Google, with an email and password, or with a six-digit code sent by email. Select Create account to set a password and confirm your email with a code. Select Forgot password? to set a new one with a code.
- Google sign-in opens your web browser and returns to Srāva when you finish. Srāva never shows the Google page inside the app.
- Stay signed in is on by default. Srāva keeps the session in the macOS Keychain or the Windows Credential Manager, never in a plain file. Turn it off on a shared computer: Srāva signs out when you quit, and needs the internet the next time you open it.
- A banner shows when Srāva cannot reach the internet. Signing in needs a connection.
- Passwords need at least 10 characters. Paste and password managers work in every field.

## Offline use and the system clock

- With a plan and a recent check, Srāva works offline until your plan ends or for 14 days after the last check, whichever is sooner. Moving the system clock back does not extend them: Srāva also counts the time it has been running.
- If the system clock goes back, or the account file is edited or copied from another computer, Srāva becomes read-only until it can check your plan online once.
- When the plan or the offline period ends, your library stays readable. Connect to the internet to continue.

## Get started

New libraries open on one checklist: add your music folder, import a Rekordbox XML file, analyze tracks, and create your first DJ set. Srāva finds Rekordbox XML exports in the usual folders. A step gets a check mark when it is done. Select Skip for now at any time; everything stays in Import Music. After the import, select New set or Open library.

## Calmer and faster

- Every track list uses the All Tracks table: preview, queue and add-to-set actions appear when you point at a row or move focus to it.
- Energy and danceability in the inspector are sliders: one Tab stop each. Use the arrow keys or type 1 to 9 (0 for 10), or select a level.
- Secondary toolbar buttons are quieter, and small icon buttons have larger targets.
- Moving through tracks with the arrow keys no longer waits for layout or artwork: about 8 ms of blocking time for 20 steps in a 2,000-track library, from 673 ms. Generated artwork is drawn when the app is idle.
- The player waveform is drawn once per track, and the playhead moves every frame.
- The floating player no longer blurs the list scrolling under it.

## For the owner

Before you ship an account build:

1. Create a Google OAuth client of type Desktop app. Build with `SVARA_GOOGLE_CLIENT_ID=<id>.apps.googleusercontent.com`. Without it the Google button stays hidden.
2. Set the Worker secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and apply `cloud/migrations/0002_passwords_google.sql`.
3. Password hashing (Argon2id) uses WebAssembly. Check sign-up and password sign-in on staging: some Worker plans limit CPU time or WebAssembly compilation.
4. Sign in with Apple is not included. If Srāva goes to the Mac App Store with Google sign-in, App Store Review Guideline 4.8 requires it.

## Tests

`node test/start-screen-ui.mjs`, `node test/getting-started-ui.mjs`, `node test/every-button.mjs` (every visible control in both window layouts) and `node test/perf.mjs` (2,000 tracks) are new. `node --test test/*.test.mjs` covers the account service, the vault and the Google loopback flow.

[Previous release](RELEASE-0.8.1.md)
