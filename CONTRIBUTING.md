# Contributing to next-waline

Use Node.js 22.13 or newer on the 22 or 24 release line and Yarn 3.6.1. Work from the repository root.

```sh
yarn install --immutable
yarn test
yarn demo
```

The demo starts a local preview. Stop it with Ctrl+C before running the full check.

## Before opening a pull request

1. Describe the observable problem and add a small regression test.
2. For a change to replies or validation, add a synthetic request and check both the response and the calls received by the upstream. Preserve server and browser entry point separation.
3. Run `yarn format` and `yarn check`. Include the Node version and test result in the pull request.
4. Update both READMEs for any public API change. Keep the lockfile in sync with dependency changes.

Only include material you can distribute under the [MIT license](./LICENSE). Use invented examples. See [Security](./SECURITY.md) for private reports.
