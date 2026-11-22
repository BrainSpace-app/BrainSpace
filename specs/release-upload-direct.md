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
- [ ] A tag or a release uploads no workflow artifacts; a manual run on a branch still keeps its packages as artifacts
      for one day, a pull request keeps none.
- [ ] The build job's checkout keeps no credentials, so the write token reaches only the upload step.

## Out of scope

- The two runs a published release starts (tag push and release event).
- GitHub billing and the spending limit for the hosted runners.
