/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026 VencordZhCN contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

import { IpcMainInvokeEvent } from "electron";

/**
 * Auto-translate fallback for UI strings missing from the dictionary.
 * Uses DeepLX when the user provided a key, otherwise Google's free
 * translate endpoint. Runs in the main process to avoid Discord CSP.
 */
export async function autoTranslate(_: IpcMainInvokeEvent, text: string, deeplxKey: string): Promise<string | null> {
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > 500) return null;

    let key = (deeplxKey ?? "").trim();
    const urlMatch = key.match(/^https:\/\/api\.deeplx\.org\/([^/\s]+)\/translate\/?$/);
    if (urlMatch) key = urlMatch[1];

    try {
        if (key && /^[A-Za-z0-9._~-]{1,200}$/.test(key)) {
            const res = await fetch(`https://api.deeplx.org/${encodeURIComponent(key)}/translate`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text: trimmed, source_lang: "auto", target_lang: "ZH" })
            });
            if (res.ok) {
                const data = await res.json().catch(() => null);
                if (data && typeof data.data === "string" && data.data.trim()) return data.data.trim();
            }
        }

        const url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q="
            + encodeURIComponent(trimmed);
        const res = await fetch(url);
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        if (Array.isArray(data) && Array.isArray(data[0])) {
            const joined = data[0].map((part: unknown) => Array.isArray(part) ? String(part[0] ?? "") : "").join("").trim();
            if (joined) return joined;
        }
        return null;
    } catch {
        return null;
    }
}
