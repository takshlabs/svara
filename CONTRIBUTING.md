# Contribute to Srāva

## Branches and pull requests

1. Start from current `main`. Use `feat/<scope>-<slug>`, `fix/<scope>-<slug>`, `perf/<scope>-<slug>`, `chore/<scope>-<slug>`, or `docs/<scope>-<slug>`.
2. Keep each change in its platform or shared area. Use Conventional Commits for commits and the PR title, such as `feat(mac): add a shortcut`, `fix(win): restore window focus`, or `perf(core): reduce redraws`.
3. Include the platform, checks, risks, and steps to undo the change in the PR. Apply the platform and type labels for release notes. Add screenshots for interface changes. Test existing libraries when a change adds a migration.
4. Merge through a PR into `main`. Prefer squash for routine PRs. Keep release commits when you integrate an active release branch.

Run `npm ci` and `npm run check`. Run `npm run mac` on macOS for Swift or bundle changes. Run `dotnet build desktop/windows/Svara.Windows.csproj -c Release` on Windows for native changes. On 0.8.2 and later, run `npm run windows` for installer changes.

The shared typecheck covers the modules listed in `tsconfig.check.json`. Expand that list when a change adds type coverage. Use job results from macOS and Windows for the platforms affected by a PR.

## Release

1. Update the version in `package.json` and `package-lock.json`. Move the release entries from Unreleased in `CHANGELOG.md` to a dated version heading.
2. Integrate the release commits through a PR. Confirm the Mac app and Windows installer build from the same commit. Test launch and upgrade on both systems.
3. Use an annotated tag with a `v` prefix, beginning with `v0.8.2`. Push that tag after the release workflow and both packagers are available in the tagged commit.
4. Review both artifacts and the checksums on the draft GitHub release. Keep test builds in draft until signing and release testing are complete.

[Release builds and signing](docs/RELEASING.md)
