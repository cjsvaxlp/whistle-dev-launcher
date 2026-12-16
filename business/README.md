# 业务接入配置

供维护者与 AI 将本工具接入其他前端项目时使用

业务配置和页面适配集中在仓库根目录 `business/`，工具界面、布局、Node 管理、服务生命周期和原生授权保留在原目录

## 文件职责

| 文件 | 用途 |
| --- | --- |
| `config.json` | 测试域名、平台入口、项目路由、登录后目标和提示文案 |
| `config.cjs` | 为服务端和注入页面提供同一份配置 |
| `entries.cjs` | 生成“打开项目页面”的地址，保留登录入口与目标页面的区别 |
| `rules.cjs` | 业务脚本注入和门户跳转 |
| `navigation/` | 当前云网吧业务的登录、门户、CMS 会话与页面适配 |

## JSON 字段

| 字段 | 含义 |
| --- | --- |
| `origin` | 测试环境源地址，包含协议和端口，不带路径或末尾斜杠 |
| `projectPrefix` | 项目目录和 URL 的前缀，当前为 `cybercafe-`；修改前需要完成下方的迁移检查 |
| `entryPath` | 平台入口，相对于 `origin`，可包含 hash 路由 |
| `projects` | 项目配置表，键不包含目录前缀，例如 `store` |
| `projects.<name>.route` | 打开项目时使用的 hash 路由，例如 `/merchant/store/list` |
| `projects.<name>.target` | 登录后的目标页面，使用同源路径，包含项目路径和所需 hash |
| `projects.<name>.entryNote` | 面板说明，可省略，提示结尾不加句号 |
| `projects.<name>.portal` | 是否先从共享平台入口进入，再返回该项目；默认 false |
| `projects.<name>.cms` | 是否按现有 CMS 入口策略打开；仅用于当前 CMS 业务，默认 false |

例如，在现有目录和路由约定下增加一个项目：

```json
"demo": {
  "route": "/dashboard",
  "target": "/cybercafe-demo/#/dashboard",
  "entryNote": "使用测试账号登录后进入工作台"
}
```

该片段放入 `projects` 对象，本地工作区应存在 `cybercafe-demo/package.json`

`projects` 配置访问入口，不负责创建、下载项目，也不是项目发现白名单；项目列表仍通过扫描用户选择的工作区生成

通过工具启动的 Vite 和 webpack 开发服务器会上报已生效的代理路径。Whistle 复用这些路径，目标地址、鉴权和路径改写由开发服务器处理。若多个运行中的项目上报同一路径，按请求的来源项目页面（`Referer`）区分。命中时可在 Network 查看 `x-cafe-api-proxy` 响应头。

外部启动且未上报的实例，以及使用函数匹配、`bypass` 或 webpack 通配路径的代理，需要直接通过原开发服务器访问。

## 接入其他业务时的顺序

1. 确认新项目的测试域名、项目目录命名、访问路径、hash/history 路由，以及登录和权限流程
2. 修改 `config.json` 的域名、入口与项目表，删除不再适用的项目说明和入口标记
3. 检查 `entries.cjs`，让入口生成符合新业务的路由与登录方式
4. 检查 `rules.cjs` 与 `navigation/`，移除或替换云网吧专属的门户、CMS 会话及资源替换规则
5. 检查工具侧剩余的项目命名、启动命令与代理帮助说明，同步修改必要的业务约定
6. 验证源码运行和打包资源，再重新构建桌面应用

当前适配包含云网吧专属逻辑，**换业务不能保证只改 JSON 即可完成**

需要特别检查：

- `navigation/` 中的域名、业务项目名、登录 API、Cookie、Storage 键和权限菜单结构
- `rules.cjs` 中的 `power`、`cms`、`newcms`及注入条件；`portal`、`cms` 字段不是所有适配逻辑的全局开关
- `whistle.cafe-projects/features/projects/store.cjs`、`features/proxy/sync.mjs` 与相关运行模块中的项目命名和路径约定
- `whistle.cafe-projects/features/badge/badge.js` 对项目路径的识别
- `scripts/commands/` 中的目录扫描、测试入口、Vite allowed hosts 和 WebSocket 地址
- `whistle.cafe-projects/features/doctor/dialog.html` 中的代理扩展分流示例
- `scripts/preview-panel.cjs` 的演示项目与模拟地址；预览只使用假数据，不代表真实业务已接通

固定配置放 JSON，条件判断和页面适配保留 JS；不要把脚本、账号、密码或 Token 塞进 JSON

## 给 AI 的边界与交付要求

- 先读本文件与根目录 `AGENTS.md`，只修改本工具仓库
- 接入新业务时保留现有布局与通用能力，业务差异优先收敛到 `business/`
- 保留业务原有登录、会话交换和权限校验；适配不能伪造登录、合成权限或修改业务仓库
- 没有确认新业务的认证协议前，不复用云网吧的 CMS 凭证共享逻辑
- 修改路径后同步更新引用、静态资源、注入路由、预览和 `desktop/packaging/resources.py`
- `business/` 与 `whistle.cafe-projects/` 在源码和安装包内都是同级目录，不能只复制插件目录
- Node 端配置通过 `require()` 加载，修改后需要重启工具加载；源码变化不会自动更新已安装应用
- 配置前先检查工作区已有的未提交内容，保留无关改动

可直接给 AI 的任务描述：

> 阅读 `AGENTS.md` 和 `business/README.md`，将本工具接入新的业务项目。测试源地址为【地址】，项目目录前缀为【前缀】，项目入口和登录后目标为【列表】，登录与权限流程为【说明】。保留现有界面布局、Node 管理和进程清理能力，业务差异放在 `business/`。检查仍然写死的旧业务约定，更新引用、打包与演示数据，完成相关测试，并说明未完成的实机验证。

## 验证

```sh
npm --prefix whistle.cafe-projects test
node scripts/preview-panel.cjs
```

预览用于检查界面和配置是否正常加载，真实联调还需验证：项目启动与实际端口、规则同步、浏览器本地资源确认、登录回跳、权限拒绝、停止和退出清理

测试中的资源收集用例会检查 `business/config.json` 和适配脚本是否进入安装包；配置指南本身不打入运行资源
