# xhs-publisher

小红书**登录 + 图文/视频发布** Node.js 工具，支持多账号。

**多账号**：命名账号 + 当前账号指针；可用 `-a/--account` 指定，也可用 `accounts use` 切换。

协议说明见 [ANALYSIS.md](./ANALYSIS.md)。

## 能力

- 浏览器登录创作者平台，按账号保存 Cookie
- 多账号管理：`list` / `use` / `remove` / `rename`
- 使用 `assets/sign2` 中的 `window.cssSign` 生成 `X-s` / `X-t`
- `web/permit` 上传图片/视频到 ROS/COS
- 调用 `edith.xiaohongshu.com/web_api/sns/v2/note` 发布笔记

## 安装

```bash
cd xiaohei-xhs-publisher
cnpm install
# 若未自动装浏览器内核：
npx playwright install chromium
```

## 使用

### 1. 登录（写入账号）

```bash
# 无账号时自动创建并使用 default
node src/cli.js login

# 登录到指定账号（不存在则创建），并设为当前账号
node src/cli.js login -a alice
```

会打开 Chromium，请用小红书 App 扫码或短信登录。成功后 Cookie 写入 `data/accounts/<name>.json`。

旧版单文件 `data/cookies.json` 会在首次使用时自动迁移为账号 `default`。

### 2. 账号管理

```bash
node src/cli.js accounts list
node src/cli.js accounts use alice
node src/cli.js accounts rename alice alice2
node src/cli.js accounts remove alice2
node src/cli.js accounts current
```

### 3. 查看账号信息

```bash
node src/cli.js whoami
node src/cli.js whoami -a alice
```

### 4. 发布图文

```bash
node src/cli.js publish \
  --title "测试标题" \
  --desc "正文内容 #话题#" \
  --image ./examples/demo1.jpg \
  --image ./examples/demo2.jpg \
  --topic 生活

# 指定账号发布
node src/cli.js publish -a alice \
  --title "测试标题" \
  --desc "正文" \
  --image ./examples/demo1.jpg
```

### 5. 发布视频

```bash
node src/cli.js publish \
  --title "视频标题" \
  --desc "视频描述" \
  --video ./examples/demo.mp4 \
  --cover ./examples/cover.jpg
```

### 6. 定时 / 私密

```bash
node src/cli.js publish \
  --title "定时笔记" \
  --desc "晚上发" \
  --image ./a.jpg \
  --post-time "2026-12-01 20:00:00" \
  --private
```

## 代码调用

```js
import {
  loginWithBrowser,
  requireSession,
  listAccounts,
  useAccount,
  XhsClient,
  publishImageNote,
  closeSignBrowser,
} from './src/index.js';

await loginWithBrowser({ account: 'alice' });
useAccount('alice');

const session = requireSession(); // 当前账号；或 requireSession('alice')
const client = new XhsClient({ cookies: session.cookies });
const res = await publishImageNote(client, {
  title: '标题',
  desc: '正文',
  images: ['./a.jpg'],
});
console.log(listAccounts(), res);
await closeSignBrowser();
```

## 目录

```
xiaohei-xhs-publisher/
  assets/sign2/          # cssSign 签名资源
  src/
    accounts.js          # 多账号索引 / 迁移 / CRUD
    login.js             # Playwright 登录
    sign.js              # cssSign / x-s-common
    client.js            # 签名 HTTP 客户端
    publish.js           # 上传 + 发布
    cli.js               # 命令行
  data/
    accounts.json        # 账号索引 + current（本地，勿提交）
    accounts/<name>.json # 各账号 Cookie（本地，勿提交）
  ANALYSIS.md            # 协议说明
```

## 注意

- 仅供学习与自己账号自动化；请遵守小红书用户协议与平台规则。
- `data/` 下登录态默认被 `.gitignore` 忽略，请勿把 Cookie 推到 Git。
- 签名算法与风控会更新；若发布报签名错误，可用新版创作者前端重新导出 `cssSign` 替换 `assets/sign2/sign2.js`。
- 触发验证码（HTTP 461/471）时需在浏览器里重新登录或完成验证。
