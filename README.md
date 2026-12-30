# VencordZhCN —— Vencord 设置界面汉化插件

把 Vencord 的设置界面翻译成简体中文。插件名保留英文，方便在插件列表里搜索。

本仓库还有第二个插件 **GitHubPluginManager**（见文末）：在插件页粘贴 GitHub
仓库链接即可下载外部插件到本地，默认不启用，带外部来源徽标。

## 覆盖范围

- 设置侧边栏的 Vencord 菜单项（插件 / 主题 / 更新 / 云端 / 备份与恢复 / 补丁助手）
- Vencord 主设置页：快捷操作、全部开关的标题和说明、通知设置、窗口材质选项
- 插件页：搜索框、筛选（显示全部/已启用/已禁用/收藏/新增/自定义插件/API 插件）、标签、必需插件、需要重启提示
- 主题页、更新页、云端页、备份与恢复页、补丁助手页的主要文字
- 全部内置插件的简介（189 个，含 API/核心插件），以及 Vencord 通知和「需要重启」等确认弹窗
- 输入框的 placeholder、按钮的 title / aria-label 属性也会翻译

不会翻译：聊天消息、用户名、服务器名、插件名、作者名、代码编辑器（QuickCSS）内容。
插件只在 Vencord 自己的设置区域内工作，聊天区不会被误翻。

插件自带两个开关（在插件设置里）：是否翻译插件简介、是否翻译设置侧边栏。

## 安装（需要源码版 Vencord）

官网安装器装的是预编译版，不能加自定义插件，必须用源码构建：

1. 准备 Node.js（>= 22）和 pnpm，并克隆 Vencord 仓库：
   ```
   git clone https://github.com/Vendicated/Vencord.git
   cd Vencord
   ```
2. 把本仓库里的 `vencordZhCN` 文件夹放进仓库的 `src/userplugins/` 目录，
   即最终路径为 `src/userplugins/vencordZhCN/index.ts`。
3. 安装依赖并构建：
   ```
   pnpm install
   pnpm build
   ```
4. 注入到 Discord（先完全退出 Discord）：
   ```
   pnpm inject
   ```
5. 重新打开 Discord，进入「设置 → 插件」，搜索 `VencordZhCN`（或搜「汉化」），打开开关。
6. 如果提示需要重启，重启 Discord 后生效。

以后 Vencord 更新时，在仓库里 `git pull` 后重新 `pnpm build` + `pnpm inject` 即可，
`src/userplugins/vencordZhCN` 文件夹不会被覆盖。

## 局限

- 这是界面文字替换式汉化，不是官方语言包：Vencord 更新后新增/改名的英文文字
  会暂时露英文，需要往 `translations.ts` 里补对照条目。
- 每个插件自己的详细设置项（齿轮里打开的那些）大部分还没翻译，
  目前主要覆盖设置框架和插件简介；想补哪个插件，就在 `translations.ts`
  的词典里加一行 `"英文原文": "中文"`。
- 极少数动态拼接的文字（如带数字的句子）可能翻译不到。
- 使用 Vencord 本身违反 Discord 服务条款，账号风险请自行评估。

## 验证情况

基于 Vencord 1.15.23（HEAD 39263b0）开发：`pnpm test:ts` 类型检查通过，
`pnpm build --dev` 构建通过，构建产物中确认包含本插件。
尚未在真实 Discord 客户端里实测界面效果。

---

# GitHubPluginManager —— 从 GitHub 获取外部插件

在 Vencord 设置的插件页顶部加一个卡片：粘贴 GitHub 仓库链接，点「获取插件」，
它会把仓库下载（缓存）到本地、找出里面的插件、复制进 `src/userplugins/` 并自动重新构建。
装好的插件带「GitHub · 外部来源」徽标，**默认不启用**，重启 Discord 后在插件列表
搜索插件名手动开启。卡片里也能对已装的外部插件做更新和卸载。

## ⚠ 安全警告（先读这个）

外部插件的代码会在你的 Discord 和电脑上运行，权限和你本人操作没有区别：
它能读你的消息、以你的身份发消息、碰你电脑上的文件。
**只装你信得过的仓库，自行鉴别安全。** 网上随便搜到的仓库不要乱装，
恶意插件偷账号是真发生过的事。徽标只是提醒来源，不代表安全审查。

## 安装（同样需要源码版 Vencord）

1. 把本仓库里的 `githubPluginManager` 文件夹放进 Vencord 源码的 `src/userplugins/`，
   即最终路径为 `src/userplugins/githubPluginManager/index.tsx`。
2. `pnpm build` 后 `pnpm inject`（先完全退出 Discord）。
3. 打开 Discord，进入「设置 → 插件」，搜索 `GitHubPluginManager`，打开开关。
   插件页顶部会出现「从 GitHub 获取插件」卡片。

运行时还需要系统里有 `git` 和 `node` 命令，且 Discord 必须由这份源码构建注入。

## 用法

1. 粘贴仓库链接，如 `https://github.com/作者/仓库`，点「获取插件」，确认框里核对仓库地址。
2. 仓库里只有一个插件就直接装；有多个会列出来让你点选；一个都没有会报错
   （插件需要在仓库根目录或一层子目录里，有含 `definePlugin` 的 `index.ts` / `index.tsx`）。
3. 构建成功后重启 Discord，在插件列表搜索新插件名，手动打开开关（默认关闭）。
4. 更新/卸载在卡片的「已安装的外部插件」列表里点按钮，同样自动重新构建、重启生效。

本地文件（都在 Vencord 源码根目录）：`.github-plugin-cache/` 是下载的仓库缓存，
`.github-plugins.json` 是已安装外部插件的注册表。插件本体复制到
`src/userplugins/<目录名>`；同名目录已存在且不是本管理器装的会报错停止，不覆盖你的文件；
构建失败会自动回滚。设置里可开关外部来源徽标（默认开）。

局限：只接受 `https://github.com/作者/仓库` 链接，不支持私有仓库和指定分支；
只扫描仓库根目录和一层子目录。这不是插件市场，没有审核和搜索目录。
更详细的说明见 `githubPluginManager/README.md`。

---

# 预构建包（不用自己构建，推荐普通用户）

每次推送到 main，GitHub Actions 会自动用最新 Vencord 源码 + 本仓库两个插件
构建一个预构建 zip，发布到本仓库的 Releases（标签 `build-<编号>`），
同时作为 Actions artifact 上传。

用法：

1. 到 Releases 下载最新的 `vencord-zhcn-prebuilt.zip`，解压（不需要装 Node 或任何东西，
   官方注入工具已打包在 zip 里）。
2. 完全退出 Discord，双击解压出来的 `install.bat` 注入。
3. 打开 Discord，「设置 → 插件」搜索 `VencordZhCN` 打开汉化；
   需要插件管理器再打开 `GitHubPluginManager`。

注意：预构建包不是 git 仓库，Discord 里 Vencord 的自动更新对它无效；
更新时下载新包重新双击 `install.bat` 即可，插件开关设置不会丢。
GitHubPluginManager 的「从 GitHub 装插件」功能需要源码目录，
在预构建包下无法工作，想用该功能请按上面的源码版方法安装
（源码用户也可以用仓库根目录的 `update.bat` 一键拉取、构建、注入，
把它和 `update.ps1` 一起放在 Vencord 与 vencord-zhcn 两个文件夹的上一级双击即可）。

---

# 词典导出工具

`tools/export-dictionary.mjs` 自动扫描 Vencord / Equicord 源码，提取全部
用户可见英文并与现有词典比对，输出未译清单（按插件分组）。
用法：`node tools/export-dictionary.mjs ../Equicord`，详见 `tools/README.md`。
