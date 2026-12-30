# GitHubPluginManager —— 从 GitHub 获取 Vencord 外部插件

在 Vencord 设置的插件页顶部加一个卡片：粘贴 GitHub 仓库链接，点「获取插件」，
它会把仓库下载（缓存）到本地、找出里面的插件、复制进 `src/userplugins/` 并自动重新构建。
装好的插件带「GitHub · 外部来源」徽标，**默认不启用**，重启 Discord 后在插件列表
搜索插件名手动开启。卡片里也能对已装的外部插件做更新和卸载。

## ⚠ 安全警告（先读这个）

外部插件的代码会在你的 Discord 和电脑上运行，权限和你本人操作没有区别：
它能读你的消息、以你的身份发消息、碰你电脑上的文件。
**只装你信得过的仓库，自行鉴别安全。** 网上随便搜到的仓库不要乱装，
恶意插件偷账号是真发生过的事。徽标只是提醒来源，不代表安全审查。

## 安装（源码版；预构建 zip 版首次获取插件时自动补源码）

官网安装器装的是预编译版，不能加自定义插件，必须用源码构建：

1. 准备 Node.js（>= 22）、pnpm、git，并克隆 Vencord 仓库：
   ```
   git clone https://github.com/Vendicated/Vencord.git
   cd Vencord
   ```
2. 把 `githubPluginManager` 文件夹放进 `src/userplugins/`，
   即最终路径为 `src/userplugins/githubPluginManager/index.tsx`。
3. 安装依赖并构建：
   ```
   pnpm install
   pnpm build
   ```
4. 注入到 Discord（先完全退出 Discord）：
   ```
   pnpm inject
   ```
5. 打开 Discord，进入「设置 → 插件」，搜索 `GitHubPluginManager`，打开开关。
   插件页顶部会出现「从 GitHub 获取插件」卡片。

运行时还需要系统里有 `git` 和 `node` 命令（构建靠它们），
预构建 zip 版也能用：第一次粘贴链接获取插件时，管理器会自动从 check134/Equicord-Plus 的 custom 分支下载源码到 zip 包同级的 `Equicord-Plus-src` 目录，自动安装依赖（缺 pnpm 会用 npm 自动装；缺 Node.js/Git 会明确提示下载链接）、构建并注入，界面显示进度。之后就和源码版一样。

## 用法

1. 在卡片输入框粘贴仓库链接，如 `https://github.com/作者/仓库`，点「获取插件」。
2. 安装前会弹确认框，写明仓库地址，确认后开始下载和构建（可能一两分钟）。
3. 仓库里只有一个插件就直接装；有多个会列出来让你点选装哪个；
   一个都没有会报错（插件需要在仓库根目录或一层子目录里，
   有含 `definePlugin` 的 `index.ts` / `index.tsx`）。
4. 构建成功后重启 Discord，在插件列表搜索新插件名，手动打开开关。
   新插件默认关闭，不会自动启用。
5. 更新/卸载：在卡片的「已安装的外部插件」列表里点对应按钮，
   同样会自动重新构建，重启后生效。

本地文件（都在 Vencord 源码根目录）：

- `.github-plugin-cache/`：下载的仓库缓存，更新时在这里 `git pull`，可手动删除。
- `.github-plugins.json`：已安装外部插件的注册表（名称、目录、来源仓库、安装时间）。
- 插件本体复制到 `src/userplugins/<目录名>`。如果同名目录已存在且不是本管理器装的，
  会报错停止，不会覆盖你的文件；构建失败会自动回滚刚复制的文件。

设置里有一个开关：是否显示外部来源徽标（默认开）。

## 局限

- 只接受 `https://github.com/作者/仓库` 形式的链接，不支持其他 Git 托管、
  私有仓库（需要凭据的 clone 会失败）、指定分支/tag（用默认分支最新代码）。
- 只扫描仓库根目录和一层子目录找插件；嵌套更深的插件仓库找不到。
- 插件名从 `definePlugin` 的 `name` 字段解析，写法特殊时可能解析不到，
  这时用目录名代替，徽标匹配也以此为准。
- 安装/更新/卸载都会重新构建整个 Vencord，期间不要关闭 Discord；
  构建需要 `node` 在 PATH 里。
- 这不是插件市场，没有审核、评分和搜索目录，只是一个「粘贴链接装插件」的工具。
- 使用 Vencord 本身违反 Discord 服务条款，账号风险请自行评估。

## 验证情况

基于 Vencord 1.15.23 开发：`pnpm build` 构建通过，构建产物中确认包含本插件；
类型检查结果见仓库提交说明。尚未在真实 Discord 客户端里实测界面效果。

## 重启提示标记 needsRestart

插件作者在插件目录放一个 `plugin.json` 写明是否需要重启：

```json
{ "name": "你的插件名", "needsRestart": true }
```

也可以写在插件目录 `README.md` 的 frontmatter 里：`needsRestart: true`。

管理器获取/更新/卸载成功后会读这个标记：`true` 才在 Discord 界面底部弹重启提示条（带「立即重启」按钮），`false` 或没写标记就不弹。
