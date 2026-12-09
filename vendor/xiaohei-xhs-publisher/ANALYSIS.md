# 小红书创作者平台：登录 / 上传 / 发布协议说明

本文整理本仓库实现所依赖的公开创作者平台接口与请求约定，便于维护签名与发布链路。

## 1. 登录

使用浏览器打开创作者平台登录页，用户扫码或短信登录后，从 Cookie 中读取会话。

关键 Cookie（与创作者平台一致）：`a1`、`web_session` 等。

本仓库用 Playwright 打开 `creator.xiaohongshu.com/login`，登录成功后导出 Cookie，按账号写入 `data/accounts/<name>.json`。

相关接口：

- 用户信息：`GET https://creator.xiaohongshu.com/api/galaxy/user/info`
- 个人主页：`GET https://creator.xiaohongshu.com/api/galaxy/creator/home/personal_info`

## 2. 签名

创作者 Web 请求常携带 `X-s`、`X-t`、`X-s-common`。

本仓库在 `assets/sign2/` 中加载创作者平台的 `window.cssSign`，通过 Playwright 调用：

```js
var res = window.cssSign(_url, jsonPostData);
// res['X-s'], res['X-t']
```

`cssSign` 核心形态（简化）：

```text
X-t = Date.now()
X-s = encode( MD5( X-t + fr + url + JSON.stringify(body) ) )
```

实现见 `src/sign.js`。

## 3. 上传

1. `GET https://creator.xiaohongshu.com/api/media/v1/upload/web/permit`
   - 参数：`biz_name=spectrum`、`scene`、`file_count`、`version=1`、`source=web`
2. 响应字段：`uploadTempPermits` / `fileIds` / `uploadAddr` / token /（可能含）`secretId`/`secretKey`
3. 对对象存储做 PUT 或分片：
   - `?uploads` 初始化
   - `partNumber` + `uploadId` 上传分片
   - `CompleteMultipartUpload` XML 合并

若 permit 返回 `secretId`/`secretKey`，COS 请求需生成  
`Authorization: q-sign-algorithm=sha1&q-ak=...`，并携带 `x-cos-security-token`。

上传主机以 permit 返回的 `uploadAddr` 为准。

## 4. 发笔记

- `POST https://edith.xiaohongshu.com/web_api/sns/v2/note`
- Header：`X-s`、`X-t`、`X-s-common`
- Body 常见字段：  
  `common` / `title` / `desc` / `image_info` / `video_info` / `file_id` /  
  `privacy_info` / `notePostTiming` / `business_binds` / `hash_tag` / `post_loc` /  
  `extra_info_json` 等

其它相关接口：

| 用途 | URL |
|------|-----|
| 话题搜索 | `edith.../web_api/sns/v1/search/topic` |
| 发布页 | `creator.../publish/publish`、`publish/imgNote` |
| Canvas | `www.../fe_api/burdock/v2/shield/registerCanvas` |

图文 Referer 使用 `/publish/imgNote`；发布页 Referer 带 source JSON。  
笔记 POST 的 `Content-Type` 为 `application/json;charset=UTF-8`；发布前可调用 `registerCanvas`。

## 5. 与本仓库模块对应

| 能力 | 实现 |
|------|------|
| 浏览器登录 | `src/login.js` |
| 多账号会话 | `src/accounts.js` |
| `cssSign` | `assets/sign2` + `src/sign.js` |
| 上传 / 发布 | `src/publish.js` |
| COS 签名 | `src/cosAuth.js` |
| Cookie 持久化 | `data/accounts/<name>.json` + `data/accounts.json` |

## 6. 局限

- `cssSign` 内部常量依赖打包脚本运行时，签名优先走原 JS。
- `registerCanvas` 完整 canvas 指纹算法可能随前端更新。
- 平台风控、验证码（HTTP 461/471）、签名版本会变化，需以实机 Cookie + 当前 `sign2.js` 为准。
