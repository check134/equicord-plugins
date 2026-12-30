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

import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";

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
    "[class*=\"vc-notification-log\"]"
].join(", ");

// Never touch code editors, inputs or plugin/author names.
const SKIP_SELECTOR = "script, style, textarea, input, code, pre, [contenteditable=\"true\"], [class*=\"monaco\"], .vc-addon-name, .vc-addon-author, .vc-author-modal-name";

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
    [/^(\d+) themes? installed \((\d+) local, (\d+) online\) · (\d+) enabled$/, "已安装 $1 个主题（本地 $2 个，在线 $3 个）· 已启用 $4 个"]
];

/** Collapse whitespace and unify quotes so JSX line breaks still match. */
function normalize(text: string): string {
    return text.replace(/\s+/g, " ").replace(/[‘’]/g, "'").replace(/[“”]/g, "\"").trim();
}

function lookup(raw: string): string | undefined {
    const text = normalize(raw);
    if (!text) return undefined;
    const exact = uiTranslations[text]
        ?? (settings.store.translatePluginDescriptions ? pluginDescriptionTranslations[text] : undefined);
    if (exact) return exact;
    for (const [pattern, replacement] of PATTERNS) {
        if (pattern.test(text)) return text.replace(pattern, replacement);
    }
    return undefined;
}

function translateTextNode(node: Text) {
    const raw = node.nodeValue;
    if (!raw) return;
    if (!raw.trim()) return;
    const translated = lookup(raw);
    if (!translated || translated === normalize(raw)) return;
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

function translateTree(root: ParentNode) {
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
    for (const node of nodes) translateTextNode(node);
    translateAttributes(root);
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
        if (DIALOG_MARKERS.some(marker => text.includes(marker))) translateTree(dialog);
    }
}

function translateAll() {
    for (const root of document.querySelectorAll(SCOPE_SELECTOR)) translateTree(root);
    translateDialogs();
    translateSidebar();
}

function isRelevant(records: MutationRecord[]): boolean {
    // Ignore the constant churn of the chat area: only react when a
    // Vencord settings surface, a dialog, or the settings sidebar changes.
    for (const record of records) {
        const target = record.target instanceof Element ? record.target : record.target.parentElement;
        if (target?.closest(SCOPE_SELECTOR) || target?.closest("[role=\"dialog\"]")) return true;
        for (const added of record.addedNodes) {
            if (!(added instanceof Element)) continue;
            if (added.matches(SCOPE_SELECTOR) || added.querySelector(SCOPE_SELECTOR)) return true;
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
    description: "将 Vencord 设置界面汉化为简体中文（插件名保留英文，方便搜索）",
    searchTerms: ["汉化", "中文", "Chinese", "zh-CN", "localisation", "localization"],
    tags: ["Appearance", "Utility"],
    authors: [{ name: "VencordZhCN contributors", id: 0n }],
    settings,

    start() {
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
