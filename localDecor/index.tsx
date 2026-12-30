/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026 Checkra
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";
import { React, UserStore } from "@webpack/common";

// 性能说明（旧版卡顿根因）：旧版 MutationObserver 一触发就全页扫描所有 img、
// 逐个 getBoundingClientRect 强制布局，还先删光再重加全部叠加层——
// 删/加本身又触发 observer，形成自激循环。新版：只处理新增节点、防抖合并、
// WeakSet 标记已处理、忽略自己插入的节点、尺寸用百分比不读布局。

const KEYS = {
    decor: "LocalDecor_image",
    banner: "LocalDecor_banner",
    frame: "LocalDecor_frame",
    nameplate: "LocalDecor_nameplate"
} as const;
type Kind = keyof typeof KEYS;

const images: Record<Kind, string | null> = { decor: null, banner: null, frame: null, nameplate: null };

const OVERLAY = "vc-local-decor-overlay";
const FRAME_OVERLAY = "vc-local-decor-frame";
const NAMEPLATE = "vc-local-decor-nameplate";

let observer: MutationObserver | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const queue = new Set<Element>();
let processedAvatars = new WeakSet<Element>();
let processedBanners = new WeakSet<Element>();
let processedFrames = new WeakSet<Element>();
let processedNames = new WeakSet<Element>();
const bannerOriginals = new Map<HTMLElement, string>();

function me() { return UserStore.getCurrentUser(); }
function isOwnAvatar(img: HTMLImageElement) {
    const u = me();
    return !!u && (img.src || "").includes(`/avatars/${u.id}/`);
}
function containsOwnAvatar(root: Element) {
    const u = me();
    return !!u && !!root.querySelector(`img[src*="/avatars/${u.id}/"]`);
}

function addDecor(img: HTMLImageElement) {
    if (!settings.store.showLocal || !images.decor || processedAvatars.has(img)) return;
    if (!isOwnAvatar(img)) return;
    processedAvatars.add(img);
    const parent = img.parentElement;
    if (!parent || parent.querySelector(":scope > ." + OVERLAY)) return;
    if (getComputedStyle(parent).position === "static") parent.style.position = "relative";
    const scale = settings.store.scale;
    const offset = (100 - scale) / 2;
    const overlay = document.createElement("img");
    overlay.className = OVERLAY;
    overlay.src = images.decor;
    overlay.style.cssText = `position:absolute;width:${scale}%;height:${scale}%;left:${offset}%;top:${offset}%;pointer-events:none;z-index:2;object-fit:contain`;
    parent.appendChild(overlay);
}

function applyBanner(el: HTMLElement) {
    if (!settings.store.showBanner || !images.banner || processedBanners.has(el)) return;
    // 只认自己资料卡：往上找资料容器，里面必须有自己头像
    let scope: Element | null = el;
    for (let i = 0; i < 6 && scope; i++) {
        if (containsOwnAvatar(scope)) break;
        scope = scope.parentElement;
    }
    if (!scope || !containsOwnAvatar(scope)) return;
    processedBanners.add(el);
    if (!bannerOriginals.has(el)) bannerOriginals.set(el, el.style.cssText);
    el.style.backgroundImage = `url(${images.banner})`;
    el.style.backgroundSize = "cover";
    el.style.backgroundPosition = "center";
}

function applyFrame(card: HTMLElement) {
    if (!settings.store.showFrame || !images.frame || processedFrames.has(card)) return;
    if (!containsOwnAvatar(card)) return;
    processedFrames.add(card);
    if (card.querySelector(":scope > ." + FRAME_OVERLAY)) return;
    if (getComputedStyle(card).position === "static") card.style.position = "relative";
    const overlay = document.createElement("img");
    overlay.className = FRAME_OVERLAY;
    overlay.src = images.frame;
    overlay.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5;object-fit:fill";
    card.appendChild(overlay);
}

function applyNameplate(nameEl: HTMLElement) {
    if (!settings.store.showNameplate || !images.nameplate || processedNames.has(nameEl)) return;
    const u = me();
    if (!u) return;
    const text = (nameEl.textContent || "").trim();
    // 只认自己的名字：显示名或用户名精确相等，且附近有自己头像或在左下角用户区
    const names = [u.username, (u as any).globalName].filter(Boolean);
    if (!names.includes(text)) return;
    let scope: Element | null = nameEl;
    let own = false;
    for (let i = 0; i < 5 && scope; i++) {
        if (containsOwnAvatar(scope)) { own = true; break; }
        scope = scope.parentElement;
    }
    if (!own) return;
    processedNames.add(nameEl);
    if (nameEl.querySelector("." + NAMEPLATE)) return;
    const img = document.createElement("img");
    img.className = NAMEPLATE;
    img.src = images.nameplate;
    img.style.cssText = "height:1.2em;width:auto;vertical-align:middle;margin-left:4px;pointer-events:none;object-fit:contain";
    nameEl.appendChild(img);
}

const BANNER_SEL = '[class*="banner_"],[class*="banner-"],[class*="profileBanner"]';
const CARD_SEL = '[class*="userProfileModal"],[class*="userPopout"],[class*="profileCard"],[class*="accountProfileCard"],[class*="userPanel"]';
const NAME_SEL = '[class*="username"],[class*="nameTag"],[class*="displayName"],[class*="title"]';

function process(root: Element) {
    if (root instanceof HTMLImageElement) addDecor(root);
    root.querySelectorAll?.("img").forEach(img => addDecor(img as HTMLImageElement));
    if (root.matches?.(BANNER_SEL)) applyBanner(root as HTMLElement);
    root.querySelectorAll?.(BANNER_SEL).forEach(el => applyBanner(el as HTMLElement));
    if (root.matches?.(CARD_SEL)) applyFrame(root as HTMLElement);
    root.querySelectorAll?.(CARD_SEL).forEach(el => applyFrame(el as HTMLElement));
    if (root.matches?.(NAME_SEL)) applyNameplate(root as HTMLElement);
    root.querySelectorAll?.(NAME_SEL).forEach(el => applyNameplate(el as HTMLElement));
}

function flush() {
    timer = null;
    const nodes = [...queue];
    queue.clear();
    for (const n of nodes) if (n.isConnected) process(n);
}

function schedule(node: Element) {
    queue.add(node);
    if (timer) return;
    timer = setTimeout(flush, 250);
}

function cleanup() {
    document.querySelectorAll(`.${OVERLAY},.${FRAME_OVERLAY},.${NAMEPLATE}`).forEach(el => el.remove());
    bannerOriginals.forEach((css, el) => { el.style.cssText = css; });
    bannerOriginals.clear();
}

function refreshAll() {
    cleanup();
    processedAvatars = new WeakSet(); processedBanners = new WeakSet();
    processedFrames = new WeakSet(); processedNames = new WeakSet();
    process(document.body);
}

async function loadAll() {
    for (const k of Object.keys(KEYS) as Kind[])
        images[k] = (await DataStore.get<string>(KEYS[k])) || null;
    process(document.body);
}

function makePicker(kind: Kind, label: string, hint: string) {
    return function Picker() {
        const [has, setHas] = React.useState(!!images[kind]);
        const [msg, setMsg] = React.useState("");
        return (
            <div>
                <div style={{ marginBottom: 8 }}>{label}：{hint}只在你自己电脑上显示，别人看不到，不限文件大小。</div>
                <input type="file" accept="image/apng,image/png,image/webp,image/gif,image/jpeg"
                    onChange={e => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = async () => {
                            images[kind] = reader.result as string;
                            await DataStore.set(KEYS[kind], images[kind]);
                            setHas(true); setMsg("已保存，本地显示中");
                            refreshAll();
                        };
                        reader.readAsDataURL(file);
                    }} />
                {has && <button style={{ marginLeft: 8 }} onClick={async () => {
                    images[kind] = null;
                    await DataStore.del(KEYS[kind]);
                    setHas(false); setMsg("已清除");
                    refreshAll();
                }}>清除</button>}
                {msg && <div style={{ marginTop: 8 }}>{msg}</div>}
                {images[kind] && <img src={images[kind]!} style={{ maxWidth: 160, maxHeight: 96, marginTop: 8, display: "block" }} />}
            </div>
        );
    };
}

const settings = definePluginSettings({
    showLocal: { type: OptionType.BOOLEAN, description: "本地显示头像装饰（只叠自己头像，只自己可见）", default: true, onChange: () => refreshAll() },
    scale: { type: OptionType.SLIDER, description: "头像装饰大小（相对头像百分比）", markers: [80, 100, 110, 120, 130, 150], default: 120, stickToMarkers: false, onChange: () => refreshAll() },
    picker: { type: OptionType.COMPONENT, component: makePicker("decor", "头像装饰", "选本地 APNG/PNG/WebP 图片叠在自己头像上。") },
    showBanner: { type: OptionType.BOOLEAN, description: "本地显示横幅图片（自己资料卡横幅处，只自己可见）", default: true, onChange: () => refreshAll() },
    bannerPicker: { type: OptionType.COMPONENT, component: makePicker("banner", "本地横幅", "选本地图片显示在自己资料卡横幅处。") },
    showFrame: { type: OptionType.BOOLEAN, description: "本地显示资料边框（自己资料卡外框，只自己可见）", default: true, onChange: () => refreshAll() },
    framePicker: { type: OptionType.COMPONENT, component: makePicker("frame", "本地资料边框", "选本地边框图叠加在自己资料卡外框。") },
    showNameplate: { type: OptionType.BOOLEAN, description: "本地显示铭牌（自己名字旁，只自己可见）", default: true, onChange: () => refreshAll() },
    nameplatePicker: { type: OptionType.COMPONENT, component: makePicker("nameplate", "本地铭牌", "选本地铭牌图显示在自己名字旁。") }
});

export default definePlugin({
    name: "LocalDecor",
    description: "本地头像装饰/横幅/资料边框/铭牌：选本地图片只叠在自己头像、资料卡和名字旁，只自己可见，不提交审核",
    authors: [{ name: "Checkra", id: 0n }],
    settings,
    start() {
        loadAll();
        observer = new MutationObserver(mutations => {
            for (const m of mutations) {
                m.addedNodes.forEach(n => {
                    if (!(n instanceof Element)) return;
                    if (n.classList.contains(OVERLAY) || n.classList.contains(FRAME_OVERLAY) || n.classList.contains(NAMEPLATE)) return;
                    schedule(n);
                });
            }
        });
        observer.observe(document.body, { childList: true, subtree: true });
    },
    stop() {
        observer?.disconnect();
        observer = null;
        if (timer) clearTimeout(timer);
        queue.clear();
        cleanup();
    }
});
