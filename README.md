# fabu-cli · 发布 Ready

本地多平台视频与图文发布工具。Web 工作台与 `fabu` CLI 共用账号、SQLite 任务数据库、执行队列和 Playwright 自动化。无需软件账号、订阅或云端服务。

支持通过 Web 界面操作，也可以由 AI Agent 使用 JSON 任务文件调用 CLI，完成素材校验、多账号任务创建、进度查询和提交结果核实。平台账号仍需由用户登录。

- **多平台**：抖音、快手、视频号、B站、搜狐视频和小红书，具体动作支持范围见下方能力表。
- **共享工作流**：Web 与 CLI 共用账号、任务队列和执行结果。
- **可恢复任务**：SQLite 持久化、幂等创建、账号互斥、取消与失败重试。
- **结构化输出**：JSON / JSONL、明确退出码、截图与 HTML 现场，便于 Agent 集成。

## 获取项目

```sh
git clone https://github.com/lihuithe/fabu-cli.git
cd fabu-cli
```

安装下方环境和依赖后，执行 `npm start` 打开工作台，或使用 CLI 标准流程。当前通过源码运行，`package.json` 的 `private: true` 用于防止误发布到 npm，不影响 GitHub 仓库公开访问。

给 Codex、Cursor 等 Agent 用的安装与话术模板见 [docs/agent-tutorial.md](docs/agent-tutorial.md)；Skill 模板在 [skills/fabu-cli/](skills/fabu-cli/)。

## 环境与安装

- Node.js **22.12 或更高版本**。
- Google Chrome，以及有桌面会话的本机环境。首次绑定、验证码或登录失效需要人在 Chrome 中完成平台登录。
- FFmpeg 中的 **ffprobe**，用于真实读取视频方向、时长、图片尺寸和封面比例。macOS 可安装 FFmpeg，Windows 将 FFmpeg 的 `bin` 目录加入 PATH；也可以设置 `FFPROBE_PATH` 为可执行文件绝对路径。

优先安装依赖：

```sh
cnpm install
# 镜像不可用时：
npm install --registry=https://registry.npmjs.org
```

直接从项目运行 CLI，无需全局安装：

```sh
node bin/fabu.js --help
node bin/fabu.js doctor --json
```

需要在其他目录直接使用 `fabu` 时，在项目目录执行 `npm link`。下文的 `fabu` 均可替换为 `node /项目绝对路径/bin/fabu.js`。

## 启动 Web 或后台服务

原有双击启动脚本及以下命令继续可用：

```sh
npm start
npm run serve
```

`npm start` 打开 Web 工作台；`npm run serve` 仅启动前台服务。默认监听 `127.0.0.1:8000`，占用时自动尝试后续端口。已通过 CLI 启动后台服务时，`npm start` 会打开已有服务的网页。

Agent 推荐使用常驻后台服务：

```sh
fabu service start --json
fabu service status --json
fabu service stop --json
```

后台服务独立于 CLI 进程。关闭 Web 标签页、CLI 查询结束或等待超时均不取消发布任务。停止服务会关闭它持有的 Chrome 窗口，把未完成的执行标记为中断，不会在下次启动时自动重放。

同一个数据目录只允许一个服务实例。端口、实例 ID、访问凭据和进程 ID 记录在 `.fabu/instance.json` 中，CLI 自动发现并校验，不依赖固定端口。

## 平台能力

| 平台 | 视频直接发布 | 图文直接发布 | 浏览器准备后手动发布 | 定时发布可提前 |
|---|---|---|---|---|
| 小红书 | 支持 | 支持 | 仅直接发布 | 1 小时至 15 天 |
| 抖音 | 支持 | 支持 | 视频、图文 | 2 小时至 14 天 |
| 快手 | 支持 | 暂不支持 | 视频、图文 | 5 分钟至 14 天 |
| 视频号 | 支持 | 暂不支持 | 视频、图文 | 5 分钟至 15 天 |
| B站 | 支持 | 不支持 | 视频 | 5 分钟至 15 天 |
| 搜狐视频 | 支持 | 不支持 | 视频 | 1 小时至 7 天 |

`prepare` 会上传素材、填写资料并保留 Chrome 窗口，供人检查后发布。`submit` 会直接向平台提交作品，收到明确回执后返回 `submitted`。回执表示平台已接受提交，审核和公开状态以平台为准。

**小红书的视频和图文均支持立即发布和定时发布。** 两种内容都由仓库内的 `vendor/xiaohei-xhs-publisher` 执行。预约任务会在执行时上传素材并提交预约时间，由小红书按预约处理。

- **绑定账号**可运行 `fabu accounts login --platform xiaohongshu --wait`。在工作台选择该账号并勾选「小红书直接发布」。
- **通过 CLI 发布**时，在任务目标填写 `"platform": "xiaohongshu"`、绑定的 `account_id` 和 `"action": "submit"`。立即发布可省略预约时间。定时发布可在目标上填写 `scheduled_at`，例如 `2026-12-10T20:00:00+08:00` 表示北京时间 12 月 10 日 20:00。多个目标可共用 `schedule.at`。
- **笔记设置**支持最多 20 字的标题、话题和私密可见（`"visibility": "private"`）。视频可选封面，横屏用 4:3，竖屏用 3:4。发布前可用 `fabu tasks validate` 预检素材和参数，提交后可在任务结果的 `evidence` 中查看接口回执。

搜狐视频使用平台键 `sohu`。运行 `node bin/fabu.js accounts login --platform sohu --wait` 绑定账号，或在工作台的「平台账号」页绑定。视频任务可准备或提交。搜狐独立标题最多 500 字，简介最多 300 字，固定话题与普通话题合计最多 5 个、100 字。可传 `media.covers["16:9"]` 设置封面。目标支持 `declaration`、`visibility`（`public` 或 `private`）、`allow_download` 和 `scheduled_at`。预约范围为北京时间当前时刻之后 1 小时至 7 天，精确到分钟。

使用 Chrome 填表的平台遇到点字或滑块验证码时，任务进入 `awaiting_verification`。在该任务的 Chrome 窗口手动完成验证后，程序继续执行。单次验证最多等待 2 小时，期间可查询状态或取消任务。提交后遇到验证时保留提交记录并核对回执。

以字幕准备素材时，读取视频同名 SRT，按内容填写标题、简介和相关话题，再从同编号目录选择匹配的封面。营销口播可选「内容含营销信息」。CLI 使用任务清单里填写的文案。

快手作品没有独立标题，`title` 可留空（仅用于任务记录），简介取自 `description`；话题最多添加 4 个；作者声明仅支持“内容为AI生成”“演绎情节，仅供娱乐”“个人观点，仅供参考”，不填即不添加声明；自定义封面只需 `3:4`，未提供时使用快手推荐封面。

视频号定时发布还会直接读取作品管理列表，核对同一作品记录的完整标题和北京时间预约时刻。匹配后记录 `platform_receipt`，并以 `verification: scheduled_post_record` 标明依据，无需识图；只有页面跳转、标题或时间不匹配，以及点击前已存在的匹配记录都不会作为本次成功依据。

平台页面发生变化、需要二次确认、网络异常或超时时，任务可能返回 `submission_unknown`，不会自动重新点击。通过 `fabu capabilities --json` 获取当前支持范围、标题长度、声明选项、封面要求和预约时间限制。

预约功能填写平台预约时间；本工具不提供到点启动浏览器的本地定时调度。`prepare` + 预约时间仍需人工最终提交。

## Agent 的标准流程

```sh
fabu doctor --json
fabu service start --json
fabu capabilities --json
fabu schema task --json
fabu accounts list --json
```

账号 ID 必须来自账号列表。`bound` 代表本地登录态文件存在且未被标记失效，不是实时在线验证；打开平台后仍可能发现过期。

需要登录时：

```sh
fabu accounts login --platform douyin --remark 主账号 --json
fabu accounts login-status BINDING_ID --json
# 或等待人在窗口内完成登录
fabu accounts login --platform douyin --wait --timeout 300 --json
# 重新登录已有账号，保留原账号 ID
fabu accounts login --platform douyin --account-id ACCOUNT_ID --json
```

CLI 不会索要或代填平台密码、验证码。登录过程状态在本次服务中有效，服务重启后用账号列表确认是否绑定成功；未完成的绑定需重新发起。

复制并填写 [视频示例](examples/video-job.json) 或 [图文示例](examples/image-text-job.json)，替换素材路径、账号 ID、内容声明和幂等键：

```sh
fabu tasks validate --file /path/to/job.json --json
fabu tasks create --file /path/to/job.json --json
fabu tasks wait TASK_ID --timeout 600 --json
```

预检查会把素材流式传给**本地服务**进行媒体读取和校验，结束后删除临时上传；不会访问发布平台、打开发布窗口或创建持久化任务。实际执行时会再次检查账号和预约时间。

创建任务返回 `data.task.id`。`tasks wait` 等待当前执行结束，`prepare` 成功后返回准备结果及人工检查提示，不会一直等待人工点击发布。

### 输入约定

- 支持 `--file /path/job.json` 和 `--file -`（从 stdin 读取 JSON）。
- 文件内相对素材路径以 JSON 文件所在目录为基准；stdin 输入以当前目录为基准，可用 `--base-dir` 覆盖。
- 图片数组严格保留顺序。
- 视频尺寸由 ffprobe 读取，包含旋转信息，不使用调用者声明的宽高。
- 视频支持 MP4、MOV、AVI、MKV、WebM，单文件最大 20 GiB；图文最多 18 张，每张不超过 30 MiB，支持 JPG、JPEG、PNG、WebP。平台的实际账号限制仍以平台页面为准。
- 自定义视频封面放在 `media.covers`：键为 `3:4`、`4:3`、`16:9`，值为路径；各平台所需封面必须整套上传，也可以全部省略使用平台默认封面。
- `content` 支持通用 `title`、`description`、`topics` 数组和 `fixed_topic`。
- `targets` 支持独立 `title`、`action`、`declaration`、`scheduled_at`。抖音图文还支持 `bgm`：`random`（默认，在推荐列表前 10 首中随机选一首作为背景音乐）或 `none`（不加音乐）；其他平台或视频任务填写 `bgm` 会被拒绝。选择音乐是尽力而为的步骤，失败时只记录 WARNING 并保存 `bgm_warning_douyin.png/html`，不会阻止准备或发布。视频号支持 `original`、`short_title`、`hide_location`；支持位置搜索的视频平台可设置 `location`。
- `action` 默认 `prepare`，目标上的 `action` 可覆盖通用设置。不支持的能力返回错误，不会静默降级。
- `close_after_submit` 默认 `true`，仅对已确认提交的任务生效。准备或失败现场仍保留，直到手动关闭窗口或执行 `close-windows`。
- `schedule.at` 和目标 `scheduled_at` 必须携带明确时区，精度为整分钟，例如 `2026-09-06T12:00:00+08:00`。服务转换为平台的 `Asia/Shanghai` 时间。Web 表单传入浏览器时区，再做同样转换。
- 通用预约 `schedule.at` 要求提前 2 小时至 14 天，分钟为 5 的倍数。目标独立预约 `scheduled_at` 的提前量见[平台能力表](#平台能力)。B站按 5 分钟递增，其余平台精确到 1 分钟。
- 未知字段会被拒绝。完整字段定义以 `fabu schema task --json` 为准。

### 幂等与恢复

CLI 创建任务必须提供 `idempotency_key`，也可使用 `--idempotency-key KEY`。同一业务操作的网络重试必须保留原 key。相同 key 和相同输入、媒体内容返回原任务，内容变化则返回 `IDEMPOTENCY_CONFLICT`。要有意发布另一条内容，使用新 key。

```sh
fabu tasks get TASK_ID --json
fabu tasks list --limit 30 --offset 0 --json
fabu tasks logs TASK_ID --json
fabu tasks logs TASK_ID --after 100 --follow --jsonl
fabu tasks artifacts TASK_ID --json
fabu tasks cancel TASK_ID --json
fabu tasks close-windows TASK_ID --json
fabu tasks retry TASK_ID --failed-only --json
```

同一账号跨视频、图文任务互斥，也与重新登录、资料刷新、删除互斥。准备窗口保留期间继续占用账号锁；检查完成后关闭窗口，后续任务才能启动。全局运行并发默认 2，任务窗口上限默认 8，避免无限打开 Chrome。

重试只针对失败、中断或取消的账号，成功账号不会重放。可用 `--platform` 和 `--account-id` 选择单个账号。排队或重试时预约时间已过期会返回错误，此时应修改时间并创建使用新 key 的任务。

`submission_unknown` 必须先核实：

```sh
# 原窗口仍在时，只读取新的成功回执，不会再次点击发布
fabu tasks verify TASK_ID --platform douyin --account-id ACCOUNT_ID --json

# 到平台检查作品/投稿记录后，明确记录核实结果与依据
fabu tasks reconcile TASK_ID --platform douyin --account-id ACCOUNT_ID \
  --result submitted --note '已在平台投稿列表确认本次作品及提交时间' --json

# 确认没有提交才使用 not_submitted，之后可明确重试
fabu tasks reconcile TASK_ID --platform douyin --account-id ACCOUNT_ID \
  --result not_submitted --note '已核对平台作品和草稿记录，确认未提交' --json
```

不能把“没有看到成功提示”当作“未提交”的依据。`reconcile` 是调用者的核实记录，结果中会标注 `caller_verification`，与程序观测到的 `platform_receipt` 区分。

视频号普通发表会在最终点击前临时读取作品列表作为对照，随后核对同一账号的作品总数、完整标题记录数是否增加，并读取同条记录的“处理中 / 审核中”或本次提交后的发表时间。满足条件即表示平台接受提交，不必等待审核或公开视频。旧同名记录、仅跳转列表页或其他视频的状态不算本次成功；无法读取对照时，要求列表中出现同名且状态为“处理中 / 审核中”或发表时间不早于本次点击的记录，并以 `verification: new_post_record_without_baseline` 标明，否则保留为待核实，绝不自动重发。定时发表继续精确核对标题和预约时间。

视频号未勾选原创时，点击“发表”后可能弹出“声明原创的视频有机会获得广告分成”提示，程序识别到该提示后会点击“直接发表”。

快手提交后会跳转到作品管理页且没有稳定的成功提示，程序读取列表中简介开头一致、“已发布”时间不早于本次点击的记录作为回执（`verification: new_post_record`）。

B站上传页在前端初始化完成前就已渲染文件框，过早写入会被丢弃；程序会等待页面加载完成、“上传视频”按钮可见后再选择文件。

提交核验会保存 `submission_diagnostic_<平台>.json`（提交时间、前后记录计数、匹配状态、回执或错误原因）。未能核实时另存 `submission_unknown_<平台>.png/html`，可通过 `tasks artifacts TASK_ID` 查询；再次执行 `tasks verify` 会沿用原任务的提交前对照并更新诊断日志，不会再次点击发布。

## 输出和退出码

`--json` 下 stdout 只有 JSON，日志/提示不混入 stdout；`--jsonl` 日志每行一个事件，事件有递增 `seq`，支持断点读取。

成功响应：`{"schema_version":1,"success":true,"data":...}`。

错误响应：`{"schema_version":1,"success":false,"error":{"code":"...","message":"...","retryable":false,"next_action":null}}`，附带兼容 Web 的 `detail`。

`success` 表示命令/查询成功；任务是否完成需读取任务字段：

- `status`：`queued`、`running`、`completed`、`cancelled`、`interrupted`。
- `execution_status`：执行期间为 queued/running，结束后为 `succeeded`、`partial_failed`、`failed`、`needs_attention`、`cancelled`。
- 每个账号的 `outcome`：`prepared`、`submitted`、`submission_unknown`、`failed`、`cancelled`、`interrupted`、`not_submitted`；整体可能为 `mixed`。
- `next_actions`：人工检查、登录或核实提交结果的操作提示。
- `results`、`items`：每账号结果、执行次数、窗口是否可用、错误码和证据路径。

| 退出码 | 含义 |
|---|---|
| 0 | 命令成功；wait 表示所有账号完成请求的动作 |
| 1 | 执行失败或服务中断 |
| 2 | 参数错误、能力不支持、冲突或资源不存在 |
| 3 | 等待/请求超时，任务不因此取消 |
| 4 | 部分账号失败 |
| 5 | 需要登录或核实提交结果 |
| 6 | 任务取消 |
| 7 | 服务、环境依赖或本地认证不可用 |

`get/list` 查询本身成功返回 0；`wait/verify` 根据任务结果设置退出码。`prepare` 请求准备完成时返回 0，人工发布不属于该动作的完成条件。

## 数据与配置

默认继续使用项目目录中的账号资料：

- `account_data/`：账号信息和平台登录态，Web 与 CLI 共用。
- `.fabu/tasks.sqlite`：任务、输入计划、执行结果、幂等索引和事件日志。
- `.fabu/instance.json`：本机服务凭据，使用仅当前用户可读写的文件权限。
- `.fabu/service.log`：后台服务日志。
- `task_files/managed/`：持久化素材和按任务/账号/执行次数区分的截图、HTML 现场。
- Web 的未提交草稿仍保存在浏览器中；CLI 用 JSON 任务文件管理输入。

使用 `--data-dir /absolute/path` 或环境变量 `PUBLISHER_DATA_ROOT` 切换整套账号/任务数据。已有旧版任务素材会保留，但旧版仅存在内存的任务记录无法恢复。升级前请先完成旧服务中的任务并停止旧服务。

启动服务时可设置 `PORT`、`FABU_CONCURRENCY`、`FABU_MAX_WINDOWS`、`FFPROBE_PATH`。设置后需要重启对应服务；窗口上限必须不小于并发数。

服务仅绑定本机回环地址，Agent API 使用本地凭据。此版本面向同机 Agent，未实现远程机器访问。不要复制 `account_data`、`.fabu/instance.json` 或包含账号信息的现场文件给无关调用方。

## 检查与实现入口

```sh
npm run check
npm test
```

`npm test` 自动使用独立的临时数据目录，不读取或修改真实账号与任务数据库。测试覆盖 Web 兼容、平台页面 fixture、共享校验、真实 CLI/HTTP 调用、媒体探测、任务持久化、幂等、互斥、取消、重试以及提交回执检测。平台 fixture 测试不等于真实账号发布验收。

实现入口：`src/http-app.js`（Web/Agent API）、`src/task-service.js`（共享调度）、`src/task-store.js`（SQLite）、`src/task-schema.js`（规范/能力/校验）、`src/cli.js`（命令）、`src/service-runtime.js`（服务生命周期）、`src/submission.js`（提交回执）。平台自动化沿用 `src/runner.js`、`src/image-text-runner.js` 及相关模块。

## 项目结构

```text
bin/          fabu 命令行入口
src/          HTTP API、账号管理、任务调度与平台自动化
scripts/      启动、语法检查与隔离测试脚本
web_pages/    Web 工作台页面
web_static/   前端脚本、样式与静态资源
examples/     视频与图文任务 JSON 示例
test/         自动化测试与平台页面 fixture
```

账号登录态、任务素材、本地服务凭据和运行日志属于本机数据，已通过 `.gitignore` 排除。提交问题时请先移除日志、截图和 HTML 中的账号信息。
