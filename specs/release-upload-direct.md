# Release upload without artifacts

## Goal

A tag's packages reach its GitHub release even when the account's artifact storage is used up. The v0.2.0 release got
no AppImage or .deb because `actions/upload-artifact` failed with "Artifact storage quota has been hit".

## Acceptance criteria

- [ ] A tag `v*` (push or published release) creates the release as a draft before the builds, unless it exists already.
- [ ] Each build job attaches its own packages from `dist/release/` to the release with `gh release upload --clobber`, so
      a re-run replaces them.
- [ ] The `release` job publishes the draft only after every build job succeeded; a release that is published already
      stays as it is.
- [ ] No run uploads workflow artifacts. Packages of a build without a tag are checked and dropped; a prerelease tag
      such as `v0.3.0-rc.1` gives every system's packages for testing.
- [ ] The build job's checkout keeps no credentials, so the write token reaches only the upload step.

## Out of scope

- The two runs a published release starts (tag push and release event).
- GitHub billing and the spending limit for the hosted runners.
