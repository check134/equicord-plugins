/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { IpcMainInvokeEvent } from "electron";

// 在主进程发请求，绕开渲染进程的 CORS 限制
// （很多中转站不返回 Access-Control-Allow-Origin，浏览器里 fetch 会被拦）
export async function makeAiRequest(_: IpcMainInvokeEvent, endpoint: string, apiKey: string, payload: string) {
    let url: URL;
    try {
        url = new URL(endpoint);
    } catch {
        return { status: -2, data: "Endpoint 地址格式不对，请检查设置" };
    }
    if (url.protocol !== "https:" && url.protocol !== "http:")
        return { status: -2, data: "Endpoint 只支持 http/https 地址" };

    try {
        const res = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${apiKey}`
            },
            body: payload
        });

        const data = await res.text();
        return { status: res.status, data };
    } catch (e) {
        return { status: -1, data: String(e) };
    }
}
