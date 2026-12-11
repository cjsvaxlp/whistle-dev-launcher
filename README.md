# whistle-dev-launcher

[下载安装包](https://github.com/cjsvaxlp/whistle-dev-launcher/releases) · [使用说明](使用说明.md) · [团队分享](docs/Cybercafe开发助手分享.md)

Cybercafe 本地调试工具通过 Whistle 将测试环境的 `cybercafe-*` 子应用接到本机开发服务，保留原有入口、路径和登录流程。

![Cybercafe 开发助手主面板](docs/images/main-panel.png)

<details>
<summary>查看 Node 环境、体检与浏览器代理配置</summary>

![Node 环境管理](docs/images/node-environment.png)

![环境体检与 Advanced 浏览器代理配置说明](docs/images/environment-check.png)

</details>

## 安装方式

安装前先准备 Node.js 20+（含 npm）。

### 桌面安装包

从 [GitHub Releases](https://github.com/cjsvaxlp/whistle-dev-launcher/releases) 下载对应平台的安装包。macOS（Apple Silicon）打开 DMG 后将应用拖入「应用程序」，Windows（x64）运行 EXE 安装程序。

### Homebrew（Apple Silicon）

从同一 Release 下载 `cybercafe.rb`，进入文件所在目录运行对应命令。升级前下载新版的 `cybercafe.rb`。

| 操作 | 命令 |
| --- | --- |
| 首次安装 | `brew install --cask ./cybercafe.rb` |
| 覆盖手动安装 | `brew install --cask --force ./cybercafe.rb` |
| 接管完全相同的手动安装 | `brew install --cask --adopt ./cybercafe.rb` |
| 升级 | `brew upgrade --cask ./cybercafe.rb` |
| 卸载 | `brew uninstall --cask cybercafe` |

### Web 端

下载并解压仓库源码，在仓库根目录执行以下命令：

```sh
npm install -g whistle
cd whistle.cafe-projects
npm link
w2 start -H 127.0.0.1 -p 8899
```

如果 Whistle 已在运行，链接插件后执行 `w2 restart`。然后打开[本地项目面板](http://127.0.0.1:8899/plugin.cafe-projects/)。

## 快速开始

点击「选择项目目录」，选择直接包含 `cybercafe-hub` 等子项目的工作区。按「体检」提示配置证书与代理，启动服务后点击「打开项目页面」。

## 文档

- [使用说明](使用说明.md)涵盖安装、项目操作、代理模式、[环境徽标](使用说明.md#徽标)与故障排查。
- [开发与发布](docs/开发与发布.md)涵盖本机开发、测试、版本钩子、桌面打包及[官网部署](docs/开发与发布.md#项目官网)。
- [代码结构](docs/代码结构.md)说明各模块职责。接入其他项目请参考[业务接入配置](business/README.md)。
