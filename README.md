[简体中文](./README.zh-CN.md)

# Next Waline

A React 19 discussion UI and Next.js App Router handlers for an existing Waline server. Use stable discussion IDs, check that a reply belongs to a public thread, and keep upstream metadata out of the browser.

[Local Next.js demo](./demo/app) · [Server entry](./src/server/index.ts) · [Headless API](./src/client/headless.ts) · [MIT](./LICENSE)

## Try it locally

Use Node.js 22.13+ or 24 and Yarn 3.6.1.

```sh
yarn install --immutable
yarn demo
```

Open the address printed by Next.js. Reply to the sample question using `guest@example.test`, change sort order, or switch to Simplified Chinese. The demo uses an in-memory fixture and discards the email. Use fictional details. Other visitors to the same process share the demo threads.

## Connect an app

This is a source preview. Build a local archive from this checkout.

```sh
yarn build
yarn pack --out next-waline.tgz
```

Copy the archive to your Next.js app and run `yarn add next-waline@file:./next-waline.tgz`. React and React DOM are peer dependencies.

### 1. Configure the server

Set `WALINE_SERVER_URL` in your server environment. Use a trusted HTTPS origin without a path, query or credentials. For local development, HTTP loopback is accepted, for example `http://localhost:8360`. Never derive the origin from a browser request.

```ts
// app/api/comments/route.ts
import { createCommentsHandler } from 'next-waline/server'

const published = new Set(['article:one', 'board:guestbook'])

export const { GET, POST } = createCommentsHandler({
  serverURL: process.env.WALINE_SERVER_URL!,
  isDiscussionAllowed: (key) => published.has(key),
})
```

Replace the sample set with a current publication check. It may be asynchronous. Keep the handler at module scope so that requests share a limiter. The default accepts one submission per 60 seconds in a **single shared bucket**. To split it by visitor, supply `getClientKey(request)` using an identity established by your host. Never trust arbitrary forwarding headers. In-memory limits reset on restart and are local to one process. Apply separate request limits at the edge, especially for reply lookups.

### 2. Render the discussion

```tsx
import { Comments } from 'next-waline'
import 'next-waline/styles.css'

export default function Post() {
  return <Comments discussionId="article:one" locale="en" />
}
```

Use the same key when the article URL changes. Keys are case-sensitive, contain 1–128 characters, start with an ASCII letter or digit and can also contain `.`, `_`, `:` and `-`. Existing path-based discussions need a migration plan. The adapter never rewrites upstream history.

| UI option       | Meaning                                                                             |
| --------------- | ----------------------------------------------------------------------------------- |
| `locale`        | `en` (default) or `zh-CN`                                                           |
| `endpoint`      | Same-origin path, default `/api/comments`. Match your trailing slash configuration. |
| `renderComment` | Override the body of each comment with a React node.                                |
| CSS             | Optional. Set `--nw-accent`, `--nw-on-accent` and `--nw-radius` on a parent.        |

For a custom UI, import `useComments` from `next-waline/headless`. It returns `threads`, `page`, `totalPages`, `setPage`, `sort`, `setSort`, `reply`, `submit`, `reload` and request state. Pass a comment to `reply`, or `null` to cancel. Submit `{ mail, nick?, comment }`. A failed network response may follow a successful write. Check `submitFailure.kind` and refresh before retrying an unconfirmed submission.

## Data and compatibility

- Requests use the Waline public comment API. The adapter expects numeric IDs and a list envelope with top-level rows and their immediate `children`. A reply to a reply keeps the same root. Reply lookup stops after 100 pages of 100 roots.
- The server accepts a JSON body up to 64 KiB. Comments are limited to 2,000 Unicode code points and names to 32. The upstream timeout is 10 seconds **per request** with a 1,000,000-byte response cap. Override these with `timeoutMs` and `maxResponseBytes`.
- Email is sent to Waline for a real submission. This adapter omits the mail field, IP, avatar and upstream error details from responses. A missing nickname becomes `Guest`. Names and comment text are public. Review your Waline retention and moderation settings.
- The server filters HTML on both reads and writes with [an explicit allowlist](./src/server/projection.ts). The default UI expects that processed response. Use only your trusted adapter for `endpoint`. Do not expose a private upstream directly to visitors.
- The demo targets Next.js 15.5.31. Local integration checks used Waline 1.43.4 with SQLite and a local empty OAuth service list. Other backends and versions need their own compatibility checks. This is an independent integration.

`yarn check` runs formatting, the TypeScript build, tests, ESLint and a production build of the local demo. Tests use synthetic fixtures and need no running Waline service.

[Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [Changelog](./CHANGELOG.md)
