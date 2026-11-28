# Publishing to the Obsidian Community directory

## Release files

Run `npm ci`, `npm test`, and `npm run package` with Node.js 22 or later. The repository root must contain `README.md`, `LICENSE`, and `manifest.json`.

For each version, keep `manifest.json` and `versions.json` in sync. Create a GitHub Release with an exact semantic version tag matching the manifest, such as `0.3.0`. Attach `dist/main.js`, `dist/manifest.json`, and `dist/styles.css` as individual assets. The ZIP is a convenience for manual installation.

## Initial submission

1. Sign in to the [Obsidian Community directory](https://community.obsidian.md).
2. Connect the GitHub account that owns or administers the repository.
3. Add the GitHub repository under the community profile's plugin submissions.
4. Review the automated checks. Resolve errors by publishing a new matching release, then publish the listing from the directory.
5. Publish subsequent version updates through GitHub Releases. The initial listing stays associated with the plugin's existing identifier.

See [Submit your plugin](https://docs.obsidian.md/Plugins/Releasing/Submit%20your%20plugin), [Submission requirements](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins), and [Manage your entry](https://docs.obsidian.md/community-directory/manage-entry).
