# Srāva 0.8.0 release check

Use 8796ca6 on the branded b2ff77f release. Keep the brand assets, audio engine, library format and playback rules. Test with local fixtures. Leave the open app and its library intact.

## Approaches

A defect-only pass would reduce the diff but leave the dark theme and keyboard gaps. The user selected the full pass. Include usability fixes with the verified repairs. Limit changes to issues that tests or inspection can demonstrate.

## Expected behavior

- Expand an Auto Group in pages of 200 tracks. Collapse and reopen it safely.
- Keep basket actions clear of track titles. Allow drag from the title. Keep Add track accessible in Flow and DJ Sets.
- Select the dots inside the drawn box in Scatter Map. Keep points visible at zoom limits. Display original values.
- Show only the tracks that automatic playback can reach in Queue.
- Keep keyboard focus visible and menus operable. Use readable controls and inspector values in dark and light themes. Keep the dock clear of content.

## Verification

Reproduce failures before edits. Test both browser engines, the macOS bundle, local accounts, library storage, import, analysis, playback, sets, export and restart. Review the final diff. Package a separate Apple Silicon ZIP. Report any gaps, including external services and hardware.
