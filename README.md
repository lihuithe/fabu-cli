# fabu-cli · 发布 Ready

本地多平台视频与图文发布工具。Web 工作台与 `fabu` CLI 共用账号、SQLite 任务数据库和执行队列。五个平台通过 Chrome 填表，小红书由内置发布器调用平台接口。

支持通过 Web 界面操作，也可以由 AI Agent 使用 JSON 任务文件调用 CLI，完成素材校验、多账号任务创建、进度查询和提交结果核实。平台账号仍需由用户登录。

- **多平台**：抖音、快手、视频号、B站、搜狐视频和小红书，具体动作支持范围见下方能力表。
- **共享工作流**：Web 与 CLI 共用账号、任务队列和执行结果。
- **可恢复任务**：SQLite 持久化、幂等创建、账号互斥、取消与失败重试。
- **结构化输出**：JSON 结果、JSONL 事件日志和平台回执。网页执行器还会尝试保存诊断文件。

## 获取项目

```sh
git clone https://github.com/lihuithe/fabu-cli.git
cd fabu-cli
```

安装下方环境和依赖后，执行 `npm start` 打开工作台，或使用 CLI 标准流程。

给 Codex、Cursor 等 Agent 用的安装与话术模板见 [docs/agent-tutorial.md](docs/agent-tutorial.md)；Skill 模板在 [skills/fabu-cli/](skills/fabu-cli/)。

## 环境与安装

- Node.js **22.12 或更高版本**。
- Google Chrome，以及有桌面会话的本机环境。首次绑定、验证码或登录失效需要人在 Chrome 中完成平台登录。
- FFmpeg 中的 **ffprobe**，用于真实读取视频方向、时长、图片尺寸和封面比例。macOS 可安装 FFmpeg，Windows 将 FFmpeg 的 `bin` 目录加入 PATH；也可以设置 `FFPROBE_PATH` 为可执行文件绝对路径。

在项目根目录按仓库锁文件安装依赖。小红书发布器的运行依赖随根项目安装。

```sh
npm ci
```

直接从项目运行 CLI，无需全局安装：

```sh
node bin/fabu.js --help
node bin/fabu.js doctor --json
```

需要在其他目录直接使用 `fabu` 时，在项目目录执行 `npm link`。下文的 `fabu` 均可替换为 `node /项目绝对路径/bin/fabu.js`。

## 启动 Web 或后台服务

macOS 可双击 `启动Node工作台.command`，Windows 可双击 `启动Node工作台.bat`。在终端选择一个启动方式即可。

```sh
npm start          # 启动工作台并打开账号页
# npm run serve    # 只运行前台服务
```

默认监听 `127.0.0.1:8000`，占用时自动尝试后续端口。已通过 CLI 启动后台服务时，`npm start` 会打开已有服务的网页。

Agent 推荐使用常驻后台服务：

```sh
fabu service start --json
fabu service status --json
# 使用完毕后停止：fabu service stop --json
```

后台服务独立于 CLI 进程。关闭 Web 标签页、CLI 查询结束或等待超时均不取消发布任务。停止服务会关闭它持有的 Chrome 窗口，把未完成的执行标记为中断，不会在下次启动时自动重放。

同一个数据目录只允许一个服务实例。端口、实例 ID、访问凭据和进程 ID 记录在 `.fabu/instance.json` 中，CLI 自动发现并校验，不依赖固定端口。

## 平台能力

下表列出 CLI 和任务 API 接受的动作。预约列是每个目标单独设置 `scheduled_at` 时的范围。

| 平台 | 视频直接发布 | 图文直接发布 | 浏览器准备后手动发布 | 定时发布可提前 |
|---|---|---|---|---|
| 小红书 | 支持 | 支持 | 已下线 | 1 小时至 15 天 |
| 抖音 | 支持 | 支持 | 视频、图文 | 2 小时至 14 天 |
| 快手 | 支持 | 暂不支持 | 视频、图文 | 5 分钟至 14 天 |
| 视频号 | 支持 | 暂不支持 | 视频、图文 | 5 分钟至 15 天 |
| B站 | 支持 | 不支持 | 视频 | 5 分钟至 15 天 |
| 搜狐视频 | 支持 | 不支持 | 视频 | 1 小时至 7 天 |

`prepare` 会上传素材、填写资料并保留 Chrome 窗口，供人检查后发布。`submit` 会直接向平台提交作品，收到明确回执后返回 `submitted`。回执表示平台已接受提交，审核和公开状态以平台为准。

**工作台入口。** 视频页支持六个平台，按平台勾选直接发布。图文页支持抖音、快手、视频号和小红书。其中小红书须勾选「小红书直接发布」，另外三个平台会保留填写好的页面。抖音图文需要直接提交时，用 CLI 或任务 API 创建 `action: "submit"` 的任务。

预约时间交给平台执行。`submit` 会在任务运行时提交预约，`prepare` 会填好预约时间，等待人在平台页面确认发布。

### 各平台怎样使用任务字段

下表是程序校验的标题长度上限和自定义视频封面组合。通用标题 `content.title` 最多 100 字，各平台可用 `targets[].title` 单独覆盖。横屏指按旋转信息校正后宽大于高，方形视频采用竖屏规则。

| 平台键 | 目标标题上限 | 竖屏封面 | 横屏封面 |
|---|---|---|---|
| `xiaohongshu` | 20 | 3:4 | 4:3 |
| `douyin` | 30 | 3:4 + 4:3 | 3:4 + 4:3 |
| `kuaishou` | 30（CLI 可留空） | 3:4 | 3:4 |
| `channels` | 100 | 3:4 | 3:4 + 4:3 |
| `bilibili` | 80 | 4:3 + 16:9 | 4:3 + 16:9 |
| `sohu` | 500 | 16:9 | 16:9 |

- **小红书**用 `fabu accounts login --platform xiaohongshu --wait` 绑定账号。视频和图文都支持立即或定时发布，在任务或目标中显式设置 `action: "submit"`。话题写在 `content.topics`，目标可设 `visibility`（`public` 或 `private`），`declaration` 留空。网页准备和自动填表已下线，接口失败也不会回退到网页。只想检查素材和预约时，用同一份 `submit` 清单运行 `fabu tasks validate --file job.json`。绑定账号时仍会打开登录页，发布器使用本地无头 Chrome 处理接口签名。
- **抖音**会在正文中添加合并后的前 5 个话题。图文支持 `bgm: "random"`（默认，从推荐列表前 10 首中随机选择）或 `"none"`。准备和提交两种模式都会应用该设置，选曲失败会记录警告并继续执行。
- **快手**的视频和图文都把 `description` 写入作品描述，最多添加前 4 个话题。CLI 可省略标题，Web 视频和图文表单都要求填写通用或平台标题。可选作者声明有「内容为AI生成」「演绎情节，仅供娱乐」「个人观点，仅供参考」，省略时跳过。
- **视频号**的视频描述区填写标题和话题。图文分别填写标题和「正文 + 话题」，正文取自 `description`。两类任务都可设置 `short_title`（最多 16 字）、`original` 和 `hide_location`。账号页面提供原创控件时会尝试勾选并确认协议。视频同时设置位置和隐藏位置时，隐藏优先。
- **B站**接收视频投稿，最多处理前 10 个去重标签，平台拒绝的标签会记录并跳过。预约时间的分钟数须为 5 的倍数。
- **搜狐视频**仅接收视频，文件须小于 4 GiB。简介最多 300 字，固定话题与普通话题合并后最多 5 个、合计最多 100 字。16:9 自定义封面须为 JPG 或 PNG，宽至少 640、高至少 480 像素，且不超过 5 MiB。目标支持 `declaration`、`visibility` 和 `allow_download`。

抖音、快手和视频号的视频支持用 `location` 搜索位置。各平台可用的声明值可通过 `fabu capabilities --json` 查询。若需要根据同名 SRT 生成文案，由操作者或 Agent 读取字幕，将文案和封面路径写入任务清单。

## Agent 的标准流程

```sh
fabu doctor --json
fabu service start --json
fabu capabilities --json
fabu schema task --json
fabu accounts list --json
```

账号 ID 取自账号列表。`bound` 表示本地登录态文件存在且未被标记失效。执行时仍可能收到平台的登录过期提示。

需要登录时：

```sh
fabu accounts login --platform douyin --remark 主账号 --json
fabu accounts login-status BINDING_ID --json
# 或等待人在窗口内完成登录
fabu accounts login --platform douyin --wait --timeout 300 --json
# 重新登录已有账号，保留原账号 ID
fabu accounts login --platform douyin --account-id ACCOUNT_ID --json
```

登录和验证码由人在 Chrome 中完成。登录状态查询在本次服务中有效。服务重启后用 `accounts list` 确认结果。`accounts refresh` 和 `accounts remove` 都需要 `--platform` 与 `--account-id`，分别用于刷新资料和移除本地绑定。

复制并填写 [视频示例](examples/video-job.json) 或 [图文示例](examples/image-text-job.json)，替换素材路径、账号 ID、内容声明和幂等键：

```sh
fabu tasks validate --file /path/to/job.json --json
fabu tasks create --file /path/to/job.json --json
fabu tasks wait TASK_ID --timeout 600 --json
```

预检查会把素材流式传给**本地服务**进行媒体读取和校验，结束后删除临时上传；不会访问发布平台、打开发布窗口或创建持久化任务。实际执行时会再次检查账号和预约时间。

创建任务返回 `data.task.id`。`tasks wait` 等到各目标执行结束。`prepare` 完成后即可检查保留的页面。`accounts login --wait` 默认等 300 秒，`tasks wait` 默认等 600 秒。检测到需要人工验证时，默认等待时间会顺延。显式指定的 `--timeout` 是固定期限。

### 输入约定

- `--file` 接受 JSON 路径或 `-`（stdin），清单最多 1 MiB。相对素材路径以清单目录为基准，stdin 以当前目录为基准。`--base-dir` 可覆盖基准目录。
- 每个任务可有 1 至 100 个目标，同一平台的同一账号只能出现一次。`action` 默认 `prepare`，目标的 `action` 优先。任何一个目标不支持所选动作，整份清单都会被拒绝。
- 视频支持 MP4、MOV、AVI、MKV、WebM，单文件最大 20 GiB，搜狐须小于 4 GiB。ffprobe 读取素材的实际尺寸和旋转信息。
- 自定义视频封面放在 `media.covers` 中，以 `3:4`、`4:3`、`16:9` 为键。每个目标按上表选用对应比例，上传其中一部分会报错。省略该平台需要的全部比例时使用默认封面。
- 图文用 `media.images` 按展示顺序提供 1 至 18 张图片，每张不超过 30 MiB，支持 JPG、JPEG、PNG、WebP。图文清单须省略视频和封面。
- 通用正文 `content.description` 最多 1000 字，搜狐最多 300 字。`fixed_topic` 排在 `topics` 前，两者合并去重后按平台规则处理。标题、声明、可见范围和其他平台专属选项见上表及其说明。
- CLI 清单的 `close_after_submit` 默认 `true`，Web 表单设为 `false`。对网页任务，该选项控制收到提交回执后是否关闭窗口。可用于人工检查或核验的窗口以 `window_available` 为准。小红书接口任务没有发布窗口。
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

任务结束后可以重试失败、中断、取消或已核实未提交的账号，成功账号不会重放。可用 `--platform` 和 `--account-id` 选择单个账号。已进入提交阶段但结果未知的账号必须先核实。预约已过期时，若仍需发布，只为已确认未提交且需要重发的目标设置新时间，再用新 key 建任务。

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

### 各平台怎样确认提交

| 平台 | 执行器接受的回执 |
|---|---|
| 小红书 | 内置发布器收到接口成功回执，写入 `evidence.verification = platform_api_receipt`。平台返回笔记 ID 时一并记录。 |
| 抖音 | 新出现的发布成功、提交审核或定时设置成功提示。立即发布的图文还可用作品管理中匹配标题或正文开头、且时间符合的记录核实。 |
| 快手 | 新出现的成功提示。立即发布的视频还可用简介开头匹配、发布时间符合的作品记录核实。 |
| 视频号 | 新出现的成功提示，或作品列表中的匹配记录。立即发表时核对作品总数、同标题数量的增量，以及同条记录的处理状态或发表时间。取不到提交前计数时，使用同标题的状态或时间并标记 `new_post_record_without_baseline`。定时记录须匹配标题和预约时间。 |
| B站 | 新出现的投稿成功、投递成功或已提交审核等明确提示。 |
| 搜狐视频 | 管理列表中的数字作品 ID、目标标题和平台状态。可识别新 ID，也可识别本次上传占位记录更新后的 ID。行内显示预约时间时须匹配，否则只接受列表首条符合条件的记录。 |

网页执行器会尝试保存 `submission_diagnostic_<平台>.json`，待核实时还会尝试保存截图和 HTML。用 `tasks artifacts` 查看实际文件。原窗口可用时，`tasks verify` 可以重新读取回执。小红书直接查看账号结果中的 `evidence`。小红书如返回 `submission_unknown`，请到创作者中心核对笔记和预约记录，再用 `tasks reconcile` 记录结果。

## 输出和退出码

`--json` 下 stdout 只有 JSON，日志/提示不混入 stdout；`tasks logs --jsonl` 每行输出一个事件，使用递增的 `seq` 和 `--after` 可以续读。

成功响应：`{"schema_version":1,"success":true,"data":...}`。

错误响应：`{"schema_version":1,"success":false,"error":{"code":"...","message":"...","retryable":false,"next_action":null}}`，附带兼容 Web 的 `detail`。

`success` 表示命令/查询成功；任务是否完成需读取任务字段：

- `status`：`queued`、`running`、`completed`、`cancelled`、`interrupted`。
- `execution_status`：执行期间为 queued/running，结束后为 `succeeded`、`partial_failed`、`failed`、`needs_attention`、`cancelled`。
- 每个账号的 `outcome`：`prepared`、`submitted`、`submission_unknown`、`failed`、`cancelled`、`interrupted`、`not_submitted`；整体可能为 `mixed`。
- `next_actions`：人工检查、登录、完成页面验证或核实提交结果的提示。
- `items` 包含所有目标的实时状态。`results` 汇总已结束目标的结果，含执行次数、`window_available`、错误码、回执和现场文件。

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

`tasks get/list` 查询成功返回 0。`tasks wait/verify` 根据任务结果设置退出码。有账号登录过期或提交结果未知时优先返回 5，其次才判断部分失败、取消或执行失败。`prepare` 请求准备完成时返回 0，人工发布不属于该动作的完成条件。

## 数据与配置

默认继续使用项目目录中的账号资料：

- `account_data/`：账号信息和平台登录态，Web 与 CLI 共用。
- `.fabu/tasks.sqlite`：任务、输入计划、执行结果、幂等索引和事件日志。
- `.fabu/instance.json`：本机服务凭据，使用仅当前用户可读写的文件权限。
- `.fabu/service.log`：后台服务日志。
- `task_files/managed/`：持久化素材和按任务/账号/执行次数区分的截图、HTML 现场。
- Web 表单草稿保存在浏览器会话中，浏览器支持时会把素材暂存在站点私有文件系统。CLI 用 JSON 任务文件管理输入。

使用 `--data-dir /absolute/path` 或环境变量 `PUBLISHER_DATA_ROOT` 切换整套账号/任务数据。已有旧版任务素材会保留，但旧版仅存在内存的任务记录无法恢复。升级前请先完成旧服务中的任务并停止旧服务。

设置 `OPEN_BROWSER=0` 可让 `npm start` 跳过自动打开账号页。启动服务时可设置 `PORT`、`FABU_CONCURRENCY`、`FABU_MAX_WINDOWS`、`FFPROBE_PATH`。设置后需要重启对应服务；窗口上限必须不小于并发数。

服务仅绑定本机回环地址，Agent API 使用本地凭据。此版本面向同机 Agent，未实现远程机器访问。不要复制 `account_data`、`.fabu/instance.json` 或包含账号信息的现场文件给无关调用方。

## 检查与实现入口

```sh
npm run check
npm test
```

`npm test` 自动使用独立的临时数据目录，不读取或修改真实账号与任务数据库。测试覆盖 Web 兼容、平台页面 fixture、共享校验、真实 CLI/HTTP 调用、媒体探测、任务持久化、幂等、互斥、取消、重试以及提交回执检测。平台 fixture 测试不等于真实账号发布验收。

命令入口在 `src/cli.js`，Web 和 Agent API 在 `src/http-app.js`。平台能力和清单校验见 `src/task-schema.js`，任务调度和 SQLite 存储见 `src/task-service.js`、`src/task-store.js`。网页执行器位于 `src/runner.js` 和 `src/image-text-runner.js`，网页回执见 `src/submission.js`。小红书任务通过 `src/xiaohongshu-runner.js` 调用随仓库集成的发布器。

## 项目结构

```text
bin/          fabu 命令行入口
src/          HTTP API、账号管理、任务调度与平台自动化
scripts/      启动、语法检查与隔离测试脚本
web_pages/    Web 工作台页面
web_static/   前端脚本、样式与静态资源
examples/     视频与图文任务 JSON 示例
vendor/       随项目集成的小红书接口发布器
test/         自动化测试与平台页面 fixture
```

账号登录态、任务素材、本地服务凭据和运行日志属于本机数据，已通过 `.gitignore` 排除。提交问题时请先移除日志、截图和 HTML 中的账号信息。
