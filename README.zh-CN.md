[English](./README.md)

# Next Waline

面向现有 Waline 服务的 React 19 评论界面和 Next.js App Router 路由。使用稳定的讨论标识，核对回复是否属于当前公开讨论，并限制浏览器能收到的上游数据。

[本地 Next.js 示例](./demo/app) · [服务端入口](./src/server/index.ts) · [无界面 API](./src/client/headless.ts) · [MIT 许可证](./LICENSE)

## 运行示例

使用 Node.js 22.13 以上的 22 系列或 24 系列，以及 Yarn 3.6.1。

```sh
yarn install --immutable
yarn demo
```

打开 Next.js 打印的本地地址。可使用 `guest@example.test` 回复示例问题，切换排序和简体中文。示例使用内存数据，不保存邮箱。同一进程的访客共享示例讨论，请只使用虚构信息。

## 接入应用

当前按源码分发。在本仓库中生成本地压缩包。

```sh
yarn build
yarn pack --out next-waline.tgz
```

将压缩包复制到 Next.js 应用，运行 `yarn add next-waline@file:./next-waline.tgz`。应用需提供 React 和 React DOM。

### 1. 配置服务端

在服务端环境变量中设置 `WALINE_SERVER_URL`。使用可信 HTTPS 源地址，不带路径、查询串或凭据。本地开发可以使用回环 HTTP 地址，例如 `http://localhost:8360`。不要根据浏览器输入动态选择上游。

```ts
// app/api/comments/route.ts
import { createCommentsHandler } from 'next-waline/server'

const published = new Set(['article:one', 'board:guestbook'])

export const { GET, POST } = createCommentsHandler({
  serverURL: process.env.WALINE_SERVER_URL!,
  isDiscussionAllowed: (key) => published.has(key),
})
```

请将示例集合替换为实时公开状态校验，可使用异步函数。把处理器放在模块顶层以便复用限流器。默认**所有访客共享每 60 秒一次的提交额度**。如需按访客区分，请通过 `getClientKey(request)` 提供由可信平台确定的身份，不能直接信任任意转发头。内存限流只适用于单进程，重启后清零。建议在入口层单独限制请求频率，尤其是回复查找请求。

### 2. 渲染评论

```tsx
import { Comments } from 'next-waline'
import 'next-waline/styles.css'

export default function Post() {
  return <Comments discussionId="article:one" locale="zh-CN" />
}
```

文章地址变化后继续使用原讨论标识。标识区分大小写，长度为 1–128 个字符，由英文字母或数字开头，后续还可包含 `.`、`_`、`:` 和 `-`。已有按路径保存的讨论需要另行规划迁移。适配器不会改写上游历史。

| 参数            | 含义                                                                  |
| --------------- | --------------------------------------------------------------------- |
| `locale`        | `en`（默认）或 `zh-CN`                                                |
| `endpoint`      | 同源路由，默认 `/api/comments`。请与应用的尾斜杠配置保持一致。        |
| `renderComment` | 用 React 节点定制评论正文。                                           |
| CSS             | 样式可选。父元素支持 `--nw-accent`、`--nw-on-accent`、`--nw-radius`。 |

自定义界面可从 `next-waline/headless` 导入 `useComments`。它返回 `threads`、`page`、`totalPages`、`setPage`、`sort`、`setSort`、`reply`、`submit`、`reload` 和请求状态。向 `reply` 传入评论，传入 `null` 取消回复。提交对象为 `{ mail, nick?, comment }`。网络失败时评论可能已经写入，请查看 `submitFailure.kind`，结果未确认时先刷新核对再决定是否重发。

## 数据与兼容性

- 使用 Waline 公开评论接口。要求数字 ID，列表按顶层评论分页，每条携带本页完整的 `children`。回复已有回复时保留原根评论。核对父级最多读取 100 页，每页 100 个根评论。
- 提交 JSON 上限为 64 KiB，正文上限为 2,000 个 Unicode 码点，昵称上限为 32 个码点。每次上游请求默认限时 10 秒，响应上限为 1,000,000 字节。可用 `timeoutMs`、`maxResponseBytes` 调整。
- 真实提交会将邮箱送至 Waline。适配器不会在公开响应中返回邮箱字段、IP、头像或上游错误详情。未填写昵称时显示 `Guest`。昵称和正文公开，请检查 Waline 的保存与审核设置。
- 列表与提交响应都会按[明确的允许清单](./src/server/projection.ts)清洗 HTML。默认界面依赖这一步，`endpoint` 只应连接自己的可信适配器。避免让访客直接访问私有上游。
- 示例使用 Next.js 15.5.31。本地集成验证使用 Waline 1.43.4、SQLite 和返回空服务列表的本地 OAuth 接口。其他后端和版本需单独验证。本项目为独立集成。

`yarn check` 检查格式、编译 TypeScript、运行测试和 ESLint、构建生产模式示例。测试使用合成数据，无需启动 Waline。

[贡献指南](./CONTRIBUTING.md) · [安全报告](./SECURITY.md) · [变更记录](./CHANGELOG.md)
