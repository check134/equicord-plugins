/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { IpcMainInvokeEvent } from "electron";

export async function makeDeeplTranslateRequest(_: IpcMainInvokeEvent, pro: boolean, apiKey: string, payload: string) {
    const url = pro
        ? "https://api.deepl.com/v2/translate"
        : "https://api-free.deepl.com/v2/translate";

    try {
        const res = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `DeepL-Auth-Key ${apiKey}`
            },
            body: payload
        });

        const data = await res.text();
        return { status: res.status, data };
    } catch (e) {
        return { status: -1, data: String(e) };
    }
}

export async function makeKagiTranslateRequest(_: IpcMainInvokeEvent, token: string, text: string, sourceLang: string, targetLang: string) {
    const url = "https://translate.kagi.com/api/translate";

    try {
        const res = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Cookie": `kagi_session=${token}`
            },
            body: JSON.stringify({
                text,
                from: sourceLang,
                to: targetLang,
                model: "standard"
            }),
        });

        const data = await res.json();
        return { status: res.status, data };
    } catch (e) {
        return { status: -1, data: String(e) };
    }
}

export async function makeDeeplxTranslateRequest(_: IpcMainInvokeEvent, apiKey: string, text: string, sourceLang: string, targetLang: string) {
    // 只填 Key；如果用户误粘了完整地址，也能把 Key 提取出来
    let key = apiKey.trim();
    const urlMatch = key.match(/^https:\/\/api\.deeplx\.org\/([^/\s]+)\/translate\/?$/);
    if (urlMatch) key = urlMatch[1];

    if (!/^[A-Za-z0-9._~-]{1,200}$/.test(key))
        return { status: 401, data: "invalid key format" };

    try {
        const res = await fetch(`https://api.deeplx.org/${encodeURIComponent(key)}/translate`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                text,
                source_lang: sourceLang,
                target_lang: targetLang
            }),
            // DeepLX 挂了别等 Cloudflare 524（约 100 秒），15 秒超时就 fallback
            signal: AbortSignal.timeout(15000)
        });

        const data = await res.text();
        return { status: res.status, data };
    } catch (e) {
        return { status: -1, data: String(e) };
    }
}
