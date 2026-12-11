# whistle-dev-launcher

[官网部署说明](#项目官网) · [下载安装包](https://github.com/cjsvaxlp/whistle-dev-launcher/releases) · [使用说明](使用说明.md) · [团队分享](docs/Cybercafe开发助手分享.md)

Cybercafe 本地调试工具：通过 Whistle 将测试环境的 `cybercafe-*` 子应用接到本机服务，保留入口、路径和登录流程，不修改业务仓库。

- 面板：<http://127.0.0.1:8899/plugin.cafe-projects/>
- 托管规则：`Cafe 自动代理`
- 页面徽标：`本地接管 / 测试部署`
- 安装、证书、代理和故障处理见 [使用说明](使用说明.md)。

![Cybercafe 开发助手主面板](docs/images/main-panel.png)

<details>
<summary>查看 Node 环境、体检与浏览器代理配置</summary>

![Node 环境管理](docs/images/node-environment.png)

![环境体检与 Advanced 浏览器代理配置说明](docs/images/environment-check.png)

</details>

## 选择使用方式

| 方式 | 入口与用途 |
| --- | --- |
| 桌面端 | 下载 macOS / Windows 安装包，应用管理 Whistle、窗口和退出清理。 |
| Web 端 | 使用当前仓库的 [插件源码](whistle.cafe-projects/)，在本机启动 Whistle，通过浏览器使用项目面板，无需安装桌面应用。 |

### Web 端启动

安装 Node.js 20+（含 npm），从仓库 Code → Download ZIP 获取源码并解压，在工具目录执行：

```sh
npm install -g whistle
cd whistle.cafe-projects
npm link
w2 start -H 127.0.0.1 -p 8899
```

打开 <http://127.0.0.1:8899/plugin.cafe-projects/>，在体检中选择工作区，配置浏览器代理与证书后启动项目。Whistle 已运行时执行 `w2 restart` 加载插件。

官网优先提供当前仓库的 `myler` 分支，不存在时使用默认分支，功能以所选源码为准。关闭浏览器标签页不会停止服务；结束时先在面板停止项目，再执行 `w2 stop`。

## 桌面端快速开始

1. 安装 Node.js 20+（含 npm），下载对应平台的安装包。
2. 打开应用：自动启动或复用 Whistle；缺少时后台执行 `npm install -g whistle`，已有版本不自动升级。

   macOS 若提示 Whistle 未加载工具插件，点击连接窗口中的「重新加载工具插件」，确认后重启 Whistle。期间代理会暂时中断；已有规则保留，外部启动的实例不会未经确认自动停止。
3. 点击「选择项目目录」，选择直接包含 `cybercafe-hub` 等子项目的工作区。目录通过系统选择器或最近记录选择，并自动保存。
4. 启动项目，按体检提示处理依赖、证书和代理，再打开项目页面。

项目输出显示在主面板下方，不弹外部终端。切换工作区会先确认并停止原目录的托管服务；外部服务不停止，日志保留。关闭主窗口会停止本工具在各工作区启动的项目服务、终端和安装任务，恢复本工具修改的代理，停止本工具启动且仍由其管理的 Whistle，再清理工具生成的日志、运行缓存和临时文件。保留工作目录、最近记录、收藏、代理偏好和证书；退出期间禁止启动新任务，失败时保留窗口并恢复操作供重试。插件意外断连时，日志进程会停止它管理的项目服务。

安装包不内置 Node/npm/Whistle；使用安装包不需要 Rust 或 Xcode。macOS 使用 ad-hoc 签名，首次打开遇到系统拦截时按使用说明处理。

## 代理模式

桌面端默认隐藏模式切换。在「体检 → Advanced」勾选「启用浏览器代理模式」后显示，勾选状态和代理模式分别保存，重启后保留。旁边的 ⓘ 提供 ZeroOmega 安装和分流说明。

| 模式 | 行为 |
| --- | --- |
| Whistle 代理 | 自动配置测试域名 PAC，退出时恢复原设置，不覆盖用户后来选择的其他 PAC。 |
| 浏览器代理 | 浏览器扩展将测试域名 `18443` 端口转到 `127.0.0.1:8899`，需手动配置并启用扩展；退出应用后切回系统代理。 |

项目页面统一使用默认浏览器，代理检查、模式选择和访问确认均由主面板与体检提供。

## 页面环境徽标

页面经过 Whistle 且徽标脚本未被浏览器策略拦截时，右下角会显示以下状态，点击可展开项目、端口、接管时间与最近同步详情

| 徽标显示 | 展开后的状态 | 含义与处理 |
| --- | --- | --- |
| `测试部署` | 测试部署 | 页面标记为测试部署，或本地代理总开关已关闭 |
| `本地 · store · :15173` | 本地接管 | 当前页面的响应标记与正在运行的本地实例一致，并已回报确认 |
| `规则就绪 · 页面待确认` | 本地页面待确认 | 已发现本地服务，但当前页面尚未确认来自该实例；检查代理与同步状态后刷新页面 |
| `状态过期 · :15173` | 接管状态已过期 | 本地实例的同步状态超过 30 秒未更新或时间无效；在体检中检查同步与 Whistle 状态 |
| `同步未运行` | 同步未运行 | 没有可用的同步状态，或同步状态过期且没有对应本地实例；检查 Whistle 与插件是否正常运行 |

项目名和端口随实际实例变化，颜色分别为测试部署灰色、本地接管蓝色，其余待确认或异常状态橙色

徽标只说明当前页面，不代表其他标签页；已打开的测试页面不会仅因后续探测请求走本地而被误标为本地。刷新、打开链接、加载后续资源时仍会重新匹配代理规则，不能把“测试部署”理解为整个标签页已永久隔离本地代理

当前“打开测试入口”和徽标中的“测试入口”仍使用相同测试域名，没有独立远端模式。需要确认查看测试部署时，可先关闭代理总开关再刷新页面；这会影响其他经过本工具代理的标签页，重新启用后也需刷新页面

详见[使用说明中的徽标说明](使用说明.md#徽标)

## 开发与打包

### 平台构建与系统能力

- macOS：DMG、ad-hoc 签名；修改系统 PAC 需系统授权，浏览器标签页复用需自动化权限。
- Windows：NSIS EXE、当前用户安装；支持系统 PAC 与浏览器代理，精确标签页复用尚未实现。

### 本机开发

macOS 首次构建需要 Rust、Xcode 命令行工具、Node.js 和 Python 3：

```sh
./scripts/commands/启动桌面端.command
./scripts/commands/启动桌面端.command --rebuild
```

开发应用位于 `.cafe-tools/Cybercafe.app`，依赖当前仓库资源，不单独分发。修改 Rust、图标或原生配置后需重新构建；源码修改不会自动更新已安装应用。

```sh
npm --prefix whistle.cafe-projects test
cargo fmt --manifest-path desktop/Cargo.toml --check
cargo test --locked --manifest-path desktop/Cargo.toml
```

分享文档位于 `docs/Cybercafe开发助手分享.md`，配图集中在 `docs/images/`；原理流程图统一使用 Mermaid。

业务域名、项目入口、登录后落地页和面板说明集中在 `business/config.json`，接入其他项目请先阅读 [业务接入配置](business/README.md)，其中包含字段说明、迁移检查和给 AI 的任务示例。例如修改 `projects.store`：

```json
"store": {
  "route": "/merchant/store/list",
  "target": "/cybercafe-store/#/merchant/store/list"
}
```

登录回跳适配只在工具侧注入，保留业务校验与权限流程。每次工具入口只自动返回最终业务目标一次，目标被拒绝后不反复拉回；登录和初始化跳转累计最多 6 次，计数跨页面刷新保留，达到上限后停止工具回跳，不清理业务登录数据。重新点击“打开项目页面”会创建新的回跳任务；原生登录接口确认重新登录成功后，也可继续原目标，累计次数上限不重置。CMS 和 NewCMS 的工具入口可复用同一测试域名下的登录：一端登录后，新打开或刷新的另一端页面在业务脚本启动前读取完整 CMS 凭证；已停留在工具登录页的标签页切回前台时，可通过原目标地址重新载入并复用登录，正在使用的业务页面和原生 Ticket 交换页不主动跳转；NewCMS 仍经过原有 `/noPower` 初始化与权限路由。`business/navigation/cms-session.js` 只处理这两个项目，以独立 localStorage 键短暂共享 token 和原始用户权限资料（15 分钟，不因读取续期），保留 CMS 原生 MenuList；缺少菜单时，仅由 CMS 原权限过滤函数按原始 oldRouteIds 生成，不复制 NewCMS 菜单、不合成权限、不修改接口结果、不操作已运行的 Vuex/Pinia；退出或业务清理登录态时撤销共享，防止旧标签页回写旧 token。普通业务标签页、其他域名与项目不启用这项适配。

### 安装包

带 macOS 安装包的版本发布会同时生成 Homebrew Cask（`cybercafe.rb`）。在 GitHub Releases 下载该文件后，进入下载目录运行：

```sh
brew install --cask ./cybercafe.rb
```

Cask 适用于 Apple Silicon，安装时会校验对应 Release 的 DMG。首次运行仍需准备 Node.js 20+（含 npm）。`scripts/build-cask.py` 根据发布 tag 和实际 DMG 生成安装描述。


推荐 GitHub Actions：选择 **Build desktop packages → Run workflow**，完成后从 Artifacts 下载 macOS Apple Silicon DMG 或 Windows x64 EXE，保留 14 天。本机无需 Rust。

桌面打包和官网部署均仅手动触发，推送 main、其他分支或 tag 都不会自动构建。发布版本时，先创建并推送 tag：

```sh
git tag v1.0.1
git push origin v1.0.1
```

在 Actions 中手动运行 **Build desktop packages → Run workflow**，默认只勾选 macOS（M 系列），可按需勾选 Windows（x64）；`build_branch` 默认 `dev`；`release_tag` 留空只构建所选分支并生成 Artifacts，填写已有 tag 则优先构建该 tag，并在所有勾选的平台均成功后上传对应安装包至 GitHub Release。先提交需要发布的修改，再打 tag；重新运行旧 tag 不会包含新代码。

正式构建共用 Rust 体积优化配置（大小优化、Thin LTO、移除符号）；两端在 Actions 中压缩脚本资源，macOS 授权助手使用 Swift 大小优化。macOS 主程序、Info.plist 和授权助手统一使用最低部署版本（默认 11.0，支持 M1 最初搭载的 macOS 11 及以上版本），不会随构建机系统版本自动提高；测试会检查实际授权助手二进制的最低版本及签名。实际安装包大小以构建结果为准。Rust 缓存按系统、架构、编译器、Cargo 配置和构建输入区分；源码变化时复用兼容的依赖缓存，成功后保存新的编译结果。首次构建或编译配置变更仍需重新编译。

本机仅构建 macOS DMG：

```sh
./scripts/commands/打包.command --mac-only
# 可选：--output-dir /tmp/cybercafe-dist
```

产物默认放在 `dist/`，文件名带香港时间的构建日期，同日同平台再次构建会覆盖。`CAFE_DIST_DIR` 可指定输出目录。版本以 `desktop/Cargo.toml` 为准，与 `tauri.conf.json` 校验一致后写入应用。

Windows 使用 NSIS 当前用户安装；两端共用应用名称 `Cybercafe 本地调试`。资源由 `desktop/packaging/resources.py` 统一收集，不包含测试、依赖目录和本机缓存。

## 项目官网

官网源码位于 `docs/site/`，使用 GitHub Pages 发布。首次在仓库 **Settings → Pages → Source** 选择 **GitHub Actions**，网站改动合入默认分支后，在 Actions 中手动运行 **Deploy website → Run workflow** 发布；代码推送和桌面打包均不触发官网部署。

官网地址以当前仓库 Settings → Pages 或部署任务输出为准，Fork 后自动跟随部署账号，不写死域名。官网根据当前仓库、默认分支及 Pages 地址生成链接；Web 源码优先使用当前仓库的 `myler`，不存在时使用默认分支。每次手动部署时读取最新 Release，更新安装包下载入口；私有仓库下载仍需 GitHub 访问权限。私有仓库启用 Pages 取决于组织套餐和设置，请勿为部署更改仓库可见性。

本地预览：`node scripts/build-site.mjs`，然后用静态 HTTP 服务打开 `.cafe-tools/site/`。网站不依赖前端框架，不影响桌面端打包。

## 代码目录与职责

工具功能放在 `whistle.cafe-projects/features/`，公共能力放在 `shared/`，业务配置与适配放在仓库根目录 `business/`。同一功能的 UI、服务端和资源集中维护，`client.mjs` 负责交互，`server.cjs` / `store.cjs` 负责本机操作与状态。

### 插件与界面

以下工具路径相对于 `whistle.cafe-projects/`，`business/` 及其子目录相对于仓库根目录。

| 目录 | 职责 |
| --- | --- |
| `features/holidays/` | 节日工具栏背景与装饰，月份配置集中在 `client.mjs`；春节 1–2 月、端午 6 月、中秋 9 月、万圣节 10 月、排灯节 11 月、圣诞节 12 月，其他月份不显示，不计算农历；预览可手动切换。每个节日使用 `assets/<节日 id>.png` 独立透明图片，新增节日更新配置、图片和静态资源映射即可。 |
| `panel/` | 主面板、全局布局、深浅主题和功能初始化。 |
| `features/projects/` | 项目列表、收藏、启停、状态和操作编排；日志不可读不阻断项目列表，列表失败保留具体原因；准备中每 3 秒刷新，空闲每 15 秒刷新，失败时逐步退避至 120 秒，恢复后重置，隐藏时暂停。 |
| `features/workspace/` | 目录选择、最近记录、分支、切换与持久化；macOS 和 Windows 均将已删除或移动的目录显示为失效状态，保留原路径并提供重新选择入口，持续失效不重复弹出错误；Windows 统一使用 PowerShell STA + Windows Forms 系统目录选择器，不依赖 WebView IPC；取消不保存。 |
| `features/terminal/` | 后台启动服务、内嵌终端和输出展示。 |
| `features/doctor/` | 环境、证书、代理检查与修复；`dialog.html` 和 `dialog.css` 为体检弹框及专属样式。 |
| `features/system-proxy/` | 代理模式、Advanced 选项和 PAC；系统代理失效时，在体检确认配置不匹配后提供「恢复 Whistle 代理」，顶部不常驻恢复按钮，不后台争抢设置。`readiness.cjs` 在恢复前同步并确认托管规则启用、Whistle 规则总开关开启，通过后才提交系统接管请求。规则同步异常单独提供重试同步。 |
| `features/rules/` | 规则预览、复制和内嵌编辑器；`dialog.html` 和 `dialog.css` 为规则弹框及专属样式。 |
| `features/whistle/` | Whistle 重启、规则查询与代理关闭清理；`compatibility.cjs` 启动时检查规则读取、运行状态与本工具插件，托管规则同步时验证写入及启用并读回确认，兼容分离的写入/启停接口。缺少能力时体检显示具体原因，不自动升级全局 Whistle，不覆盖用户规则；单选模式已有用户规则启用时暂停同步，提示用户自行开启规则多选。 |
| `features/window-controls/` | 桌面工具栏拖动和 Windows 窗口按钮。 |
| `features/badge/` | 测试页环境徽标；`timing.js` 统一刷新周期和确认有效期，页面隐藏时暂停轮询，从前进后退缓存恢复时重启。 |
| `features/proxy/` | 服务检测、规则同步和浏览器访问确认；`whistle-api.cjs` 统一兼容单条规则与规则列表读取接口，仅访问工具托管规则。 |
| `features/startup/` | 启动进度、失败原因和超时。 |
| `features/dependencies/` | 依赖安装、安装确认弹框 `dialog.html`、任务状态、安装后启动，以及 `remove.cjs` 中仅删除当前项目 node_modules 的能力。 |
| `features/node-versions/` | 项目 Node 版本菜单、安装弹窗 `dialog.html` 与专属样式 `dialog.css`、nvm 检测、用户确认后的安装与删除、版本枚举和按工作区/项目保存选择；仅影响后续安装与启动，不切换全局 Node 或 Whistle。 |
| `features/runtime/` | 按项目约束选择 Node 和包管理器。 |
| `features/logs/` | 日志采集、归档、诊断和按工作区隔离；`session.cjs` 为工具启动的项目共用一个日志进程，保留独立服务进程组和清空请求，全部停止时回收空闲日志会话，插件断连时停止托管服务；`run-log.cjs` 仅提供日志写入与大小限制。 |
| `features/cleanup/` | 手动清理生成文件、临时状态和日志；`generated.json` 是桌面退出与手动清理共用的白名单。 |
| `features/browser/` | 默认浏览器打开入口。 |
| `business/` | 云网吧业务适配边界：`config.json` 管理域名、入口、回跳目标和说明，`entries.cjs` 生成业务访问入口，`rules.cjs` 生成登录注入与 CMS 专属代理规则；配置由服务端和页面共用 |
| `business/navigation/` | 仅测试域名的工具入口加载登录脚本，保留同标签页回跳；`cms-session.js` 在业务脚本执行前复用 CMS / NewCMS 的完整原生凭证，支持工具入口跨标签页共享及撤销；CMS 未登录进入 `/testLogin`，New CMS 复用 CMS 登录后先经过自身 `/noPower` 初始化登录态与权限，再进入目标页面。`cms-login-replacements.json` 适配 CMS / New CMS JavaScript 内的默认登录地址，并为工具范围内的 CMS 原权限过滤函数注册缺失菜单的生成入口；工具标签页登录失效后仍执行业务退出清理，再进入 CMS 测试登录；CMS 仅在登录态已清理后适配 Ticket 分支，登录态仍有效时的权限跳转、普通标签页 SSO、其他项目和接口响应均不改变。门户监听收敛到门户节点，profile 补查仅在 power 登录入口执行，最多 40 次，成功、离开或页面关闭即停止。 |
| `shared/icons/` | 系统与公共图标，一图一 SVG；窗口状态切换引用对应素材，不在客户端拼写路径；功能专属素材放在对应功能的 `assets/`，Node 官方图标位于 `features/node-versions/assets/`。 |
| `shared/dialog/` | 公共弹框外观、标题栏、按钮区、遮罩、容器焦点与关闭按钮动画；功能专属样式留在各功能模块。 |
| `shared/theme/` | 主面板和终端共用的主题配置。工具栏图标在浅色、深色和跟随系统之间切换，选择保存在本地。 |
| `shared/toast/` | 公共胶囊提示，错误显示 2 秒，持续错误去重；点击文案复制，悬停或聚焦时暂停关闭。 |
| `shared/process/` | 托管 POSIX 进程组的信号与存活检查；识别 macOS 僵尸进程组的 EPERM，保留真实权限错误。 |
| `shared/http/` | 请求、令牌、本机鉴权和操作确认（`confirm.html` 为公共确认弹框）；`connection-state.mjs` 管理重启期间的有限断连窗口，供面板与同源终端共享，正常断连不误报，真正失败仍提示。 |
| `shared/config/` | 工具公共路径、Whistle 连接及运行配置；业务入口由 `business/` 提供。 |
| `server/` | 页面资源映射和 API 路由；`templates.cjs` 拼装主面板中的模块 HTML，正式服务与预览共用；插件入口为 `index.cjs`。 |
| `test/` | 按功能组织关键回归测试，避免为单个修复新增零散文件。 |

首次打开自动体检，无需先选择工作区或手动点击体检。Node 自动检测；桌面端发现 Whistle CA 未信任时直接请求系统授权，已信任则跳过。授权取消或失败保留原因和重试入口，不反复弹出。

### 桌面端与工具

以下路径相对于仓库根目录。

| 目录或文件 | 职责 |
| --- | --- |
| `desktop/src/main.rs` | 应用初始化与系统事件。 |
| `desktop/src/menu/` | 菜单、后台操作和状态反馈；macOS 菜单栏使用跟随系统颜色的单色模板图标，Windows 沿用应用图标。 |
| `desktop/src/window/` | 窗口、原生按钮、导航与下载范围。 |
| `desktop/src/lifecycle/` | 两端共用的串行退出流程；`generated.rs` 按白名单清理运行产物，保留用户配置；清理失败时保留应用重试。 |
| `desktop/src/services/` | 共用服务流程；仅环境查找和进程操作保留平台差异，嵌入脚本按需安装 Whistle。 |
| `desktop/src/system_proxy/` | macOS PAC 接管与恢复；`session.rs` 连接应用子进程，断连后重建会话并最多重试一次，处理 30 秒授权超时及原生重试弹框，`session.swift` 复用原生授权会话，保留其他代理设置，不安装特权服务。 |
| `desktop/capabilities/` | 仅向本机面板授予窗口操作、选择目录及安全退出权限。 |
| `desktop/ui/` | 连接异常页面；构建时将公共 Toast、主题及所需图标复制到忽略提交的 `shared/`，插件不可用时也可离线显示统一提示。 |
| `desktop/icons/` | 应用与 Dock 图标同步 PNG 和 ICNS；菜单栏使用独立的 `tray-template.svg` 源图与 `tray-template.png` 单色模板，修改时同步。 |
| `desktop/packaging/` | 共用资源收集、应用组装和签名；`build-proxy-session.sh` 按明确的 macOS 最低部署版本构建原生授权助手，`check-macos-target.py` 检查主程序和助手的实际 Mach-O 最低版本，超过声明版本立即阻止打包，避免旧系统上 dyld 启动崩溃。 |
| `desktop/package-macos.sh` | 生成 DMG。 |
| `desktop/windows/` | NSIS 安装钩子和旧版内置运行时清理。 |
| `docs/site/locales/` | 各语言独立文案与语言注册表；新增语言文件后在 `index.js` 注册，语言按钮按注册顺序切换，缺少的翻译回退中文。 |
| `docs/site/` | Apple 风格静态官网，包含截图、安装说明、多端下载入口与中英切换；`i18n.js` 使用稳定语义 key，首次访问跟随浏览器语言并保存手动选择。 |
| `scripts/build-site.mjs` | 收集官网资源并在 CI 读取最新 Release；输出 `.cafe-tools/site/`，不向浏览器暴露令牌。 |
| `docs/images/` | README 等文档使用的界面截图。 |
| `.github/workflows/` | 云端测试、打包和 Release 发布。 |
| `scripts/commands/` | 用户可执行的 `.command` 入口。 |
| `scripts/browser/` | macOS 默认浏览器标签页复用。 |
| `scripts/preview-panel.cjs` | 可交互面板预览，默认端口 `18997`；服务、代理和安装操作仅更新内存演示状态，不连接本机 Whistle。 |
| `.cafe-tools/`、`dist/` | 本机数据、构建缓存及分发产物，均由 Git 忽略。 |

移动模块时同步检查引用、静态资源映射和打包入口。其他协作约定见 [AGENTS.md](AGENTS.md)。

项目操作栏的 Node 按钮展开版本列表，当前选择以对勾标识，选择后自动保存并重新安装依赖；运行中会先确认停止。安装与管理使用弹窗，不再打开独立页面。`features/node-versions/` 集中管理版本选择、安装与运行环境检测。版本管理优先复用已安装 nvm 和本机兼容版本，不再强制安装 nvm。macOS 自动安装使用 nvm 官方安装程序（不写 shell profile）；Windows 使用 winget 安装与当前目录适配兼容的 nvm-windows 1.2.2 软件包，安装后需重新打开工具加载环境变量。缺少 winget 时请从 nvm-windows 官方仓库安装后重试。Windows 版本扫描读取 nvm `settings.txt` 中的实际 `root`（支持环境变量和相对目录），不要求版本与 nvm.exe 位于同一目录；缺少 node.exe 的版本显示为“安装不完整”并禁用。旧版 nvm-windows 安装后仅生成 `node64.exe` 时，先执行该文件核验版本，再以不覆盖的方式补齐同目录 `node.exe`；保留原文件，不执行 `nvm use`，不切换全局 Node。Node 菜单每次展开重新读取列表，安装完成后同步刷新项目选择与显示，不自动切换全局 Node。Windows 的 `features/node-versions/windows-install.cjs` 仅为当前安装生成临时 nvm 配置，将旧 `npm.taobao.org/mirrors/node` 和 `/mirrors/npm` 地址映射到 HTTPS npmmirror；不修改全局 settings.txt、其他镜像、代理和 Node 链接，完成后删除临时配置。安装失败时，弹窗保留可复制的命令、退出码和标准/错误输出，下载地址会隐去；Toast 仅作即时提示。版本管理操作只在点击时执行；不自动卸载 Node、修改业务仓库声明、删除依赖或重启项目。管理弹窗支持二次确认后删除 nvm 管理的已安装版本；`removal.cjs` 负责删除命令、并发锁与删除后检查。Whistle 使用中的版本会标注“Whistle 正在使用此版本，不能删除”，即使全局 Node 链接已切换仍受保护。项目运行时提示先停止项目；当前环境版本、项目已保存选择的版本及任务执行期间均禁止删除；Windows 后台执行不弹终端，删除成功后刷新列表，不删除项目源码或依赖。

安装方式参考：[nvm 官方安装说明](https://github.com/nvm-sh/nvm#installing-and-updating)、[nvm-windows 1.2.2 官方包清单](https://github.com/microsoft/winget-pkgs/blob/master/manifests/c/CoreyButler/NVMforWindows/1.2.2/CoreyButler.NVMforWindows.installer.yaml)。

Node 管理先识别已有用户/全局 nvm；无 nvm 时可直接使用本机兼容 Node。点击「匹配项目版本」先复用本机兼容版本，缺少时查询 Node 官方发布列表，按项目约束优先匹配 LTS 后下载；没有 nvm 且本机版本不兼容时提示处理，不自动安装管理器。手动输入前后端均校验格式、项目兼容性与官方发布版本。Windows 安装使用隐藏进程和 winget 静默参数，不启动 shell 终端。

Windows 系统代理通过 `desktop/src/system_proxy/windows.rs` 和 `windows.ps1` 管理当前用户的 WinINet PAC（仅测试域名进入 Whistle）。原始配置持久备份，退出/切换浏览器模式恢复；其他软件后续修改代理时停止自动覆盖，面板提供重新接管。手动安装或外部启动的 Whistle 继续复用，不因退出工具而自动终止。

不记录依赖安装时的 Node 版本，不依据历史安装记录拦截启动；缺少依赖时仍按原流程安装，安装失败不继续启动。“切换版本并重新安装依赖”会提交当前项目的依赖安装；项目运行中先二次确认停止终端和服务，取消不改变版本或服务，安装结束后由用户手动启动。不切换全局 Node 或 Whistle。

主面板“删除依赖”仅删除当前项目的 `node_modules`，保留源码及锁文件。操作前确认；项目运行时先停止其服务，停止失败不删除。安装、启动、退出或切换工作区期间禁止并发删除，删除后可通过安装依赖或启动入口重新安装。

项目面板展示“下次安装与启动使用”的实际 Node 版本，复用运行时选择规则；自动匹配也显示具体版本。从版本管理返回会重新读取当前配置。此信息不代表已有依赖的安装历史，也不改变运行中服务的版本。

当前项目正在安装依赖或启动时，Node 菜单和安装弹窗禁用版本切换及安装操作；关闭后重新打开也保持禁用，任务结束后自动恢复。服务端同样拒绝冲突请求，刷新和关闭仍可使用。

工作区被删除或移动后，体检继续检查工具环境，项目依赖标记为等待有效目录，不展示底层 ENOENT。清理生成文件仍检查托管服务、旧状态中的监听进程和安装任务；无运行任务时可清理工具数据，并保留工作区记录和用户设置。

## 提交时更新版本

`.githooks/` 存放仓库的 Git 钩子。克隆后在仓库根目录运行 `git config --local core.hooksPath .githooks` 启用，需安装 Python 3。普通提交会以桌面配置和本地发布 tag 中的最高版本为基准递增补丁号，同步 macOS、Windows 的桌面版本，并纳入同一次提交。
