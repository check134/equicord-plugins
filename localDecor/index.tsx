/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026 Checkra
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

import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";
import { React, UserStore } from "@webpack/common";

const STORE_KEY = "LocalDecor_image";
const OVERLAY_CLASS = "vc-local-decor-overlay";

let imageData: string | null = null;
let observer: MutationObserver | null = null;
let rafPending = false;

async function loadImage() {
    imageData = (await DataStore.get<string>(STORE_KEY)) || null;
    refresh();
}

function removeOverlays() {
    document.querySelectorAll("." + OVERLAY_CLASS).forEach(el => el.remove());
}

function refresh() {
    removeOverlays();
    if (!settings.store.showLocal || !imageData) return;
    const me = UserStore.getCurrentUser();
    if (!me) return;
    const scale = settings.store.scale / 100;
    document.querySelectorAll<HTMLImageElement>("img").forEach(img => {
        const src = img.src || "";
        // 只叠自己头像：消息头像、成员列表、左下角用户区都是 /avatars/<自己的id>/
        if (!src.includes(`/avatars/${me.id}/`)) return;
        const parent = img.parentElement;
        if (!parent || parent.querySelector("." + OVERLAY_CLASS)) return;
        const rect = img.getBoundingClientRect();
        if (rect.width < 16) return;
        if (getComputedStyle(parent).position === "static") parent.style.position = "relative";
        const overlay = document.createElement("img");
        overlay.className = OVERLAY_CLASS;
        overlay.src = imageData!;
        const size = rect.width * scale;
        const offset = (size - rect.width) / 2;
        overlay.style.cssText = [
            "position:absolute",
            `width:${size}px`,
            `height:${size}px`,
            `left:${img.offsetLeft - offset}px`,
            `top:${img.offsetTop - offset}px`,
            "pointer-events:none",
            "z-index:2",
            "object-fit:contain"
        ].join(";");
        parent.appendChild(overlay);
    });
}

function scheduleRefresh() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
        rafPending = false;
        refresh();
    });
}

function Picker() {
    const [has, setHas] = React.useState(!!imageData);
    const [msg, setMsg] = React.useState("");
    return (
        <div>
            <div style={{ marginBottom: 8 }}>
                选一张本地 APNG / PNG / WebP 图片作为头像装饰，只在你自己电脑上显示，
                不提交审核，别人看不到。动态 APNG 会动。
            </div>
            <input
                type="file"
                accept="image/apng,image/png,image/webp,image/gif"
                onChange={e => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 8 * 1024 * 1024) { setMsg("图片太大了，换一张 8MB 以内的"); return; }
                    const reader = new FileReader();
                    reader.onload = async () => {
                        imageData = reader.result as string;
                        await DataStore.set(STORE_KEY, imageData);
                        setHas(true);
                        setMsg("已保存，本地显示中");
                        refresh();
                    };
                    reader.readAsDataURL(file);
                }}
            />
            {has && (
                <button
                    style={{ marginLeft: 8 }}
                    onClick={async () => {
                        imageData = null;
                        await DataStore.del(STORE_KEY);
                        setHas(false);
                        setMsg("已清除");
                        refresh();
                    }}
                >
                    清除装饰
                </button>
            )}
            {msg && <div style={{ marginTop: 8 }}>{msg}</div>}
            {imageData && <img src={imageData} style={{ width: 96, height: 96, marginTop: 8 }} />}
        </div>
    );
}

const settings = definePluginSettings({
    showLocal: {
        type: OptionType.BOOLEAN,
        description: "本地显示头像装饰（只自己可见，不提交审核）",
        default: true,
        onChange: () => refresh()
    },
    scale: {
        type: OptionType.SLIDER,
        description: "装饰大小（相对头像的百分比，120 左右和官方装饰差不多）",
        markers: [80, 100, 110, 120, 130, 150],
        default: 120,
        stickToMarkers: false,
        onChange: () => refresh()
    },
    picker: {
        type: OptionType.COMPONENT,
        component: Picker
    }
});

export default definePlugin({
    name: "LocalDecor",
    description: "本地头像装饰：选本地 APNG/PNG/WebP 图片叠在自己头像上，只自己可见，不提交审核",
    authors: [{ name: "Checkra", id: 0n }],
    settings,
    start() {
        loadImage();
        observer = new MutationObserver(scheduleRefresh);
        observer.observe(document.body, { childList: true, subtree: true });
    },
    stop() {
        observer?.disconnect();
        observer = null;
        removeOverlays();
    }
});
