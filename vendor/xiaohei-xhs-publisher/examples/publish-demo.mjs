/**
 * 编程方式调用示例（需先 login）
 *
 *   node examples/publish-demo.mjs
 *   node examples/publish-demo.mjs alice
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  requireSession,
  XhsClient,
  publishImageNote,
  closeSignBrowser,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const account = process.argv[2]; // 可选账号名

async function main() {
  const session = requireSession(account);
  console.log('使用账号:', session.account);
  const client = new XhsClient({ cookies: session.cookies });

  const info = await client.getUserInfo().catch(() => null);
  console.log('当前用户:', info?.name || info?.userName || info);

  const result = await publishImageNote(client, {
    title: 'API 发布测试',
    desc: '由 xhs-publisher 发布',
    images: [
      path.join(__dirname, 'demo1.jpg'),
      path.join(__dirname, 'demo2.jpg'),
    ],
  });
  console.log('发布结果:', result);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => closeSignBrowser());
