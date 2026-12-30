# VencordZhCN —— Vencord 设置界面汉化插件

把 Vencord 的设置界面翻译成简体中文。插件名保留英文，方便在插件列表里搜索。

## 覆盖范围

- 设置侧边栏的 Vencord 菜单项（插件 / 主题 / 更新 / 云端 / 备份与恢复 / 补丁助手）
- Vencord 主设置页：快捷操作、全部开关的标题和说明、通知设置、窗口材质选项
- 插件页：搜索框、筛选（显示全部/已启用/已禁用/收藏/新增/自定义插件/API 插件）、标签、必需插件、需要重启提示
- 主题页、更新页、云端页、备份与恢复页、补丁助手页的主要文字
- 常用插件的简介（约 110 个），以及 Vencord 通知和「需要重启」等确认弹窗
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
