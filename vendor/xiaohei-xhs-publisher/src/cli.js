#!/usr/bin/env node
/**
 * CLI：
 *   node src/cli.js login [-a name]
 *   node src/cli.js whoami [-a name]
 *   node src/cli.js publish -a name --title "标题" ...
 *   node src/cli.js accounts list|use|remove|rename
 */

import { Command } from 'commander';
import { loginWithBrowser, requireSession } from './login.js';
import { XhsClient, closeSignBrowser } from './client.js';
import { publishImageNote, publishVideoNote } from './publish.js';
import {
  listAccounts,
  getCurrentAccountName,
  useAccount,
  removeAccount,
  renameAccount,
  updateAccountProfile,
  resolveAccountName,
} from './accounts.js';

const program = new Command();
program
  .name('xhs-publisher')
  .description('小红书登录 + 发布（多账号）')
  .option('-a, --account <name>', '账号名（默认使用当前账号）');

function resolveCliAccount(opts = {}) {
  return opts.account || program.opts().account;
}

program
  .command('login')
  .description('打开浏览器登录创作者平台并保存到账号')
  .option('-a, --account <name>', '账号名（默认当前账号；若无账号则创建 default）')
  .option('--headless', '无头模式（一般扫码登录请不要开）', false)
  .option('--timeout <sec>', '超时秒数', '300')
  .option('--no-set-current', '登录后不切换为当前账号')
  .action(async (opts) => {
    try {
      await loginWithBrowser({
        headless: !!opts.headless,
        timeoutMs: Number(opts.timeout) * 1000,
        account: resolveCliAccount(opts),
        setCurrent: opts.setCurrent !== false,
      });
    } finally {
      await closeSignBrowser();
    }
  });

program
  .command('whoami')
  .description('读取指定/当前账号的用户信息')
  .option('-a, --account <name>', '账号名（默认当前账号）')
  .action(async (opts) => {
    try {
      const session = requireSession(resolveCliAccount(opts));
      console.log(`账号: ${session.account}`);
      const client = new XhsClient({ cookies: session.cookies });
      let info;
      try {
        info = await client.getUserInfo();
      } catch (e1) {
        console.warn('user/info 失败，尝试 personal_info…', e1.message);
        info = await client.getPersonalInfo();
      }
      try {
        updateAccountProfile(session.account, info?.data || info || {});
      } catch {
        // 索引更新失败不阻断输出
      }
      console.log(JSON.stringify(info, null, 2));
    } finally {
      await closeSignBrowser();
    }
  });

program
  .command('publish')
  .description('发布图文或视频笔记')
  .option('-a, --account <name>', '账号名（默认当前账号）')
  .requiredOption('-t, --title <title>', '标题')
  .option('-d, --desc <desc>', '正文', '')
  .option('-i, --image <path>', '图片路径（可多次）', collect, [])
  .option('-v, --video <path>', '视频路径')
  .option('--cover <path>', '视频封面')
  .option('--topic <name>', '话题名（可多次）', collect, [])
  .option('--post-time <datetime>', '定时发布，如 2026-12-01 18:00:00')
  .option('--private', '仅自己可见', false)
  .option('--quick-sign', '使用纯 Node 快速签名（不推荐，默认用 cssSign）', false)
  .action(async (opts) => {
    try {
      const session = requireSession(resolveCliAccount(opts));
      console.log(`使用账号: ${session.account}`);
      const client = new XhsClient({
        cookies: session.cookies,
        useCssSign: !opts.quickSign,
      });

      let result;
      if (opts.video) {
        result = await publishVideoNote(client, {
          title: opts.title,
          desc: opts.desc,
          video: opts.video,
          cover: opts.cover || null,
          topics: opts.topic || [],
          postTime: opts.postTime || null,
          isPrivate: !!opts.private,
        });
      } else {
        if (!opts.image?.length) {
          throw new Error('请至少传一张 --image，或使用 --video');
        }
        result = await publishImageNote(client, {
          title: opts.title,
          desc: opts.desc,
          images: opts.image,
          topics: opts.topic || [],
          postTime: opts.postTime || null,
          isPrivate: !!opts.private,
        });
      }
      console.log('发布成功:');
      console.log(JSON.stringify(result, null, 2));
    } catch (err) {
      console.error('发布失败:', err.message);
      if (err.data) console.error(JSON.stringify(err.data, null, 2));
      process.exitCode = 1;
    } finally {
      await closeSignBrowser();
    }
  });

const accounts = program.command('accounts').description('多账号管理');

accounts
  .command('list')
  .description('列出全部账号')
  .action(() => {
    const current = getCurrentAccountName();
    const items = listAccounts();
    if (!items.length) {
      console.log('暂无账号。请先: node src/cli.js login');
      return;
    }
    for (const item of items) {
      const mark = item.name === current ? '*' : ' ';
      const nick = item.nickname ? `  ${item.nickname}` : '';
      const uid = item.userId ? `  (${item.userId})` : '';
      const updated = item.updatedAt ? `  ${item.updatedAt}` : '';
      console.log(`${mark} ${item.name}${nick}${uid}${updated}`);
    }
    console.log(`\n当前账号: ${current || '(未设置)'}`);
  });

accounts
  .command('use')
  .description('切换当前账号')
  .argument('<name>', '账号名')
  .action((name) => {
    const used = useAccount(name);
    console.log(`已切换当前账号为: ${used}`);
  });

accounts
  .command('remove')
  .description('删除账号及其登录态')
  .argument('<name>', '账号名')
  .action((name) => {
    const result = removeAccount(name);
    console.log(`已删除账号: ${result.removed}`);
    console.log(`当前账号: ${result.current || '(无)'}`);
  });

accounts
  .command('rename')
  .description('重命名账号')
  .argument('<oldName>', '原账号名')
  .argument('<newName>', '新账号名')
  .action((oldName, newName) => {
    const renamed = renameAccount(oldName, newName);
    console.log(`已重命名: ${oldName} → ${renamed}`);
    console.log(`当前账号: ${getCurrentAccountName() || '(无)'}`);
  });

accounts
  .command('current')
  .description('显示当前账号')
  .action(() => {
    try {
      const name = resolveAccountName(undefined);
      console.log(name);
    } catch (err) {
      console.log('(无)');
      console.error(err.message);
      process.exitCode = 1;
    }
  });

function collect(value, prev) {
  prev.push(value);
  return prev;
}

program.parseAsync(process.argv).catch(async (err) => {
  console.error(err.message || err);
  await closeSignBrowser();
  process.exit(1);
});
