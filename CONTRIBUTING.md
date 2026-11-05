# Contributing

Bug reports, ideas and pull requests are welcome. For a larger change, open an issue first so that we can agree on the
direction before you build it.

## Setup

You need Node 24 and pnpm (`corepack enable` installs the version from `package.json`).

```sh
pnpm install
pnpm dev
```

The macOS helpers in `native/` also need the Xcode command line tools.

## Before you open a pull request

```sh
pnpm typecheck
pnpm lint
pnpm test
```

- Write the title as a [Conventional Commit](https://www.conventionalcommits.org/en/v1.0.0/), for example
  `fix(scheduler): keep the due date`. CI checks it, and the squash merge uses it as the commit message. The types are
  `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore` and `revert`.
- Solve one problem per pull request.
- Add or change tests for the behavior you change.
- Describe what you checked, and add before and after screenshots for a UI change.

## License

By contributing, you agree that your contribution is licensed under [AGPL-3.0-or-later](LICENSE).
