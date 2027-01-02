# equicord-plugins —— Equicord / Vencord 插件仓库

这里收集给 Equicord（以及 Vencord）用的自定义插件，一个插件一个文件夹，
放在仓库根目录。以后有新想法做成插件，也往这里加。

## 插件清单

| 插件 | 版本 | 文件夹 | 功能 |
| --- | --- | --- | --- |
| VencordZhCN | 1.0.20 | `vencordZhCN/` | 把 Equicord / Vencord 的设置界面翻译成简体中文：设置侧边栏、插件页、主题/更新/云端/备份等页面框架，以及全部内置插件的简介。不翻译聊天消息、用户名、服务器名、插件名。插件名保留英文方便搜索，搜简介里的中文关键词也能找插件。1.0.20 的实测覆盖与剩余项见 `tools/README.md` |
| GitHubPluginManager | 1.3.4 | `githubPluginManager/` | 在插件页顶部加一个卡片：粘贴 GitHub 仓库链接即可把外部插件下载到本地、自动重新构建，重启后出现在插件列表，默认不启用，带「GitHub · 外部来源」徽标。卡片里也能更新/卸载已装的外部插件 |
| TranslateDeepLX | 1.0.0 | `translateDeepLX/` | 翻译消息，支持 DeepLX（免费，填 connect.linux.do 的 Key 即可）、Google 翻译、DeepL、Kagi。基于官方 Translate 插件修改，和官方版不要同时开启 |
| TriviaAIPlus | 1.0.0 | `triviaAIPlus/` | 用 AI 回答问题：右键消息选「用 AI 回答」。基于内置 TriviaAI 修改，请求走主进程绕开 CORS，中转站（如 mengxiapi）也能用，界面全中文。和内置 TriviaAI 不要同时开启 |
| LocalDecor | 2.0.0 | `localDecor/` | 单板横幅（轻量版）：插件齿轮设置里上传一张横幅图，本地显示在自己资料卡横幅处，只自己可见。已去掉头像框/铭牌/资料边框/商店预设/弹窗按钮，性能优先 |
| PluginBackup | 1.0.0 | `pluginBackup/` | 插件备份快照：备份当前启用了哪些插件和每个插件的配置，创建快照，可恢复（重启生效）、删除、导出/导入 JSON。导出的文件含插件配置，可能有 API Key 等敏感信息，不要外发 |
| PartyAchievements | 1.0.3 | `partyAchievements/` | 一键解锁全部派对模式成就，启用后重启 Discord 查看 |

## 怎么装

### 方法一：用管理器粘贴本仓库链接（推荐，已装 GitHubPluginManager 时）

1. 打开 Discord「设置 → 插件」，在顶部「从 GitHub 获取插件」卡片里
   粘贴本仓库链接：`https://github.com/check134/equicord-plugins`
   （改名前的旧链接 `https://github.com/check134/vencord-zhcn` 会自动跳转，同样可用）
2. 点「获取插件」，仓库里有多个插件，会列出来让你点选要装的那个。
3. 构建成功后重启 Discord，在插件列表搜索插件名，手动打开开关（默认关闭）。

注意：管理器需要源码版 Equicord / Vencord（电脑上有源码目录）才能真装插件；
预构建包下只能看界面，点获取会报错。

### 方法二：手动放进源码

1. 克隆 Equicord（或 Vencord）源码，准备 Node.js（>= 22）和 pnpm。
2. 把要装的插件文件夹放进源码的 `src/userplugins/`，如
   `src/userplugins/vencordZhCN/index.ts`。
3. `pnpm install` → `pnpm build` → `pnpm inject`（先完全退出 Discord）。
4. 打开 Discord「设置 → 插件」，搜索插件名打开开关。

官网安装器装的是预编译版，不能加自定义插件，必须用源码构建。

## ⚠ 安全提醒

外部插件的代码会在你的 Discord 和电脑上运行，权限和你本人操作没有区别：
能读消息、以你的身份发消息、碰电脑上的文件。**只装信得过的仓库，自行鉴别安全。**
本仓库的插件同样如此，装之前可以先看源码。外部来源徽标只是提醒，不代表安全审查。
使用 Equicord / Vencord 本身违反 Discord 服务条款，账号风险请自行评估。

## 约定：新插件怎么加

- 仓库根目录一个插件一个文件夹，文件夹名即插件目录名（如 `vencordZhCN/`），
  里面放含 `definePlugin` 的 `index.ts` / `index.tsx`。
  这样 GitHubPluginManager 扫描根目录和一层子目录时能找到它。
- 每个插件带 `plugin.json`，写明 `name`、`version`（版本号）和 `needsRestart`；更新插件时同步升版本号并改上面清单表的版本列。
- 每个插件尽量带自己的 `README.md` 说明功能和局限。
- 在上面插件清单表里加一行。
- 工具类脚本放 `tools/`，不要和插件混放。

## 工具

`tools/audit-ui.mjs` 用 TypeScript AST 扫描 Equicord 源码，区分静态文案、模板字符串和 JSX 混排节点；`tools/verify-runtime.mjs` 在 Node 中用桩运行 `lookup()` 冒烟。旧的 `tools/export-dictionary.mjs` 是正则版初筛工具，会把类型注解误报成文案并跳过动态模板。详见 `tools/README.md`。

## 已知局限

- 汉化是界面文字替换式，不是官方语言包：上游更新后新增/改名的英文会暂时露英文，
  需要往 `vencordZhCN/translations.ts` 补对照条目（可用上面的词典导出工具找未译）。
- 1.0.20 大幅补全插件设置项、按钮、长说明和动态模板，但 JSX 混排句中插入 `<b>`、`<a>`、`<code>` 等标签的文案仍有剩余，详见 `tools/README.md` 的实测记录。未在真实 Discord 客户端逐页截图验收。
- 管理器只接受 `https://github.com/作者/仓库` 链接，不支持私有仓库和指定分支；
  只扫描仓库根目录和一层子目录。这不是插件市场，没有审核和搜索目录。
  更详细的说明见 `githubPluginManager/README.md`。
