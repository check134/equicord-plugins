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

// 单板横幅版（2.0.0）：只做一件事——插件设置里上传一张横幅图，
// 本地显示在自己资料卡的横幅处。旧版的头像框/铭牌/资料边框/商店预设/
// 弹窗按钮全部去掉。性能：observer 只认横幅节点（class 里带 banner），
// 普通消息节点直接放行，不扫 img、不读布局、不重排。

const KEY = "LocalDecor_banner"; // 沿用旧版键，之前设过的横幅不用重传
const BANNER_SEL = '[class*="banner_"],[class*="banner-"],[class*="profileBanner"]';

let banner: string | null = null;
let observer: MutationObserver | null = null;
let processed = new WeakSet<Element>();
const originals = new Map<HTMLElement, string>();

function containsOwnAvatar(root: Element) {
    const u = UserStore.getCurrentUser();
    return !!u && !!root.querySelector(`img[src*="/avatars/${u.id}/"]`);
}

function applyBanner(el: HTMLElement) {
    if (!settings.store.showBanner || !banner || processed.has(el)) return;
    // 只认自己资料卡：往上找资料容器，里面必须有自己头像
    let scope: Element | null = el;
    for (let i = 0; i < 6 && scope; i++) {
        if (containsOwnAvatar(scope)) break;
        scope = scope.parentElement;
    }
    if (!scope || !containsOwnAvatar(scope)) return;
    processed.add(el);
    if (!originals.has(el)) originals.set(el, el.style.cssText);
    el.style.backgroundImage = `url(${banner})`;
    el.style.backgroundSize = "cover";
    el.style.backgroundPosition = "center";
}

function scan(root: Element) {
    if (root.matches?.(BANNER_SEL)) applyBanner(root as HTMLElement);
    root.querySelectorAll?.(BANNER_SEL).forEach(el => applyBanner(el as HTMLElement));
}

function cleanup() {
    originals.forEach((css, el) => { el.style.cssText = css; });
    originals.clear();
}

function refresh() {
    cleanup();
    processed = new WeakSet();
    scan(document.body);
}

function BannerPicker() {
    const [has, setHas] = React.useState(!!banner);
    const [msg, setMsg] = React.useState("");
    return (
        <div>
            <div style={{ marginBottom: 8 }}>横幅图片：选本地图片显示在自己资料卡横幅处，只自己可见，别人看不到，不限文件大小。建议宽图（如 960×384）。</div>
            <input type="file" accept="image/apng,image/png,image/webp,image/gif,image/jpeg"
                onChange={e => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = async () => {
                        banner = reader.result as string;
                        await DataStore.set(KEY, banner);
                        setHas(true); setMsg("已保存，本地显示中");
                        refresh();
                    };
                    reader.readAsDataURL(file);
                }} />
            {has && <button style={{ marginLeft: 8 }} onClick={async () => {
                banner = null;
                await DataStore.del(KEY);
                setHas(false); setMsg("已清除");
                refresh();
            }}>清除</button>}
            {msg && <div style={{ marginTop: 8 }}>{msg}</div>}
            {banner && <img src={banner} style={{ maxWidth: 320, maxHeight: 128, marginTop: 8, display: "block", borderRadius: 8 }} />}
        </div>
    );
}

const settings = definePluginSettings({
    showBanner: { type: OptionType.BOOLEAN, description: "本地显示横幅图片（自己资料卡横幅处，只自己可见）", default: true, onChange: () => refresh() },
    bannerPicker: { type: OptionType.COMPONENT, component: BannerPicker }
});

export default definePlugin({
    name: "LocalDecor",
    description: "单板横幅：插件设置里上传一张横幅图，本地显示在自己资料卡横幅处，只自己可见。轻量版，不带头像框/铭牌/边框/商店预设",
    authors: [{ name: "Checkra", id: 0n }],
    settings,
    async start() {
        banner = (await DataStore.get<string>(KEY)) || null;
        scan(document.body);
        observer = new MutationObserver(mutations => {
            if (!banner || !settings.store.showBanner) return;
            for (const m of mutations) {
                m.addedNodes.forEach(n => {
                    if (!(n instanceof Element)) return;
                    // 快速放行：节点自身和子孙里没有 banner class 就不处理
                    const cls = typeof n.className === "string" ? n.className : "";
                    if (!cls.includes("banner") && !n.querySelector?.(BANNER_SEL)) return;
                    scan(n);
                });
            }
        });
        observer.observe(document.body, { childList: true, subtree: true });
    },
    stop() {
        observer?.disconnect();
        observer = null;
        cleanup();
    }
});
