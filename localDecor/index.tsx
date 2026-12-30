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
import { React, RestAPI, UserStore } from "@webpack/common";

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

const decorOverlays = new WeakMap<HTMLImageElement, HTMLImageElement>();
const decorRetries = new WeakMap<HTMLImageElement, number>();

function addDecor(img: HTMLImageElement) {
    if (!settings.store.showLocal || !images.decor || processedAvatars.has(img)) return;
    if (!isOwnAvatar(img)) return;
    const parent = img.parentElement;
    if (!parent) return;
    const existing = decorOverlays.get(img);
    if (existing?.isConnected) { processedAvatars.add(img); return; }
    // 头像还没布局（尺寸为 0）时先不标记，稍后重试，避免算出错误位置
    const w = img.offsetWidth, h = img.offsetHeight;
    if (!w || !h) {
        const n = (decorRetries.get(img) || 0) + 1;
        if (n <= 10) { decorRetries.set(img, n); setTimeout(() => addDecor(img), 300); }
        return;
    }
    processedAvatars.add(img);
    if (getComputedStyle(parent).position === "static") parent.style.position = "relative";
    // 关键修复：消息区头像的父元素是整条消息容器（宽高远大于头像），
    // 旧版用百分比相对父元素定位，头像框被撑成消息大小、飘到右侧。
    // 改为按头像本身的实际位置/尺寸算像素坐标，相对父元素绝对定位居中套住头像。
    const scale = settings.store.scale / 100;
    const ow = w * scale, oh = h * scale;
    const imgRect = img.getBoundingClientRect();
    const parentRect = parent.getBoundingClientRect();
    const left = imgRect.left - parentRect.left - parent.clientLeft + parent.scrollLeft - (ow - w) / 2;
    const top = imgRect.top - parentRect.top - parent.clientTop + parent.scrollTop - (oh - h) / 2;
    const overlay = document.createElement("img");
    overlay.className = OVERLAY;
    overlay.src = images.decor;
    overlay.style.cssText = `position:absolute;left:${left}px;top:${top}px;width:${ow}px;height:${oh}px;max-width:none;max-height:none;margin:0;padding:0;display:block;pointer-events:none;z-index:2;object-fit:contain`;
    decorOverlays.set(img, overlay);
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
    injectProfilePanel();
    injectModalButtons();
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


// ===== Discord 商店预设库 =====
// 运行时用客户端自己的登录态拉商店分类（头像装饰/资料特效/铭牌/资料边框/横幅图），
// 素材都是 Discord 公开 CDN 图片地址，点选后只存地址、本地叠加显示，不购买不装备。
export interface Preset { name: string; url: string; }
const presetCache = new Map<Kind, Preset[]>();
let presetLoading: Promise<void> | null = null;

function normUrl(u: any): string | null {
    if (!u || typeof u !== "string") return null;
    if (u.startsWith("http")) return u;
    if (u.startsWith("/")) return "https://cdn.discordapp.com" + u;
    return null;
}

function collectPresets(data: any, out: Record<Kind, Map<string, Preset>>) {
    const seen = new WeakSet<object>();
    const walk = (node: any, productName?: string) => {
        if (!node || typeof node !== "object" || seen.has(node)) return;
        seen.add(node);
        const name = node.name || node.title || node.label || productName;
        // 横幅类素材：分类/商品的背景图
        for (const key of ["mobile_bg_url", "pdp_bg_url", "catalog_banner_animated_url", "hero_banner_animated_url", "featured_block_url"]) {
            const url = normUrl(node[key]);
            if (url && name) out.banner.set(url, { name: String(name), url });
        }
        const pa = node.preview_assets;
        if (pa) {
            const bg = normUrl(pa.bg_animated || pa.bg_static);
            if (bg && name) out.banner.set(bg, { name: String(name), url: bg });
        }
        if (Array.isArray(node.items)) {
            for (const item of node.items) {
                if (!item || typeof item !== "object") continue;
                const iname = String(item.title || item.label || name || "商店预设");
                const assets = item.assets || {};
                if (item.type === 0) { // 头像装饰
                    const url = normUrl(assets.animated_image_url || assets.static_image_url)
                        || (item.asset ? `https://cdn.discordapp.com/avatar-decoration-presets/${item.asset}.png?size=240&passthrough=true` : null);
                    if (url) out.decor.set(url, { name: iname, url });
                } else if (item.type === 1) { // 资料特效 -> 边框叠加
                    const url = normUrl(item.thumbnailPreviewSrc || item.reducedMotionSrc || item.staticFrameSrc || assets.animated_image_url || assets.static_image_url);
                    if (url) out.frame.set(url, { name: iname, url });
                } else if (item.type === 2) { // 铭牌
                    const url = normUrl(assets.animated_image_url || assets.static_image_url)
                        || (item.asset ? `https://cdn.discordapp.com/assets/collectibles/${String(item.asset).replace(/\/$/, "")}/static.png` : null);
                    if (url) out.nameplate.set(url, { name: iname, url });
                } else if (item.type === 3) { // 资料边框
                    const fg = pa && normUrl(pa.fg_animated || pa.fg_static);
                    const url = fg || normUrl(assets.animated_image_url || assets.static_image_url);
                    if (url) out.frame.set(url, { name: iname, url });
                }
            }
        }
        for (const v of Object.values(node)) {
            if (Array.isArray(v)) v.forEach(x => walk(x, name));
            else if (v && typeof v === "object") walk(v, name);
        }
    };
    walk(data);
}

async function loadPresets(): Promise<void> {
    if (presetCache.size) return;
    if (presetLoading) return presetLoading;
    presetLoading = (async () => {
        const out: Record<Kind, Map<string, Preset>> = { decor: new Map(), banner: new Map(), frame: new Map(), nameplate: new Map() };
        const tabs = ["avatar-decorations", "profile-effects", "nameplates", "profile-frames", "catalog", "home"];
        for (const tab of tabs) {
            try {
                const { body } = await RestAPI.get({ url: "/collectibles-shop", query: { tab, include_bundles: true, variants_return_style: 1 } });
                collectPresets(body, out);
            } catch { /* 单个分类失败不影响其他 */ }
        }
        if (!out.decor.size) { // 兜底旧接口
            try {
                const { body } = await RestAPI.get({ url: "/collectibles-categories", query: { include_bundles: true, variants_return_style: 1 } });
                collectPresets(body, out);
            } catch { }
        }
        (Object.keys(out) as Kind[]).forEach(k => presetCache.set(k, [...out[k].values()]));
    })();
    try { await presetLoading; } finally { presetLoading = null; }
}

async function applyPreset(kind: Kind, preset: Preset) {
    images[kind] = preset.url;
    await DataStore.set(KEYS[kind], preset.url);
    refreshAll();
}

const KIND_LABEL: Record<Kind, string> = { decor: "头像装饰", banner: "横幅", frame: "资料边框/特效", nameplate: "铭牌" };

function PresetGrid({ kind }: { kind: Kind; }) {
    const [list, setList] = React.useState<Preset[] | null>(presetCache.get(kind) || null);
    const [err, setErr] = React.useState("");
    const [picked, setPicked] = React.useState("");
    React.useEffect(() => {
        if (list) return;
        loadPresets().then(() => {
            const l = presetCache.get(kind) || [];
            setList(l);
            if (!l.length) setErr("没拉到商店预设，检查网络后重开设置再试");
        }).catch(() => setErr("拉商店预设失败"));
    }, []);
    if (!list) return <div>正在拉 Discord 商店{KIND_LABEL[kind]}预设…</div>;
    if (err) return <div>{err}</div>;
    return (
        <div>
            <div style={{ marginBottom: 6 }}>商店预设（{list.length} 个，点选本地显示，不购买）：{picked}</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,72px)", gap: 8, maxHeight: 320, overflowY: "auto" }}>
                {list.map(pr => (
                    <button key={pr.url} title={pr.name} onClick={async () => { await applyPreset(kind, pr); setPicked("已用：" + pr.name); }}
                        style={{ background: "rgba(255,255,255,.06)", border: images[kind] === pr.url ? "2px solid #5865f2" : "1px solid rgba(255,255,255,.12)", borderRadius: 8, padding: 4, cursor: "pointer" }}>
                        <img src={pr.url} loading="lazy" style={{ width: "100%", height: 56, objectFit: "contain" }} />
                        <div style={{ fontSize: 10, color: "#ccc", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{pr.name}</div>
                    </button>
                ))}
            </div>
        </div>
    );
}

// ===== 个人资料编辑页注入 =====
const PROFILE_PANEL = "vc-local-decor-profile-panel";
function injectProfilePanel() {
    if (document.getElementById(PROFILE_PANEL)) return;
    // 找“主要个人资料”编辑区：标题文字匹配，往上找滚动容器
    const heads = document.querySelectorAll("h1,h2,h3,div,span");
    let anchor: Element | null = null;
    for (const el of heads) {
        const t = (el.textContent || "").trim();
        if ((t === "主要个人资料" || t === "Edit Profile" || t === "个人资料") && el.children.length === 0) { anchor = el; break; }
    }
    if (!anchor) return;
    let scope: Element | null = anchor;
    for (let i = 0; i < 8 && scope; i++) {
        if (scope.querySelector("input,textarea") || (scope.textContent || "").includes("横幅")) break;
        scope = scope.parentElement;
    }
    const host = (scope as HTMLElement) || anchor.parentElement;
    if (!host) return;
    const panel = document.createElement("div");
    panel.id = PROFILE_PANEL;
    panel.style.cssText = "margin:16px 0;padding:12px;border:1px solid rgba(255,255,255,.15);border-radius:12px;background:rgba(255,255,255,.04)";
    panel.innerHTML = `<div style="font-weight:700;margin-bottom:4px">本地装饰（LocalDecor）</div>
        <div style="font-size:12px;opacity:.8;margin-bottom:8px">商店预设点选本地显示，只自己可见，不购买不审核。自定义图片在插件齿轮设置里选。</div>`;
    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
    (Object.keys(KIND_LABEL) as Kind[]).forEach(kind => {
        const btn = document.createElement("button");
        btn.textContent = "选" + KIND_LABEL[kind] + "预设";
        btn.style.cssText = "background:#5865f2;color:#fff;border:0;border-radius:8px;padding:6px 12px;cursor:pointer";
        btn.onclick = () => openPresetModal(kind);
        row.appendChild(btn);
    });
    panel.appendChild(row);
    host.appendChild(panel);
}

function openPresetModal(kind: Kind) {
    document.getElementById("vc-local-decor-modal")?.remove();
    const modal = document.createElement("div");
    modal.id = "vc-local-decor-modal";
    modal.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center";
    const box = document.createElement("div");
    box.style.cssText = "background:#2b2d31;color:#fff;border-radius:12px;padding:16px;width:min(760px,92vw);max-height:86vh;overflow:auto";
    box.innerHTML = `<div style="font-weight:700;margin-bottom:8px">Discord 商店${KIND_LABEL[kind]}预设（点选本地显示）</div><div class="vc-ld-body">正在拉商店预设…</div>`;
    const close = document.createElement("button");
    close.textContent = "关闭";
    close.style.cssText = "margin-top:12px;background:#4e5058;color:#fff;border:0;border-radius:8px;padding:6px 16px;cursor:pointer";
    close.onclick = () => modal.remove();
    box.appendChild(close);
    modal.appendChild(box);
    modal.onclick = e => { if (e.target === modal) modal.remove(); };
    document.body.appendChild(modal);
    loadPresets().then(() => {
        const list = presetCache.get(kind) || [];
        const body = box.querySelector(".vc-ld-body") as HTMLElement;
        if (!list.length) { body.textContent = "没拉到商店预设，检查网络后重试"; return; }
        body.innerHTML = "";
        const grid = document.createElement("div");
        grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,88px);gap:8px";
        for (const pr of list) {
            const b = document.createElement("button");
            b.title = pr.name;
            b.style.cssText = "background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:8px;padding:4px;cursor:pointer;color:#ccc";
            b.innerHTML = `<img loading="lazy" style="width:100%;height:64px;object-fit:contain"><div style="font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></div>`;
            (b.querySelector("img") as HTMLImageElement).src = pr.url;
            (b.querySelector("div") as HTMLElement).textContent = pr.name;
            b.onclick = async () => { await applyPreset(kind, pr); modal.remove(); };
            grid.appendChild(b);
        }
        body.appendChild(grid);
    }).catch(() => {
        const body = box.querySelector(".vc-ld-body") as HTMLElement;
        if (body) body.textContent = "拉商店预设失败";
    });
}


// ===== 更改装饰弹窗注入「本地显示」 =====
// 用户在 Discord 官方弹窗（更改头像装饰/铭牌/边框）里选中商店款，
// 点底部「本地显示」直接把选中款本地套上，不购买。
const MODAL_BTN = "vc-local-decor-modal-btn";
let lastClickedImg = "";
let lastClickedName = "";
function trackModalClick(e: Event) {
    const t = e.target as Element;
    const img = t.closest("button,[role=button],[role=option],[role=radio]")?.querySelector("img") || (t instanceof HTMLImageElement ? t : null);
    if (img && !(img.src || "").includes("/avatars/")) lastClickedImg = img.src;
    const label = t.closest("button,[role=button]")?.getAttribute("aria-label") || (t as HTMLElement).title;
    if (label) lastClickedName = label;
}
function modalKind(modal: Element): Kind | null {
    const t = modal.textContent || "";
    if (/更改头像装饰|Avatar Decoration/.test(t)) return "decor";
    if (/更改铭牌|Nameplate/.test(t)) return "nameplate";
    if (/边框|特效|Profile Effect|Frame/.test(t)) return "frame";
    if (/横幅|Banner/.test(t)) return "banner";
    return null;
}
function selectedName(modal: Element): string {
    // 描述框：「<名字> 前往商店购买和收集该物品。」
    for (const el of modal.querySelectorAll("div,span,p")) {
        const t = (el.textContent || "").trim();
        const m = t.match(/^(.{1,40}?)\s*前往商店购买/);
        if (m && el.children.length <= 2) return m[1].trim();
    }
    return lastClickedName;
}
function selectedImg(modal: Element): string {
    const sels = '[aria-checked="true"] img,[aria-selected="true"] img,[class*="selected"] img,[class*="Selected"] img';
    for (const img of modal.querySelectorAll(sels)) {
        const src = (img as HTMLImageElement).src || "";
        if (src && !src.includes("/avatars/")) return src;
    }
    if (lastClickedImg) return lastClickedImg;
    // 兜底：弹窗里第一张商店素材图
    for (const img of modal.querySelectorAll("img")) {
        const src = (img as HTMLImageElement).src || "";
        if (/collectibles|avatar-decoration|nameplate/.test(src)) return src;
    }
    return "";
}
async function applyFromModal(modal: Element, btn: HTMLButtonElement) {
    const kind = modalKind(modal);
    if (!kind) return;
    btn.disabled = true; btn.textContent = "正在套上…";
    const name = selectedName(modal);
    let url = "";
    try {
        await loadPresets();
        const list = presetCache.get(kind) || [];
        const hit = list.find(pr => name && (pr.name === name || pr.name.includes(name) || name.includes(pr.name)));
        if (hit) url = hit.url;
    } catch { }
    if (!url) url = selectedImg(modal);
    if (!url) { btn.disabled = false; btn.textContent = "先选中一款再点本地显示"; return; }
    // 商店预览图常带小尺寸参数，放大取高清
    url = url.replace(/([?&]size=)\d+/, "$1512");
    images[kind] = url;
    await DataStore.set(KEYS[kind], url);
    refreshAll();
    btn.textContent = "已本地显示 ✓";
    setTimeout(() => {
        const cancel = [...modal.querySelectorAll("button")].find(b => (b.textContent || "").trim() === "取消");
        cancel?.click();
    }, 600);
}
function injectModalButtons() {
    for (const btn of document.querySelectorAll("button")) {
        const t = (btn.textContent || "").trim();
        if (t !== "前往商店" && t !== "应用") continue;
        const footer = btn.parentElement;
        if (!footer || footer.querySelector("." + MODAL_BTN)) continue;
        let modal: Element | null = btn;
        for (let i = 0; i < 8 && modal; i++) { if (modalKind(modal)) break; modal = modal.parentElement; }
        if (!modal || !modalKind(modal)) continue;
        const local = document.createElement("button");
        local.className = MODAL_BTN;
        local.textContent = "本地显示";
        local.title = "把选中的商店款本地套上，只自己可见，不购买";
        local.style.cssText = "background:#248046;color:#fff;border:0;border-radius:8px;padding:8px 18px;cursor:pointer;font-weight:600;margin-right:8px";
        const m = modal;
        local.onclick = () => applyFromModal(m, local);
        footer.insertBefore(local, btn);
    }
}

const settings = definePluginSettings({
    showLocal: { type: OptionType.BOOLEAN, description: "本地显示头像装饰（只叠自己头像，只自己可见）", default: true, onChange: () => refreshAll() },
    scale: { type: OptionType.SLIDER, description: "头像装饰大小（相对头像百分比）", markers: [80, 100, 110, 120, 130, 150], default: 120, stickToMarkers: false, onChange: () => refreshAll() },
    picker: { type: OptionType.COMPONENT, component: makePicker("decor", "头像装饰", "选本地 APNG/PNG/WebP 图片叠在自己头像上。") },
    decorPresets: { type: OptionType.COMPONENT, component: () => <PresetGrid kind="decor" /> },
    showBanner: { type: OptionType.BOOLEAN, description: "本地显示横幅图片（自己资料卡横幅处，只自己可见）", default: true, onChange: () => refreshAll() },
    bannerPicker: { type: OptionType.COMPONENT, component: makePicker("banner", "本地横幅", "选本地图片显示在自己资料卡横幅处。") },
    bannerPresets: { type: OptionType.COMPONENT, component: () => <PresetGrid kind="banner" /> },
    showFrame: { type: OptionType.BOOLEAN, description: "本地显示资料边框（自己资料卡外框，只自己可见）", default: true, onChange: () => refreshAll() },
    framePicker: { type: OptionType.COMPONENT, component: makePicker("frame", "本地资料边框", "选本地边框图叠加在自己资料卡外框。") },
    framePresets: { type: OptionType.COMPONENT, component: () => <PresetGrid kind="frame" /> },
    showNameplate: { type: OptionType.BOOLEAN, description: "本地显示铭牌（自己名字旁，只自己可见）", default: true, onChange: () => refreshAll() },
    nameplatePicker: { type: OptionType.COMPONENT, component: makePicker("nameplate", "本地铭牌", "选本地铭牌图显示在自己名字旁。") },
    nameplatePresets: { type: OptionType.COMPONENT, component: () => <PresetGrid kind="nameplate" /> }
});

export default definePlugin({
    name: "LocalDecor",
    description: "本地头像装饰/横幅/资料边框/铭牌：官方更改弹窗点本地显示套商店款，个人资料页和齿轮里可选预设或本地图片，只自己可见，不购买不审核",
    authors: [{ name: "Checkra", id: 0n }],
    settings,
    start() {
        loadAll();
        document.addEventListener("click", trackModalClick, true);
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
        document.getElementById(PROFILE_PANEL)?.remove();
        document.getElementById("vc-local-decor-modal")?.remove();
        document.removeEventListener("click", trackModalClick, true);
        document.querySelectorAll("." + MODAL_BTN).forEach(el => el.remove());
        cleanup();
    }
});
