export default {
  "meta": {
    "description": "Cybercafe 开发助手，在一个窗口启动本地服务、同步代理规则、查看终端，让测试环境接入本地代码。",
    "title": "Cybercafe 开发助手"
  },
  "nav": {
    "skip": "跳到主要内容",
    "label": "主导航",
    "guide": "使用说明",
    "download": "下载"
  },
  "hero": {
    "eyebrow": "CYBERCAFE 开发助手",
    "titleLead": "本地开发，",
    "titleEnd": "轻松接入测试环境。",
    "description": "启动服务、同步代理、查看终端。",
    "descriptionEnd": "桌面应用，或浏览器面板。按你的习惯来。",
    "choose": "选择使用方式",
    "guide": "了解如何使用",
    "platforms": "支持 macOS 与 Windows · 桌面端 / Web 端",
    "imageAlt": "Cybercafe 开发助手主面板，左侧是项目列表，右侧展示项目操作、代理状态和 Node 版本菜单",
    "imageCaption": "项目、代理与运行环境，清楚地放在一起。"
  },
  "features": {
    "label": "主要功能",
    "startTitle": "打开，就能开始。",
    "startBody": "桌面端自动启动或复用 Whistle，按需补装。选择工作区，即可启动项目。",
    "routingTitle": "熟悉的测试地址。",
    "routingBody": "用测试环境入口访问本地代码，通过页面徽标确认是否已接管。",
    "logsTitle": "终端，就在面板里。",
    "logsBody": "实时查看输出、停止与重启服务，保持桌面清爽。"
  },
  "download": {
    "eyebrow": "开始使用",
    "title": "选一种，开始开发。",
    "description": "下载最新发布的安装包。",
    "macos": "查看 macOS 安装包",
    "macosHint": "打开 DMG，拖入「应用程序」。",
    "windows": "查看 Windows 安装包",
    "windowsHint": "运行安装程序，按提示完成安装。",
    "nodePrefix": "请先安装",
    "nodeLink": "Node.js 20+（含 npm）",
    "nodeSuffix": "。桌面端自动补装缺少的 Whistle；Web 端按启动步骤安装。",
    "releases": "查看全部版本与更新记录",
    "install": "下载 {platform} 安装包 ↓",
    "assetLabel": "下载 {name}",
    "latest": "最新版本 {version} · 安装包来自 GitHub Releases"
  },
  "web": {
    "eyebrow": "也可以用浏览器",
    "title": "Web 端",
    "description": "在本机启动 Whistle，通过浏览器使用面板，无需安装桌面应用。",
    "source": "查看 Web 端源码",
    "steps": "启动步骤",
    "installNode": "安装 Node.js 20+（含 npm），",
    "downloadSource": "下载 Web 端源码",
    "extract": "并解压。",
    "command": "在工具目录打开终端，执行：",
    "open": "打开",
    "panel": "本地项目面板",
    "configure": "，在体检中选择工作区，配置浏览器代理与证书，再启动项目。Whistle 已运行时执行",
    "loadPlugin": "加载插件。",
    "shutdown": "关闭标签页后服务仍会运行。结束时先在面板停止项目，再执行",
    "branchPrefix": "。Web 端界面和功能以",
    "branchSuffix": "分支为准。"
  },
  "guide": {
    "eyebrow": "桌面端使用说明",
    "title": "三步，进入开发状态。",
    "full": "阅读完整说明",
    "installTitle": "安装并打开",
    "installBody": "安装 Node.js 和桌面端，应用会自动准备 Whistle，无需手动打开终端。",
    "workspaceTitle": "选择项目目录",
    "workspaceBody": "选择项目所在目录，工具会自动识别工作区、扫描子项目并生成列表。目录与最近记录会自动保存。",
    "startTitle": "启动，打开项目页面",
    "startBody": "在体检中完成依赖、证书和代理配置。启动项目后，打开测试页面检查「本地接管」徽标。"
  },
  "screenshots": {
    "title": "查看 Node 环境、体检与代理配置截图",
    "nodeAlt": "Node 版本管理弹窗，展示项目版本要求、已安装版本与删除入口",
    "nodeCaption": "Node 环境：查看项目版本要求，安装与管理本机版本。",
    "checkAlt": "环境体检弹窗及 Advanced 浏览器代理配置说明",
    "checkCaption": "环境体检与 Advanced：检查运行环境，查看浏览器代理及 VPN 分流说明。"
  },
  "faq": {
    "title": "你可能想知道",
    "badgeQuestion": "页面徽标有哪几种状态？",
    "proxyQuestion": "需要配置浏览器代理吗？",
    "proxyBody": "根据体检提示选择接入方式。浏览器代理设置位于「体检 → Advanced」，旁边的 ⓘ 提供 ZeroOmega 安装及分流说明。只将测试域名的 18443 端口指向 127.0.0.1:8899，其他流量沿用你的配置。退出应用后，将扩展切回系统代理。",
    "macosQuestion": "macOS 提示 Apple 无法验证应用，怎么办？",
    "macosBody": "当前安装包尚未经过 Apple 公证。确认来自本项目后，打开「系统设置 → 隐私与安全性」，在应用拦截提示旁选择「仍要打开」。请参阅",
    "appleLink": "Apple 官方说明",
    "quitQuestion": "关闭应用，服务会一起停止吗？",
    "quitBody": "桌面端会清理工具启动的项目服务与终端任务，恢复工具修改的代理，并停止工具启动且仍由它管理的 Whistle。Web 端关闭标签页后服务继续运行，需在面板停止项目，再执行 w2 stop。",
    "accessQuestion": "为什么安装包或完整说明需要登录？",
    "accessBody": "如果仓库设为私有，需要使用有权限的 GitHub 账号查看说明和下载 Release。官网公开展示不改变仓库与安装包的访问权限。"
  },
  "badge": {
    "staging": "测试部署",
    "stagingBody": "：页面标记为测试部署，或本地代理总开关已关闭",
    "local": "本地 · store · :15173",
    "localBody": "：当前页面响应与本地服务实例匹配，并已确认；展开后显示“本地接管”，项目名和端口随实际情况变化",
    "pending": "规则就绪 · 页面待确认",
    "pendingBody": "：本地服务已就绪，但尚未确认当前页面来自该实例，检查代理与同步状态后刷新页面",
    "expired": "状态过期 · :15173",
    "expiredBody": "：本地实例的同步状态超过 30 秒未更新或时间无效，在体检中检查同步与 Whistle 状态",
    "unavailable": "同步未运行",
    "unavailableBody": "：没有可用同步状态，或同步状态过期且没有对应本地实例，检查 Whistle 与插件",
    "scope": "徽标只说明当前页面，不代表所有标签页；没有经过 Whistle 或脚本被浏览器策略拦截时，不会显示徽标。当前测试入口没有独立远端模式，后续请求仍会匹配本地规则，需要对比测试部署时可关闭代理总开关再刷新，但会影响其他代理标签页。",
    "guide": "查看完整徽标说明"
  },
  "footer": {
    "tagline": "让调试回归简单。",
    "github": "在 GitHub 查看项目 ↗"
  },
  "language": {
    "label": "选择语言"
  }
};
