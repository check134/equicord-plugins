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

const SIDEBAR_LABELS = [
    "Vencord Settings",
    "Equicord Settings",
    "Changelog",
    "Plugins",
    "Themes",
    "Updater",
    "Cloud",
    "Backup & Restore",
    "Patch Helper"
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
    [/^(.+) \(click to disable\)$/, "$1（点击关闭）"]
];

/** Collapse whitespace and unify quotes so JSX line breaks still match. */
function normalize(text: string): string {
    return text.replace(/\s+/g, " ").replace(/[‘’]/g, "'").replace(/[“”]/g, "\"").trim();
}

function isPluginName(text: string): boolean {
    try { return text in plugins; } catch { return false; }
}

function lookup(raw: string, uiOnly = false): string | undefined {
    const text = normalize(raw);
    if (!text) return undefined;
    // Plugin names stay English for search, even on exact dictionary hits.
    if (isPluginName(text)) return undefined;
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

function translateTextNode(node: Text, uiOnly = false, allowAuto = false) {
    const raw = node.nodeValue;
    if (!raw) return;
    if (!raw.trim()) return;
    const translated = lookup(raw, uiOnly);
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
        if (trimmed && SIDEBAR_LABELS.includes(trimmed)) translateTextNode(textNode);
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
        if (trimmed && PANEL_TITLES.includes(trimmed)) translateTextNode(textNode);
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
