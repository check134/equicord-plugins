/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026 VencordZhCN contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import { plugins } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType, PluginNative } from "@utils/types";

const Native = VencordNative.pluginHelpers.VencordZhCN as PluginNative<typeof import("./native")>;

import { pluginDescriptionTranslations, uiTranslations } from "./translations";

const settings = definePluginSettings({
    translatePluginDescriptions: {
        type: OptionType.BOOLEAN,
        description: "同时翻译常用插件的简介（插件名保留英文，方便搜索）",
        default: true
    },
    translateSidebar: {
        type: OptionType.BOOLEAN,
        description: "翻译设置侧边栏中的 Vencord 菜单项",
        default: true
    },
    translateContextMenus: {
        type: OptionType.BOOLEAN,
        description: "翻译右键菜单中的插件菜单项（不翻译消息内容）",
        default: true
    },
    autoTranslateMissingV2: {
        type: OptionType.BOOLEAN,
        description: "自动翻译兜底（默认关闭；界面靠内置词典手动汉化，想开再打开）",
        default: false
    },
    deeplxKey: {
        type: OptionType.STRING,
        description: "DeepLX Key（可选，只填 Key，在 connect.linux.do 获取；不填则用 Google 免费接口自动翻译）",
        default: ""
    }
});

// Only Vencord's own settings surfaces. Chat, usernames and server names
// never live inside these containers, so they cannot be mistranslated.
const SCOPE_SELECTOR = [
    ".vc-settings-tab",
    ".vc-settings-tab-bar",
    "[class*=\"vc-updater\"]",
    "[class*=\"vc-changelog\"]",
    "[class*=\"vc-plugin-modal\"]",
    "[class*=\"vc-settings-modal\"]",
    "[class*=\"vc-author-modal\"]",
    "[class*=\"vc-plugin-ui-elements\"]",
    ".vc-notification-root",
    "[class*=\"vc-notification-log\"]",
    "[role=\"tooltip\"]",
    "[class*=\"vc-toast\"]"
].join(", ");

// Context menus: Discord renders them as role="menu" with
// role="menuitem" children. Only text inside a menu item is translated,
// with exact dictionary matches, so message content, usernames and
// server names (which never live inside a menu item label) are untouched.
// Quick-reaction buttons in the message menu are not menu items either.
const MENU_SELECTOR = "[role=\"menu\"]";
const MENU_ITEM_SELECTOR = "[role=\"menuitem\"], [role=\"menuitemcheckbox\"], [role=\"menuitemradio\"]";

// Never touch code editors, inputs or plugin/author names.
// Manager/backup cards are already Chinese and list plugin names,
// directory names and repo URLs verbatim: never translate inside them.
const SKIP_SELECTOR = "script, style, textarea, input, code, pre, [contenteditable=\"true\"], [class*=\"monaco\"], .vc-addon-name, .vc-addon-author, .vc-author-modal-name, #vc-github-plugin-manager, #vc-plugin-backup, #vc-github-plugin-manager-restart-bar, #vc-plugin-backup-restart-bar";

// Distinctive phrases that identify a Vencord confirm dialog
// (Discord modals carry no vc- class of their own).
const DIALOG_MARKERS = [
    "Restart Required",
    "A restart is required to apply this change",
    "Once your data is erased, we cannot recover it. There's no going back!",
    "Successfully updated. Restart now to apply the changes?"
];

// Discord native developer/staff settings sidebar labels (shown when
// experiments/dev mode are enabled). Exact-match only, inside the
// settings sidebar/dialog, so chat content is never touched.
const DEV_SIDEBAR_LABELS = [
    "Experiments",
    "Build Overrides",
    "Developer Options",
    "Overrides",
    "Logging",
    "Design & A11y Tools",
    "Developer Mode",
    "Feature Flags",
    "Diagnostics",
    "Advanced"
];

const SIDEBAR_LABELS = [
    "Vencord Settings",
    "Equicord Settings",
    "Changelog",
    "Plugins",
    "Themes",
    "Updater",
    "Cloud",
    "Backup & Restore",
    "Patch Helper",
    ...DEV_SIDEBAR_LABELS
];

// Panel titles (panelTitle in _core/settings.tsx) differ from sidebar
// labels, e.g. sidebar "Updater" opens a panel titled "Equicord Updater".
const PANEL_TITLES = [
    ...SIDEBAR_LABELS,
    "Vencord Updater",
    "Equicord Updater",
    "Vencord Cloud",
    "Equicord Cloud",
    "Vencord Themes",
    "Equicord Themes",
    "Vencord Plugins",
    "Equicord Plugins"
];

let observer: MutationObserver | null = null;
let scheduled = false;

// Templates for dynamically assembled sentences that exact-match
// dictionaries cannot cover (update counts, version numbers, repo names).
const PATTERNS: [RegExp, string][] = [
    // --- 2027-01-02：AST 全量审计补入的动态句式（按“先具体、后通用”排列） ---
    // 文件夹通知（带文件夹名称：先匹配无名回退，再匹配任意名称）
    [/^Muted (\d+) servers in 1 folder$/, "已静音该文件夹中的 $1 个服务器"],
    [/^Unmuted (\d+) servers in 1 folder$/, "已取消静音该文件夹中的 $1 个服务器"],
    [/^Updated notification settings for (\d+) servers in 1 folder$/, "已更新该文件夹中 $1 个服务器的通知设置"],
    [/^Updated suppression settings for (\d+) servers in 1 folder$/, "已更新该文件夹中 $1 个服务器的消息抑制设置"],
    [/^Muted (\d+) servers in (.+)$/, "在「$2」中已静音 $1 个服务器"],
    [/^Unmuted (\d+) servers in (.+)$/, "在「$2」中已取消静音 $1 个服务器"],
    [/^Updated notification settings for (\d+) servers in (.+)$/, "已更新「$2」中 $1 个服务器的通知设置"],
    [/^Updated suppression settings for (\d+) servers in (.+)$/, "已更新「$2」中 $1 个服务器的消息抑制设置"],

    // 队列状态 / 输入框标签
    [/^Queue All Quests$/, "全部任务加入队列"],
    [/^Queue All Quests \(In-Progress\)$/, "全部任务加入队列（进行中）"],
    [/^Queue All Quests \(Rate-Limited\)$/, "全部任务加入队列（已限速）"],
    [/^Text on tag \(default: Webhook\)$/, "标签文字（默认：Webhook）"],
    [/^Text on tag \(default: Owner\)$/, "标签文字（默认：服务器所有者）"],
    [/^Text on tag \(default: Admin\)$/, "标签文字（默认：管理员）"],
    [/^Text on tag \(default: Staff\)$/, "标签文字（默认：管理人员）"],
    [/^Text on tag \(default: Mod\)$/, "标签文字（默认：版主）"],
    [/^Text on tag \(default: VC Mod\)$/, "标签文字（默认：语音管理员）"],
    [/^Text on tag \(default: Chat Mod\)$/, "标签文字（默认：聊天管理员）"],
    [/^Text on tag \(default: (.+)\)$/, "标签文字（默认：$1）"],
    [/^Hides inactive posts after$/, "帖子闲置超过以下时间后隐藏"],
    [/^Hides inactive threads after$/, "子区闲置超过以下时间后隐藏"],
    [/^Are you sure you want to delete this emoji\?$/, "确定要删除这个表情吗？"],
    [/^Are you sure you want to delete this sticker\?$/, "确定要删除这个贴纸吗？"],
    [/^Clone emoji$/, "克隆表情"],
    [/^Clone sticker$/, "克隆贴纸"],
    [/^Category, Recently Used$/, "分类：最近使用"],
    [/^Category, Favorites$/, "分类：收藏"],
    [/^Attachment added successfully!$/, "已成功添加附件！"],
    [/^Attachments added successfully!$/, "已成功添加附件！"],

    // 图片编辑器：kindName(kind) 的有限枚举
    [/^It goes on the avatars shelf, next to your originals\.$/, "它会放在「头像」架子上，紧挨着你的原始图片。"],
    [/^It goes on the banners shelf, next to your originals\.$/, "它会放在「横幅」架子上，紧挨着你的原始图片。"],
    [/^It goes on the server icons shelf, next to your originals\.$/, "它会放在「服务器图标」架子上，紧挨着你的原始图片。"],
    [/^It goes on the server banners shelf, next to your originals\.$/, "它会放在「服务器横幅」架子上，紧挨着你的原始图片。"],
    [/^It goes on the event covers shelf, next to your originals\.$/, "它会放在「活动封面」架子上，紧挨着你的原始图片。"],
    [/^It goes on the home headers shelf, next to your originals\.$/, "它会放在「主页横幅」架子上，紧挨着你的原始图片。"],
    [/^It goes on the decorations shelf, next to your originals\.$/, "它会放在「头像装饰」架子上，紧挨着你的原始图片。"],
    [/^It goes on the widget covers shelf, next to your originals\.$/, "它会放在「个人资料组件封面」架子上，紧挨着你的原始图片。"],
    [/^It goes on the widget images shelf, next to your originals\.$/, "它会放在「个人资料组件图片」架子上，紧挨着你的原始图片。"],

    // 消息扩展点 / 转发 / 个人资料导入
    [/^Failed to render (.+) Member List Decorator$/, "渲染成员列表装饰「$1」失败"],
    [/^Failed to render (.+) Message Accessory$/, "渲染消息附属组件「$1」失败"],
    [/^Failed to render (.+) Message Decoration$/, "渲染消息装饰「$1」失败"],
    [/^Failed to render message popover button (.+)$/, "渲染消息弹出按钮「$1」失败"],
    [/^DM icon for (.+)$/, "$1 的私信图标"],
    [/^Group DM icon for (.+)$/, "$1 的群聊图标"],
    [/^Embed (\d+)$/, "嵌入 $1"],
    [/^Copy Decoded Content (\d+)$/, "复制解码内容 $1"],
    [/^Return to (.+)$/, "返回 $1"],
    [/^You are about to clone a userplugin from (.+)\.$/, "你即将从 $1 克隆用户插件。"],
    [/^You have (\d+) existing profiles in this section\. Do you want to override them or merge with imported profiles\?$/, "此分区已有 $1 个个人资料。要覆盖现有资料，还是与导入的资料合并？"],
    [/^Successfully cloned (.+) to your server!$/, "已成功将 $1 克隆到你的服务器！"],
    [/^Successfully cloned (.+) to (.+)!$/, "已成功将 $1 克隆到 $2！"],
    [/^Successfully blocked user$/, "已成功屏蔽该用户"],
    [/^Successfully unblocked user$/, "已成功解除对该用户的屏蔽"],
    [/^Unable to open that settings page\.$/, "无法打开该设置页面。"],
    [/^Unable to open (.+)\.$/, "无法打开 $1。"],
    [/^⚠️ Plugin list attached as file due to high plugin count \((\d+) plugins enabled\)$/, "⚠️ 插件数量较多（已启用 $1 个插件），插件列表已作为文件附上"],

    // 计数 / 进度 / 列表
    [/^UserPlugins \((\d+), (\d+) enabled\)$/, "用户插件（共 $1 个，已启用 $2 个）"],
    [/^\((\d+), (\d+) enabled\)$/, "（共 $1 个，已启用 $2 个）"],
    [/^\((\d+) errors\)$/, "（$1 个错误）"],
    [/^, (\d+) failed$/, "，$1 个失败"],
    [/^• (\d+) commits available$/, "• $1 个可用提交"],
    [/^• (\d+) new plugins$/, "• $1 个新插件"],
    [/^• (\d+) new settings$/, "• $1 项新设置"],
    [/^• (\d+) updated plugins$/, "• $1 个更新的插件"],
    [/^(\d+) notifications received$/, "收到 $1 条通知"],
    [/^(\d+) of (\d+)$/, "$1 / $2"],
    [/^(\d+) users liked this theme!$/, "$1 位用户赞了这个主题！"],
    [/^(\d+) users liked this snippet!$/, "$1 位用户赞了这个片段！"],
    [/^(\d+) users liked this (.+)!$/, "$1 位用户赞了这个$2！"],
    [/^Nobody liked this theme yet\.$/, "还没有人赞过这个主题。"],
    [/^Nobody liked this snippet yet\.$/, "这个片段还没有人赞过。"],
    [/^Nobody liked this (.+) yet\.$/, "还没有人赞过这个$1。"],
    [/^(.+) Emojis$/, "$1 表情"],
    [/^Guild (\d+)$/, "服务器 $1"],
    [/^Category, (.+)$/, "分类：$1"],

    // 主题 / 图片库 / 快捷设置
    [/^Added (\d+) local themes?$/, "已添加 $1 个本地主题"],
    [/^Removed (\d+) local themes?$/, "已移除 $1 个本地主题"],
    [/^Added (\d+) themes?$/, "已添加 $1 个主题"],
    [/^Removed (\d+) themes?$/, "已移除 $1 个主题"],
    [/^(.+) details$/, "$1 详情"],
    [/^(.+) logo$/, "$1 标志"],
    [/^(.+) You are wearing this$/, "$1（正在使用）"],
    [/^Click me to switch to compact mode$/, "点击切换到紧凑模式"],
    [/^Click me to switch to cozy mode$/, "点击切换到舒适模式"],
    [/^Added (\d+) pictures?$/, "已添加 $1 张图片"],
    [/^Forgot the framing on (\d+) pictures?$/, "已忘记 $1 张图片的取景"],
    [/^Saved (\d+) attachments?\.$/, "已保存 $1 个附件。"],
    [/^You can only add (\d+) more attachments? to this message\.$/, "这条消息最多还能添加 $1 个附件。"],
    [/^It goes on the (.+) shelf, next to your originals\.$/, "它会放在「$1」架子上，紧挨着你的原始图片。"],
    [/^(.+) goes from your saved pictures, along with the crop remembered for it\.$/, "「$1」将从已保存的图片中移除，同时忘记其裁剪范围。"],

    // 提示音 / 回复表情 / 命令
    [/^Additional emojis to add when using React action \(comma\/newline separated, max (\d+)\)$/, "使用回应动作时追加的表情（以逗号或换行分隔，最多 $1 个）"],
    [/^comma\/newline separated, max (\d+)$/, "以逗号或换行分隔，最多 $1 个"],
    [/^\(default: (.+)\)$/, "（默认：$1）"],

    // 文本状态 / 完成确认
    [/^Saved (\d+) attachments\. (\d+) failed\.$/, "已保存 $1 个附件，$2 个失败。"],
    [/^Added "(.+)" to the list$/, "已将「$1」加入列表"],
    [/^Removed "(.+)" from the list$/, "已将「$1」从列表移除"],
    [/^Removed alias :(.+):$/, "已移除别名 :$1:"],
    [/^Alias added for (.+)\.$/, "已为 $1 添加别名。"],
    [/^Alias for (.+)$/, "$1 的别名"],
    [/^Friend Codes - (\d+)$/, "好友码（$1）"],
    [/^Block user$/, "屏蔽用户"],
    [/^Unblock user$/, "解除屏蔽用户"],
    [/^Update review for @(.+)$/, "更新对 @$1 的评价"],
    [/^Review @(.+)$/, "评价 @$1"],
    [/^Open Logs For Folder$/, "打开文件夹日志"],
    [/^Open Logs For Server$/, "打开服务器日志"],
    [/^Open Logs For User$/, "打开用户日志"],
    [/^Open Logs For Channel$/, "打开频道日志"],
    [/^Delete Emoji$/, "删除表情"],
    [/^Delete Sticker$/, "删除贴纸"],
    [/^Edit Emoji$/, "编辑表情"],
    [/^Edit Sticker$/, "编辑贴纸"],
    [/^Failed to delete Emoji$/, "删除表情失败"],
    [/^Failed to delete Sticker$/, "删除贴纸失败"],
    [/^This will reset all usage history for this emoji and cannot be undone\. Are you sure\?$/, "这将重置此表情的全部使用记录，且无法撤销。确定要继续吗？"],
    [/^This will reset all usage history for this sticker and cannot be undone\. Are you sure\?$/, "这将重置此贴纸的全部使用记录，且无法撤销。确定要继续吗？"],

    // 排序 / 状态 / 音乐菜单
    [/^Sort Newest First$/, "按最新优先排序"],
    [/^Sort Oldest First$/, "按最早优先排序"],
    [/^Sorting by Highest Role$/, "按最高身份组排序"],
    [/^Sorting by Lowest Role$/, "按最低身份组排序"],
    [/^Set Online$/, "设为在线"],
    [/^Set Idle$/, "设为空闲"],
    [/^Set Do Not Disturb$/, "设为请勿打扰"],
    [/^Set Invisible$/, "设为隐身"],
    [/^TIdal (.+) Menu$/, "TIdal $1 菜单"],
    [/^Spotify Song Menu$/, "Spotify 歌曲菜单"],
    [/^Spotify Artist Menu$/, "Spotify 艺术家菜单"],
    [/^Spotify Album Menu$/, "Spotify 专辑菜单"],
    [/^Copy Song Name$/, "复制歌曲名称"],
    [/^Copy Artist Name$/, "复制艺术家名称"],
    [/^Copy Album Name$/, "复制专辑名称"],
    [/^Copy Song Link$/, "复制歌曲链接"],
    [/^Copy Artist Link$/, "复制艺术家链接"],
    [/^Copy Album Link$/, "复制专辑链接"],
    [/^Open Song in Spotify$/, "在 Spotify 中打开歌曲"],
    [/^Open Artist in Spotify$/, "在 Spotify 中打开艺术家"],
    [/^Open Album in Spotify$/, "在 Spotify 中打开专辑"],
    [/^Open Logs For (.+)$/, "打开 $1 的日志"],
    [/^Messages loaded in (\d+)ms \((.+)\)$/, "消息加载耗时 $1ms（$2）"],

    // 安装 / 卸载 / 主题库通知
    [/^(.+) has been successfully installed\. However, as it makes use of native functions, a client restart is required\. What now\?$/, "已成功安装 $1。不过，由于它使用原生功能，需要重启客户端。接下来做什么？"],
    [/^(.+) has been successfully installed\. What now\?$/, "已成功安装 $1。接下来做什么？"],
    [/^(.+) has been uninstalled\. A refresh is needed to fully remove the plugin\.$/, "$1 已卸载，需要刷新才能完全移除插件。"],
    [/^(.+) has been uninstalled\. A restart is needed to fully remove the plugin\.$/, "$1 已卸载，需要重启才能完全移除插件。"],
    [/^(.+) has been updated\. A refresh is needed to apply the update\.$/, "$1 已更新，需要刷新才能应用更新。"],
    [/^(.+) has been updated\. A restart is needed to apply the update\.$/, "$1 已更新，需要重启才能应用更新。"],
    [/^Enable & refresh$/, "启用并刷新"],
    [/^Enable & restart$/, "启用并重启"],
    [/^Uninstall (.+)$/, "卸载 $1"],
    [/^Downloaded (.+)!$/, "已下载 $1！"],
    [/^Failed to download (.+)! \(check console\)$/, "下载 $1 失败！（请查看控制台）"],
    // 云同步 / 设置导入导出
    [/^(.+) has been added to the whitelist\. Please restart the app for the changes to take effect\.$/, "已将 $1 加入白名单。请重启应用以使更改生效。"],
    [/^Could not delete settings \(API returned (\d+)\)\.$/, "无法删除设置（API 返回 $1）。"],
    [/^Could not delete settings \((.+)\)\.$/, "无法删除设置（$1）。"],
    [/^Could not erase all data \(API returned (\d+)\), please contact support\.$/, "无法清除全部数据（API 返回 $1），请联系支持人员。"],
    [/^Could not fetch manifest for deletion \(API returned (\d+)\)\.$/, "无法获取待删除清单（API 返回 $1）。"],
    [/^Could not synchronize settings from the cloud \(API returned (\d+)\)\.$/, "无法从云端同步设置（API 返回 $1）。"],
    [/^Could not synchronize settings from the cloud \((.+)\)\.$/, "无法从云端同步设置（$1）。"],
    [/^Could not synchronize settings to cloud \(API returned (\d+)\)\.$/, "无法将设置同步到云端（API 返回 $1）。"],
    [/^Could not synchronize settings to the cloud \((.+)\)\.$/, "无法将设置同步到云端（$1）。"],
    [/^Could not synchronize settings \(API returned (\d+)\)\.$/, "无法同步设置（API 返回 $1）。"],
    [/^Setup failed \((.+)\)\.$/, "设置失败（$1）。"],
    [/^Setup failed: (.+)$/, "设置失败：$1"],

    // 缓存 / 歌曲 / 文本 / 导入错误
    [/^Couldn't fetch (.+)$/, "无法获取 $1"],
    [/^Error uploading file: (.+)$/, "上传文件出错：$1"],
    [/^Failed to clone: (.+)$/, "克隆失败：$1"],
    [/^Failed to import collections: (.+)$/, "导入合集失败：$1"],
    [/^Failed to import emojis: (.+)$/, "导入表情失败：$1"],
    [/^Failed to import settings: (.+)$/, "导入设置失败：$1"],
    [/^Failed to open Emoji Modal: (.+)$/, "打开表情弹窗失败：$1"],
    [/^Failed to open mpv: (.+)$/, "打开 mpv 失败：$1"],
    [/^Failed to start dependencies: (.+)$/, "启动依赖项失败：$1"],
    [/^Failed to render the (.+) tab\. If this issue persists, try using the installer to reinstall!$/, "渲染 $1 标签页失败。如果问题仍然存在，请尝试使用安装器重新安装！"],
    [/^File uploaded successfully: (.+)$/, "文件上传成功：$1"],
    [/^FileUpload wants to upload files to (.+)$/, "FileUpload 想要将文件上传到 $1"],
    [/^Migration failed: (.+) \((.+)\)$/, "迁移失败：$1（$2）"],
    [/^Invalid color format for (.+), use "R, G, B" or "#RRGGBB"$/, "「$1」的颜色格式无效，请使用「R, G, B」或「#RRGGBB」"],
    [/^Upload succeeded with (.+) after fallback$/, "已回退，通过 $1 上传成功"],
    [/^Song Spotlight fetch error at (.+)$/, "Song Spotlight 获取失败，请求路径：$1"],
    [/^Song Spotlight: (.+)$/, "Song Spotlight：$1"],
    [/^Tell (.+) to add some songs to their Song Spotlight!$/, "提醒 $1 给 TA 的 Song Spotlight 添加几首歌曲！"],
    [/^Upload failed: (.+)$/, "上传失败：$1"],
    [/^Failed to disable (.+)$/, "禁用 $1 失败"],
    [/^Failed to enable (.+)$/, "启用 $1 失败"],
    [/^Failed to (.+) is already enabled$/, "$1 本来就已启用"],
    [/^Failed to (.+) is already disabled$/, "$1 本来就已禁用"],

    // 更新日志 / 仓库检查
    [/^is 1 update$/, "有 1 个可用更新"],
    [/^are (\d+) updates$/, "有 $1 个可用更新"],
    [/^available\. Click the button above to download and install\.$/, "。点击上方按钮下载并安装。"],
    [/^Found (\d+) commits? from repository$/, "在仓库中找到 $1 个提交"],
    [/^Repository check: (.+) \(up to date\)$/, "仓库检查：$1（已是最新）"],
    [/^Repository check: (.+) → (.+)$/, "仓库检查：$1 → $2"],
    [/^Update: (.+) → (.+)$/, "更新：$1 → $2"],
    [/^New setting in (.+)$/, "$1 的新设置"],
    [/^Outdated (.+)$/, "$1 已过时"],
    [/^Raw Guild Data$/, "服务器原始数据"],
    [/^Raw Role Data$/, "身份组原始数据"],
    [/^Raw User Data$/, "用户原始数据"],
    [/^Raw Channel Data$/, "频道原始数据"],
    [/^Raw Message Data$/, "消息原始数据"],
    [/^Raw Profile Data$/, "个人资料原始数据"],
    [/^Copy Guild Data$/, "复制服务器数据"],
    [/^Copy Role Data$/, "复制身份组数据"],
    [/^Copy User Data$/, "复制用户数据"],
    [/^Copy Channel Data$/, "复制频道数据"],
    [/^Copy Message Data$/, "复制消息数据"],
    [/^Copy Profile Data$/, "复制个人资料数据"],

    // 任务 / 任务通知
    [/^(\d+) new Quests are now available\.$/, "现有 $1 个新任务可用。"],
    [/^(\d+) new excluded Quests were detected\. Check the console for their Quest IDs\.$/, "检测到 $1 个新的被排除任务。请在控制台查看它们的任务 ID。"],
    [/^The excluded (.+) Quest was detected\. ID: (\d+)$/, "检测到被排除的任务「$1」，ID：$2"],
    [/^The (.+) Quest is now available\.$/, "任务「$1」现已可用。"],
    [/^The (.+) Quest has completed\.$/, "任务「$1」已完成。"],
    [/^Enrollment in (.+) Quest failed\.$/, "报名任务「$1」失败。"],
    [/^Enrollment in (.+) Quest failed due to rate limits\.$/, "报名任务「$1」失败，原因是触发速率限制。"],
    [/^Could not launch the activity for (.+)\.$/, "无法为任务「$1」启动活动。"],
    [/^Quest Automation Locked\.$/, "任务自动化已锁定。"],
    [/^Quest Automation Unlocked\.$/, "任务自动化已解锁。"],
    [/^Queue All Quests$/, "全部任务加入队列"],

    // 审查 / 上下文菜单的有限枚举
    [/^Add Status Bypass$/, "添加状态绕过"],
    [/^Remove Status Bypass$/, "移除状态绕过"],

    [/^There is 1 update available\. Click the button above to download and install\.$/, "有 1 个可用更新。点击上方按钮下载并安装。"],
    [/^There are (\d+) updates available\. Click the button above to download and install\.$/, "有 $1 个可用更新。点击上方按钮下载并安装。"],
    [/^There (?:is|are) (\d+) updates? available\.?$/, "有 $1 个可用更新。"],
    [/^You're running the latest version of (.+)\.$/, "你正在运行最新版 $1。"],
    [/^(.+) is up to date with your local copy\.?$/, "$1 与你的本地副本一致，已是最新。"],
    [/^Repository is up to date.*$/, "仓库与你的本地副本一致，已是最新。"],
    [/^Version (.+)$/, "版本 $1"],
    [/^Update to (.+)$/, "更新到 $1"],
    [/^Last checked: (.+)$/, "上次检查：$1"],
    [/^(\d+) plugins? enabled$/, "已启用 $1 个插件"],
    [/^(\d+) themes? installed \((\d+) local, (\d+) online\) · (\d+) enabled$/, "已安装 $1 个主题（本地 $2 个，在线 $3 个）· 已启用 $4 个"],
    [/^Move to Page (\d+)$/, "移至第 $1 页"],
    [/^Claims ([\d,]+) unused Windows games to unlock Universalist$/, "刷 $1 款未用过的 Windows 游戏，解锁全能者"],
    [/^Claims ([\d,]+) unused games \((\d+) seen on this PC\)$/, "刷 $1 款未用过的游戏（这台电脑已见 $2 款）"],
    [/^Starts Live Game Time \(([\d,]+)h remaining\) until you join a voice channel for Streaming$/, "开始实时游戏时长（还剩 $1 小时），直到你加入语音频道开直播"],
    [/^Step 1 takes (.+)$/, "第 1 步约 $1"],
    [/^(\d+) hr to (.+)$/, "还差 $1 小时到 $2"],
    [/^(\d+) games to (.+)$/, "还差 $1 款游戏到 $2"],
    [/^Last successful sync: (.+)$/, "上次成功同步：$1"],
    [/^Typing Hidden \(Global\)$/, "输入指示已隐藏（全局）"],
    [/^Typing Hidden \(Channel\)$/, "输入指示已隐藏（频道）"],
    [/^Typing Hidden \(Guild\)$/, "输入指示已隐藏（服务器）"],
    [/^Typing Visible \(Global\)$/, "输入指示可见（全局）"],
    [/^Typing Visible \(Channel\)$/, "输入指示可见（频道）"],
    [/^Typing Visible \(Guild\)$/, "输入指示可见（服务器）"],
    [/^Messages loaded in (\d+)ms \((.+)\)$/, "消息加载耗时 $1ms（$2）"],
    [/^Below\s+(\d+) Player\(s\)$/, "低于 $1 名玩家"],
    [/^Jump to (.+)$/, "跳转到 $1"],
    [/^Unknown channel \((.+)\)$/, "未知频道（$1）"],
    [/^(.+) Mode ON \(click to disable(?:, (.+))?\)$/, "$1模式已开启（点击关闭）"],
    [/^(.+) Mode OFF \(click to enable(?:, (.+))?\)$/, "$1模式已关闭（点击开启）"],
    [/^(.+) \(click to enable\)$/, "$1（点击开启）"],
    [/^(.+) \(click to disable\)$/, "$1（点击关闭）"],
    [/^Edit User (.+?)\.?$/, "编辑用户 $1"],
    [/^Edit Server (.+?)\.?$/, "编辑服务器 $1"],
    [/^Edit Channel (.+?)\.?$/, "编辑频道 $1"],
    [/^Edit Role (.+?)\.?$/, "编辑身份组 $1"],
    [/^Edit Group (.+?)\.?$/, "编辑群组 $1"],
    [/^"(.+)" is already in the list$/, "「$1」已在列表中"],
    [/^"(.+)" is not in the list$/, "「$1」不在列表中"],
    [/^Added "(.+)" to the list$/, "已将「$1」加入列表"],
    [/^Removed "(.+)" from the list$/, "已将「$1」移出列表"],
    [/^Added (\d+) emojis to the list, (\d+) already in the list$/, "已添加 $1 个表情，$2 个已在列表中"],
    [/^Removed (\d+) emojis from the list$/, "已从列表移除 $1 个表情"],
    [/^([\d.,\s]+) Friends$/, "$1 位好友"],
    [/^([\d.,\s]+) Friends, ([\d.,\s]+) Servers$/, "$1 位好友，$2 个服务器"],
    [/^([\d.,\s]+) Servers$/, "$1 个服务器"],
    [/^(\d+) Ghosted Users$/, "$1 位已忽略用户"],
    [/^Ghosted Users \((\d+)\)$/, "已忽略用户（$1）"],
    [/^(\d+) day streak$/, "连续 $1 天"],
    [/^([\d.,\s]+) kept$/, "保留 $1 个"],
    [/^([\d.,\s]+) members in voice$/, "$1 人在语音中"],
    [/^([\d.,\s]+) online in this channel$/, "本频道 $1 人在线"],
    [/^\? online in this channel$/, "本频道在线人数未知"],
    [/^([\d.,\s]+) total server members$/, "服务器共 $1 位成员"],
    [/^(\d+) plugins$/, "$1 个插件"],
    [/^(\d+) providers$/, "$1 个提供方"],
    [/^Apply (.+)$/, "应用 $1"],
    [/^Are you sure you want to clear (\d+) logs\??$/, "确定要清除 $1 条日志吗？"],
    [/^Are you sure you want to delete (.+)\?$/, "确定要删除 $1 吗？"],
    [/^Are you sure you want to disable (.+) plugins\?$/, "确定要禁用 $1 个插件吗？"],
    [/^Attachment upload failed with code (.+)$/, "附件上传失败，代码 $1"],
    [/^Alias added for (.+)\.$/, "已为 $1 添加别名。"],
    [/^Alias for (.+)$/, "$1 的别名"],
    [/^Click to jump to (.+)$/, "点击跳转到 $1"],
    [/^Copy (.+) Link$/, "复制 $1 链接"],
    [/^Copy (.+) Name$/, "复制 $1 名称"],
    [/^Copy (.+) Data$/, "复制 $1 数据"],
    [/^Clone (.+)$/, "克隆 $1"],
    [/^Delete (.+)\?$/, "删除 $1？"],
    [/^Edit (.+)$/, "编辑 $1"],
    [/^Downloaded (.+)!$/, "已下载 $1！"],
    [/^Empty Rule (\d+)$/, "空规则 $1"],
    [/^Rule (\d+) - (.+)$/, "规则 $1 - $2"],
    [/^Invalid regex: (.+)$/, "无效正则：$1"],
    [/^Enable (.+) presence\.$/, "启用 $1 状态显示。"],
    [/^Error while starting (.+)\.$/, "启动 $1 时出错。"],
    [/^Error while stopping (.+)\.$/, "停止 $1 时出错。"],
    [/^Failed to delete (.+)$/, "删除 $1 失败"],
    [/^Failed to clone (.+)$/, "克隆 $1 失败"],
    [/^Failed to clone (.+) to guild (.+)$/, "克隆 $1 到服务器 $2 失败"],
    [/^Failed to upload (.+)$/, "上传 $1 失败"],
    [/^Couldn't upload (.+)$/, "上传 $1 失败"],
    [/^Failed to publish profile "(.+)"$/, "发布资料「$1」失败"],
    [/^Forward (\d+) Messages To$/, "转发 $1 条消息到"],
    [/^Forwarded (\d+) messages!$/, "已转发 $1 条消息！"],
    [/^Forwarding (\d+) messages\.\.\.$/, "正在转发 $1 条消息…"],
    [/^For (.+) Seconds?$/, "持续 $1 秒"],
    [/^For (.+) Minutes?$/, "持续 $1 分钟"],
    [/^For (.+) Hours?$/, "持续 $1 小时"],
    [/^For (.+) Days?$/, "持续 $1 天"],
    [/^For (.+) Weeks?$/, "持续 $1 周"],
    [/^For (.+) Months?$/, "持续 $1 个月"],
    [/^Found (\d+) commits? : from repository$/, "在仓库中找到 $1 个提交"],
    [/^Ghosted Users \((\d+)\)$/, "已忽略用户（$1）"],
    [/^Hidden (.+) channel$/, "隐藏的 $1 频道"],
    [/^Locked (.+) channel$/, "锁定的 $1 频道"],
    [/^In a hidden (.+) channel$/, "位于隐藏的 $1 频道"],
    [/^You don't have access to this (.+) channel\.$/, "你无权访问这个 $1 频道。"],
    [/^You don't have permission to connect to this (.+) channel\.$/, "你没有连接这个 $1 频道的权限。"],
    [/^Imported images for (\d+) items?\.$/, "已为 $1 项导入图片。"],
    [/^Keyword Entry (.+)$/, "关键词条目 $1"],
    [/^Message sent to (.+)\.$/, "消息已发送给 $1。"],
    [/^Message exported successfully as (.+)$/, "消息已成功导出为 $1"],
    [/^Move (.+) to (.+)$/, "将 $1 移至 $2"],
    [/^Remove (.+) From (.+)$/, "从 $2 移除 $1"],
    [/^Open DMs with (.+)$/, "打开与 $1 的私信"],
    [/^Open (.+) in (.+)$/, "在 $2 中打开 $1"],
    [/^Options for (.+)$/, "$1 的选项"],
    [/^Override for (.+)$/, "$1 的覆盖设置"],
    [/^Pin (.+)$/, "固定 $1"],
    [/^Unpin (.+)$/, "取消固定 $1"],
    [/^Remove (.+)$/, "移除 $1"],
    [/^Preview (.+)$/, "预览 $1"],
    [/^Reloaded (\d+) themes$/, "已重新加载 $1 个主题"],
    [/^Replacement (\d+)$/, "替换 $1"],
    [/^Review @(.+)$/, "评价 @$1"],
    [/^Saved (\d+) of (\d+) attachments\. (.+) failed\.$/, "已保存 $1/$2 个附件，$3 个失败。"],
    [/^Saved GIFs successfully as (.+)$/, "GIF 已成功保存为 $1"],
    [/^Scheduled message sent to (.+)$/, "定时消息已发送到 $1"],
    [/^Search (\d+) icons\.\.\.$/, "搜索 $1 个图标…"],
    [/^Search (.+)\.\.\.$/, "搜索 $1…"],
    [/^Search with (.+)$/, "用 $1 搜索"],
    [/^Season (.+) Episode (.+)$/, "第 $1 季第 $2 集"],
    [/^Season (.+)$/, "第 $1 季"],
    [/^Episode (.+)$/, "第 $1 集"],
    [/^Settings for (.+) have been reset\.$/, "$1 的设置已重置。"],
    [/^Show older edits \((\d+)\)$/, "显示更早的编辑（$1）"],
    [/^Starting countdown from (\d+)\.\.\.$/, "从 $1 开始倒计时…"],
    [/^Status set to (.+)\.$/, "状态已设为 $1。"],
    [/^Theme set to (.+)\.$/, "主题已设为 $1。"],
    [/^Successfully cloned (.+) to your server!$/, "已成功克隆 $1 到你的服务器！"],
    [/^Successfully deleted the tag \*\*(.+)\*\*!$/, "已成功删除标签 **$1**！"],
    [/^Successfully disabled (.+)$/, "已成功禁用 $1"],
    [/^Successfully enabled (.+)$/, "已成功启用 $1"],
    [/^Successfully exported (\d+) logs$/, "已成功导出 $1 条日志"],
    [/^Successfully imported (\d+) logs$/, "已成功导入 $1 条日志"],
    [/^Switching to: (.+)$/, "正在切换到：$1"],
    [/^Testing (\d+) GIFs\.\. This may take a moment\.\.\.$/, "正在测试 $1 个 GIF，可能需要一点时间…"],
    [/^The message contains (\d+) words\.$/, "这条消息包含 $1 个词。"],
    [/^This message was sent with a delay of (.+)\.$/, "这条消息延迟 $1 发送。"],
    [/^This user's clock is (.+) ahead\.$/, "该用户的时钟快了 $1。"],
    [/^Typing Hidden \((.+)\)$/, "输入指示已隐藏（$1）"],
    [/^Typing Visible \((.+)\)$/, "输入指示可见（$1）"],
    [/^Unknown \((.+)\)$/, "未知（$1）"],
    [/^Upload to (.+)$/, "上传到 $1"],
    [/^Upload failed: (.+)$/, "上传失败：$1"],
    [/^Upload failed for (.+): (.+)$/, "$1 上传失败：$2"],
    [/^Uploaded successfully via (.+)\.$/, "已通过 $1 成功上传。"],
    [/^Uploading via (.+)\.\.\.$/, "正在通过 $1 上传…"],
    [/^Value must be at least (.+)$/, "值至少为 $1"],
    [/^Value must be at most (.+)$/, "值至多为 $1"],
    [/^Value must be between (.+) and (.+)$/, "值必须在 $1 和 $2 之间"],
    [/^You rolled a (.+)!$/, "你掷出了 $1！"],
    [/^You sent an invite to join (.+)$/, "你发送了加入 $1 的邀请"],
    [/^(.+) invited you to (.+)$/, "$1 邀请你加入 $2"],
    [/^(.+)'s GitHub Repositories$/, "$1 的 GitHub 仓库"],
    [/^(.+) deleted successfully\.$/, "$1 已成功删除。"],
    [/^(.+) edits saved\.$/, "$1 的编辑已保存。"],
    [/^(.+) disabled\. Restart to apply\.$/, "$1 已禁用，重启后生效。"],
    [/^(.+) enabled\. Restart to apply\.$/, "$1 已启用，重启后生效。"],
    [/^(.+) disabled\.$/, "$1 已禁用。"],
    [/^(.+) enabled\.$/, "$1 已启用。"],
    [/^(.+) has been uninstalled\. A (?:refresh|restart) is needed to fully remove the plugin\.$/, "$1 已卸载，需要刷新/重启才能完全移除。"],
    [/^(.+) has been updated\. A (?:refresh|restart) is needed to apply the update\.$/, "$1 已更新，需要刷新/重启才能应用更新。"],
    [/^(.+) is only available on the (.+)$/, "$1 仅在 $2 上可用"],
    [/^(.+) Permissions$/, "$1 权限"],
    [/^(.+) preview$/, "$1 预览"],
    [/^(.+) image URL$/, "$1 图片链接"],
    [/^(.+) name$/, "$1 名称"],
    [/^Optional (.+) URL$/, "可选的 $1 链接"],
    [/^Popout chat for (.+)$/, "$1 的弹出聊天"],
    [/^Server icon for (.+)$/, "$1 的服务器图标"],
    [/^Hide server (.+)$/, "隐藏服务器 $1"],
    [/^Prefer server (.+) over the override$/, "优先服务器 $1，而非覆盖设置"],
    [/^Exported (\d+) settings \(audio files not included\)$/, "已导出 $1 项设置（不含音频文件）"],
    [/^Deleting (\d+) old server messages older than (\d+) minutes.*$/, "正在删除 $1 条超过 $2 分钟的旧服务器消息"],
    [/^Deleting (.+) oldest messages$/, "正在删除最旧的 $1 条消息"],
    [/^Muted (.+) servers in (\d+) folders?$/, "已在 $2 个文件夹中静音 $1 个服务器"],
    [/^Unmuted (.+) servers in (\d+) folders?$/, "已在 $2 个文件夹中取消静音 $1 个服务器"],
    [/^Updated notification settings for (.+) servers in (\d+) folders?$/, "已更新 $2 个文件夹中 $1 个服务器的通知设置"],
    [/^Updated suppression settings for (\d+) servers in (\d+) folders?$/, "已更新 $2 个文件夹中 $1 个服务器的抑制设置"],
    [/^No games match "(.+)"$/, "没有匹配「$1」的游戏"],
    [/^Enter a whole number from (.+) to (.+)\.$/, "请输入 $1 到 $2 之间的整数。"],
    [/^Must be not longer than (\d+) characters\.$/, "长度不能超过 $1 个字符。"],
    [/^Maximum of (.+) messages per channel per minute reached$/, "已达到每频道每分钟 $1 条消息上限"],
    [/^Only (.+)\/(\d+) message parts were sent\.$/, "仅发送了 $1/$2 段消息。"],
    [/^Failed after sending (.+)\/(\d+) message parts\.$/, "发送 $1/$2 段后失败。"],
    [/^Failed to forward (.+) of (\d+) messages\.$/, "转发 $1/$2 条消息失败。"],
    [/^Filtered (\d+) possibly broken GIFs\. Saved (\d+) working GIFs\.$/, "已过滤 $1 个可能损坏的 GIF，保存 $2 个可用 GIF。"],
    [/^You have (\d+) existing profiles in this section\..*$/, "此分区已有 $1 个资料，是否覆盖或合并？"],
    [/^Voice channel (.+) is full\. Wait for a slot\?$/, "语音频道 $1 已满，等待空位吗？"],
    [/^Hey, someone just left #(.+) and there's a spot for you now!$/, "有人刚离开 #$1，现在有空位了！"],
    [/^(.+) is calling you\.\.\.$/, "$1 正在呼叫你…"],
    [/^Share your current Spotify (.+) in chat$/, "在聊天中分享你当前的 Spotify $1"],
    [/^Playback speed (.+) times$/, "播放速度 $1 倍"],
    [/^Invalid regex: (.+)$/, "无效正则：$1"],
    [/^API Error: (.+)$/, "API 错误：$1"],
    [/^Error: (.+)$/, "错误：$1"],
    [/^HTTP (.+)$/, "HTTP $1"],
    [/^Status (.+)$/, "状态 $1"],
    [/^Group (\d+): (.+)$/, "组 $1：$2"],
    [/^(.+) logs$/, "$1 日志"],
    [/^with (\d+) other members$/, "与另外 $1 位成员"],
    [/^Installation ID: ([\d]+)$/, "安装 ID：$1"],
    [/^Current build: (.+)$/, "当前构建：$1"],
    [/^Default build: (.+)$/, "默认构建：$1"],
    [/^Currently assigned to variant (\d+)$/, "当前分配到变体 $1"],
    [/^Currently assigned to variant (.+)$/, "当前分配到变体 $1"],
    [/^Assigned to variant (\d+)$/, "已分配到变体 $1"],
    [/^Variant (\d+)$/, "变体 $1"],
    [/^Enable Logging of (.+) Events$/, "启用 $1 事件日志"],
    [/^Logs all (.+) events to the developer console\.$/, "将全部 $1 事件记录到开发者控制台。"],
    [/^Logs all (.+) events to the console\.$/, "将全部 $1 事件记录到控制台。"],
    [/^(\d+)% of users$/, "$1% 的用户"],
    [/^(\d+)% rollout$/, "灰度 $1%"],
];

/** Collapse whitespace and unify quotes so JSX line breaks still match. */
function normalize(text: string): string {
    return text.replace(/\s+/g, " ").replace(/[‘’]/g, "'").replace(/[“”]/g, "\"").trim();
}

function isPluginName(text: string): boolean {
    try { return text in plugins; } catch { return false; }
}

function lookup(raw: string, uiOnly = false, force = false): string | undefined {
    const text = normalize(raw);
    if (!text) return undefined;
    // Plugin names stay English for search, even on exact dictionary hits.
    // force is only for known sidebar/panel labels (e.g. "Experiments" is
    // both a plugin name and a Discord staff sidebar label).
    if (!force && isPluginName(text)) return undefined;
    const exact = uiTranslations[text]
        ?? (!uiOnly && settings.store.translatePluginDescriptions ? pluginDescriptionTranslations[text] : undefined);
    if (exact) return exact;
    for (const [pattern, replacement] of PATTERNS) {
        if (pattern.test(text)) return text.replace(pattern, replacement);
    }
    return undefined;
}

// --- Auto-translate fallback for strings missing from the dictionary ---
const AUTO_CACHE_KEY = "vencordZhCN-auto-cache-v3"; // v3 drops mistranslated plugin/dir names cached by v1
const autoCache = new Map<string, string>();
const autoPending = new Set<string>();
let autoCacheLoaded = false;

function loadAutoCache() {
    if (autoCacheLoaded) return;
    autoCacheLoaded = true;
    try {
        const raw = localStorage.getItem(AUTO_CACHE_KEY);
        if (raw) for (const [k, v] of Object.entries(JSON.parse(raw))) if (typeof v === "string") autoCache.set(k, v);
    } catch { /* cache is best-effort */ }
}

function saveAutoCache() {
    try {
        const entries = [...autoCache.entries()].slice(-2000);
        localStorage.setItem(AUTO_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch { /* cache is best-effort */ }
}

function looksLikeUiEnglish(text: string): boolean {
    if (text.length < 2 || text.length > 300) return false;
    if (/[\u4e00-\u9fff]/.test(text)) return false;
    if (!/[A-Za-z]{2,}/.test(text)) return false;
    if (/https?:\/\/|@|#[0-9a-fA-F]{3,8}\b/.test(text)) return false;
    // Paths, directory names, file names, repo addresses, code identifiers.
    if (/[\\/]/.test(text)) return false;
    if (/\.(?:ts|tsx|js|jsx|json|css|md|zip|exe|bat|ps1)$/i.test(text)) return false;
    if (isPluginName(text)) return false;
    if (!text.includes(" ")) {
        // Single token: CamelCase/camelCase identifiers (GitHubPluginManager,
        // pluginBackup), ALL-CAPS and Capitalized proper nouns (Checkra)
        // are names, not UI sentences. Dictionary covers real one-word labels.
        if (/[a-z][A-Z]|[A-Z]{2,}[a-z]/.test(text)) return false;
        if (/^[A-Z0-9_.-]+$/.test(text)) return false;
        if (/^[A-Z][a-z]+$/.test(text)) return false;
        if (/^[a-z]+[A-Z0-9]/.test(text)) return false;
    }
    return true;
}

function queueAutoTranslate(node: Text, raw: string) {
    if (!settings.store.autoTranslateMissingV2) return;
    const text = normalize(raw);
    if (!looksLikeUiEnglish(text)) return;
    loadAutoCache();
    const cached = autoCache.get(text);
    if (cached) {
        const leading = raw.match(/^\s*/)?.[0] ?? "";
        const trailing = raw.match(/\s*$/)?.[0] ?? "";
        node.nodeValue = leading + cached + trailing;
        return;
    }
    if (autoPending.has(text)) return;
    autoPending.add(text);
    Native.autoTranslate(text, settings.store.deeplxKey ?? "").then(translated => {
        autoPending.delete(text);
        if (!translated || translated === text) return;
        autoCache.set(text, translated);
        saveAutoCache();
        // Apply to any still-visible node with the same original text.
        if (node.isConnected && normalize(node.nodeValue ?? "") === text) node.nodeValue = translated;
        scheduleAutoApply();
    }).catch(() => autoPending.delete(text));
}

let autoApplyScheduled = false;
function scheduleAutoApply() {
    if (autoApplyScheduled) return;
    autoApplyScheduled = true;
    requestAnimationFrame(() => {
        autoApplyScheduled = false;
        if (observer) translateAll();
    });
}

function translateTextNode(node: Text, uiOnly = false, allowAuto = false, force = false) {
    const raw = node.nodeValue;
    if (!raw) return;
    if (!raw.trim()) return;
    const translated = lookup(raw, uiOnly, force);
    if (!translated || translated === normalize(raw)) {
        if (allowAuto) queueAutoTranslate(node, raw);
        return;
    }
    // Preserve surrounding whitespace so inline layout does not shift.
    const leading = raw.match(/^\s*/)?.[0] ?? "";
    const trailing = raw.match(/\s*$/)?.[0] ?? "";
    node.nodeValue = leading + translated + trailing;
}

function translateAttributes(root: ParentNode) {
    const elements = root.querySelectorAll<HTMLElement>("[placeholder], [title], [aria-label]");
    for (const el of elements) {
        const skipped = el.closest(SKIP_SELECTOR);
        for (const attr of ["placeholder", "title", "aria-label"] as const) {
            // Inputs are in SKIP_SELECTOR so their typed content is never
            // touched, but a placeholder is UI text and should translate.
            const isPlaceholder = attr === "placeholder" && el.matches("input, textarea")
                && !el.closest("code, pre, [contenteditable=\"true\"], [class*=\"monaco\"]");
            if (skipped && !isPlaceholder) continue;
            const value = el.getAttribute(attr);
            if (!value) continue;
            const translated = lookup(value);
            if (translated && translated !== value) el.setAttribute(attr, translated);
        }
    }
}

function translateTree(root: ParentNode, allowAuto = true) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
            const parent = node.parentElement;
            if (!parent || parent.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
        }
    });
    // Collect first: mutating while walking can confuse the walker.
    const nodes: Text[] = [];
    let current: Node | null;
    while ((current = walker.nextNode())) nodes.push(current as Text);
    const auto = allowAuto && !(root instanceof Element && root.closest('[class*="vc-changelog"], [class*="vc-notification-log"]'));
    for (const node of nodes) translateTextNode(node, false, auto);
    translateAttributes(root);
}

function translateMenus() {
    if (!settings.store.translateContextMenus) return;
    for (const menu of document.querySelectorAll<HTMLElement>(MENU_SELECTOR)) {
        const walker = document.createTreeWalker(menu, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
                const parent = node.parentElement;
                if (!parent || parent.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
                // All text inside the menu (items, group headers, submenu
                // labels), exact dictionary matches only. A submenu is its
                // own role="menu" and gets its own pass.
                if (parent.closest(MENU_SELECTOR) !== menu) return NodeFilter.FILTER_REJECT;
                return NodeFilter.FILTER_ACCEPT;
            }
        });
        const nodes: Text[] = [];
        let current: Node | null;
        while ((current = walker.nextNode())) nodes.push(current as Text);
        // UI dictionary only: plugin descriptions never appear in menus.
        for (const node of nodes) translateTextNode(node, true, true);

        // aria-label / title on menu items and menu groups.
        const labelled = menu.querySelectorAll<HTMLElement>(
            `${MENU_ITEM_SELECTOR.split(", ").map(s => `${s}[aria-label], ${s}[title]`).join(", ")}, [role="group"][aria-label]`
        );
        for (const el of labelled) {
            if (el.closest(MENU_SELECTOR) !== menu) continue;
            for (const attr of ["aria-label", "title"] as const) {
                const value = el.getAttribute(attr);
                if (!value) continue;
                const translated = lookup(value, true);
                if (translated && translated !== value) el.setAttribute(attr, translated);
            }
        }
    }
}

function translateSidebar() {
    if (!settings.store.translateSidebar) return;
    // Find the "Vencord Settings" section header in the settings sidebar,
    // then only translate the known labels inside its nav container.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let header: Text | null = null;
    let node: Node | null;
    while ((node = walker.nextNode())) {
        const text = node as Text;
        const value = text.nodeValue?.trim();
        if ((value === "Vencord Settings" || value === "Vencord 设置"
            || value === "Equicord Settings" || value === "Equicord 设置")
            && !text.parentElement?.closest(SCOPE_SELECTOR)) {
            header = text;
            break;
        }
    }
    if (!header?.parentElement) return;

    let container: HTMLElement | null = header.parentElement;
    for (let depth = 0; depth < 8 && container; depth++) {
        const text = container.textContent ?? "";
        const hits = SIDEBAR_LABELS.filter(label => text.includes(label) || text.includes(uiTranslations[label])).length;
        if (hits >= 3) break;
        container = container.parentElement;
    }
    if (!container) return;

    const labelWalker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while ((node = labelWalker.nextNode())) nodes.push(node as Text);
    for (const textNode of nodes) {
        const trimmed = textNode.nodeValue?.trim();
        if (trimmed && SIDEBAR_LABELS.includes(trimmed)) translateTextNode(textNode, false, false, true);
    }

    // The open panel's title (e.g. "Backup & Restore", "Equicord Updater")
    // is rendered by Discord outside the vc-settings-tab scope and is not
    // always a heading element. Translate exact panel titles anywhere in
    // the surrounding settings dialog, outside the scope and sidebar.
    const dialog = header.parentElement?.closest("[role=\"dialog\"]");
    if (!dialog) return;
    const titleWalker = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
    const titleNodes: Text[] = [];
    while ((node = titleWalker.nextNode())) titleNodes.push(node as Text);
    for (const textNode of titleNodes) {
        const parent = textNode.parentElement;
        if (!parent || parent.closest(SCOPE_SELECTOR) || container.contains(parent)) continue;
        const trimmed = textNode.nodeValue?.trim();
        if (trimmed && (PANEL_TITLES.includes(trimmed) || DEV_SIDEBAR_LABELS.includes(trimmed))) translateTextNode(textNode, false, false, true);
    }
}

function translateDialogs() {
    for (const dialog of document.querySelectorAll<HTMLElement>("[role=\"dialog\"]")) {
        if (dialog.querySelector(SCOPE_SELECTOR)) continue; // handled as a scope root
        const text = dialog.textContent ?? "";
        const isVencordDialog = DIALOG_MARKERS.some(marker => text.includes(marker))
            || !!dialog.querySelector("[class*=\"vc-\"]");
        // Vencord/plugin dialogs: dictionary + auto fallback.
        // Other Discord dialogs: dictionary exact matches only, so
        // usernames and user content inside them are never auto-translated.
        translateTree(dialog, isVencordDialog);
    }
}


// Chat-bar buttons and other plugin buttons live outside the settings
// scopes: their tooltip text is rendered by Discord in a layer whose
// class contains "tooltip" (no role="tooltip"), and the button itself
// only carries aria-label. Exact dictionary matches only, so chat
// content, usernames and server names are never touched.
function translateGlobalLabelsAndTooltips() {
    // aria-label / title anywhere (chat bar, toolbars, panels).
    for (const el of document.querySelectorAll<HTMLElement>("[aria-label], [title]")) {
        if (el.closest(SKIP_SELECTOR)) continue;
        for (const attr of ["aria-label", "title"] as const) {
            const value = el.getAttribute(attr);
            if (!value) continue;
            const translated = lookup(value, true);
            if (translated && translated !== value) el.setAttribute(attr, translated);
        }
    }
    // Plain button labels anywhere (DM header friend buttons, profile
    // actions, etc.): exact dictionary match on the button's whole text
    // only, and never inside message content / embeds, so user content
    // and bot buttons in chat are untouched.
    for (const btn of document.querySelectorAll<HTMLElement>("button, [role=\"button\"]")) {
        if (btn.closest(SKIP_SELECTOR)) continue;
        if (btn.closest('[class*="messageContent"], [class*="embed"], [class*="markup"]')) continue;
        const text = normalize(btn.textContent ?? "");
        if (!text || text.length > 80) continue;
        const translated = lookup(text, true);
        if (!translated || translated === text) continue;
        // Replace only when a single text node carries the whole label,
        // so icons and nested spans keep their structure.
        const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
        const nodes: Text[] = [];
        let n: Node | null;
        while ((n = walker.nextNode())) if (n.nodeValue?.trim()) nodes.push(n as Text);
        if (nodes.length === 1 && normalize(nodes[0].nodeValue ?? "") === text) {
            nodes[0].nodeValue = translated;
        }
    }
    // Discord tooltip layer text.
    for (const tip of document.querySelectorAll<HTMLElement>('[class*="tooltip"]')) {
        const walker = document.createTreeWalker(tip, NodeFilter.SHOW_TEXT);
        const nodes: Text[] = [];
        let node: Node | null;
        while ((node = walker.nextNode())) nodes.push(node as Text);
        for (const textNode of nodes) translateTextNode(textNode, true, false);
    }
}

// Popouts, layers, listboxes, toasts and headings outside the settings
// scopes (profile popouts, search popouts, plugin panels): exact
// dictionary matches on whole text nodes only, never message content.
function translateExactSurfaces() {
    const roots = document.querySelectorAll<HTMLElement>(
        '[role="listbox"], [role="option"], [class*="popout"], [class*="contextMenu"], [class*="toast"], [class*="layerContainer"] [class*="layer"]'
    );
    for (const root of roots) {
        if (root.closest('[class*="messageContent"], [class*="markup"]')) continue;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
                const parent = node.parentElement;
                if (!parent || parent.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
                if (parent.closest('[class*="messageContent"], [class*="embed"], [class*="markup"]')) return NodeFilter.FILTER_REJECT;
                return NodeFilter.FILTER_ACCEPT;
            }
        });
        const nodes: Text[] = [];
        let node: Node | null;
        while ((node = walker.nextNode())) nodes.push(node as Text);
        for (const textNode of nodes) translateTextNode(textNode, true, false);
    }
}

function translateAll() {
    for (const root of document.querySelectorAll(SCOPE_SELECTOR)) translateTree(root);
    translateDialogs();
    translateSidebar();
    translateMenus();
    translateGlobalLabelsAndTooltips();
    translateExactSurfaces();
}

function isRelevant(records: MutationRecord[]): boolean {
    // Ignore the constant churn of the chat area: only react when a
    // Vencord settings surface, a dialog, or the settings sidebar changes.
    for (const record of records) {
        const target = record.target instanceof Element ? record.target : record.target.parentElement;
        if (target?.closest(SCOPE_SELECTOR) || target?.closest("[role=\"dialog\"]")
            || target?.closest(MENU_SELECTOR) || target?.closest("[role=\"tooltip\"]")
            || target?.closest('[class*="tooltip"]')) return true;
        if (record.type === "attributes" && record.attributeName
            && ["aria-label", "title"].includes(record.attributeName)
            && target instanceof Element) {
            const value = target.getAttribute(record.attributeName);
            if (value && lookup(value, true)) return true;
        }
        for (const added of record.addedNodes) {
            if (!(added instanceof Element)) continue;
            if (added.matches(SCOPE_SELECTOR) || added.querySelector(SCOPE_SELECTOR)) return true;
            if (added.matches(MENU_SELECTOR) || added.querySelector(MENU_SELECTOR)) return true;
            if (added.matches("[role=\"tooltip\"]") || added.querySelector("[role=\"tooltip\"]")) return true;
            if (added.matches('[class*="tooltip"]') || added.querySelector('[class*="tooltip"]')) return true;
            if (added.matches('[role="listbox"], [class*="popout"], [class*="contextMenu"], [class*="toast"]')
                || added.querySelector('[role="listbox"], [class*="popout"], [class*="contextMenu"], [class*="toast"]')) return true;
            // New labelled buttons (e.g. chat bar) whose label is in the
            // dictionary; plain chat churn has no dictionary labels.
            for (const el of added.querySelectorAll("[aria-label], [title]")) {
                const value = el.getAttribute("aria-label") ?? el.getAttribute("title");
                if (value && lookup(value, true)) return true;
            }
            if (added.matches("[aria-label], [title]")) {
                const value = added.getAttribute("aria-label") ?? added.getAttribute("title");
                if (value && lookup(value, true)) return true;
            }
            // New plain buttons (e.g. DM header friend actions) whose
            // whole label is in the dictionary.
            const btns = added.matches("button, [role=\"button\"]")
                ? [added] : [...added.querySelectorAll("button, [role=\"button\"]")];
            for (const btn of btns) {
                const text = normalize(btn.textContent ?? "");
                if (text && text.length <= 80 && lookup(text, true)) return true;
            }
            const text = added.textContent ?? "";
            if (text.includes("Vencord Settings") || text.includes("Equicord Settings")
                || DIALOG_MARKERS.some(marker => text.includes(marker))) return true;
        }
    }
    return false;
}

function schedule(records: MutationRecord[]) {
    if (scheduled || !isRelevant(records)) return;
    scheduled = true;
    // Batch bursts of React re-renders into one pass per frame.
    // Translated text no longer matches an English key, so our own
    // mutations cannot loop: the next pass simply finds nothing to do.
    requestAnimationFrame(() => {
        scheduled = false;
        if (observer) translateAll();
    });
}

export default definePlugin({
    name: "VencordZhCN",
    description: "将 Vencord 设置界面、右键菜单、悬停提示、弹窗和通知汉化为简体中文（内置词典，插件名保留英文方便搜索）",
    searchTerms: ["汉化", "中文", "Chinese", "zh-CN", "localisation", "localization"],
    tags: ["Appearance", "Utility"],
    authors: [{ name: "VencordZhCN contributors", id: 0n }],
    settings,

    start() {
        // Drop auto-translate caches: v1/v2 contain mistranslated plugin
        // and directory names (e.g. Checkra) that must not linger.
        try {
            localStorage.removeItem("vencordZhCN-auto-cache-v1");
            localStorage.removeItem("vencordZhCN-auto-cache-v2");
        } catch { /* best-effort */ }
        autoCache.clear();
        translateAll();
        observer = new MutationObserver(schedule);
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ["placeholder", "title", "aria-label"]
        });
    },

    stop() {
        observer?.disconnect();
        observer = null;
        scheduled = false;
    }
});
