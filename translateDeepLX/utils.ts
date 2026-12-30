/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2023 Vendicated and contributors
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

import { classNameFactory } from "@utils/css";
import { onlyOnce } from "@utils/onlyOnce";
import { PluginNative } from "@utils/types";
import { showToast } from "@webpack/common";

import { DeeplLanguages, deeplLanguageToGoogleLanguage, GoogleLanguages, KagiLanguages } from "./languages";
import { resetLanguageDefaults, settings } from "./settings";

export const cl = classNameFactory("vc-trans-");

const Native = VencordNative.pluginHelpers.TranslateDeepLX as PluginNative<typeof import("./native")>;

interface GoogleData {
    translation: string;
    sourceLanguage: string;
}

interface DeeplData {
    translations: {
        detected_source_language: string;
        text: string;
    }[];
}

interface DeeplxData {
    code?: number;
    data?: string;
    source_lang?: string;
    message?: string;
}

interface KagiData {
    translation: string;
    detected_language: {
        label: string;
    };
}

export interface TranslationValue {
    sourceLanguage: string;
    text: string;
}

export const getLanguages = () => {
    if (IS_WEB) {
        return GoogleLanguages;
    }
    switch (settings.store.service) {
        case "google":
            return GoogleLanguages;
        case "kagi":
            return KagiLanguages;
        default:
            return DeeplLanguages;
    }
};

export async function translate(kind: "received" | "sent", text: string): Promise<TranslationValue> {
    const translate = IS_WEB ? googleTranslate : (() => {
        switch (settings.store.service) {
            case "google":
                return googleTranslate;
            case "deeplx":
                return deeplxTranslate;
            case "kagi":
                return kagiTranslate;
            default:
                return deeplTranslate;
        }
    })();

    try {
        return await translate(
            text,
            settings.store[`${kind}Input`],
            settings.store[`${kind}Output`]
        );
    } catch (e) {
        // 只给简短中文提示，绝不把接口返回的整页 HTML 抛给用户/控制台
        const raw = typeof e === "string" ? e : "";
        const userMessage = raw && raw.length <= 120 && !/[<>]/.test(raw)
            ? raw
            : "翻译失败，请稍后再试。";

        showToast({ text: userMessage, variant: "critical" });

        throw new Error(userMessage);
    }
}

async function googleTranslate(text: string, sourceLang: string, targetLang: string): Promise<TranslationValue> {
    const url = "https://translate-pa.googleapis.com/v1/translate?" + new URLSearchParams({
        "params.client": "gtx",
        "dataTypes": "TRANSLATION",
        "key": "AIzaSyDLEeFI5OtFBwYBIoK_jj5m32rZK5CkCXA", // some google API key
        "query.sourceLanguage": sourceLang,
        "query.targetLanguage": targetLang,
        "query.text": text,
    });

    const res = await fetch(url);
    if (!res.ok)
        throw `Google 翻译失败（${res.status}），请稍后再试`;

    const { sourceLanguage, translation }: GoogleData = await res.json();

    return {
        sourceLanguage: GoogleLanguages[sourceLanguage] ?? sourceLanguage,
        text: translation
    };
}

function fallbackToGoogle(text: string, sourceLang: string, targetLang: string): Promise<TranslationValue> {
    return googleTranslate(
        text,
        deeplLanguageToGoogleLanguage(sourceLang),
        deeplLanguageToGoogleLanguage(targetLang)
    );
}

const showDeeplApiQuotaToast = onlyOnce(
    () => showToast({ text: "DeepL API 额度用完了，已切回 Google 翻译", variant: "critical" })
);

async function deeplTranslate(text: string, sourceLang: string, targetLang: string): Promise<TranslationValue> {
    if (!settings.store.deeplApiKey) {
        showToast({ text: "还没填 DeepL API Key，已切回 Google 翻译", variant: "critical" });

        settings.store.service = "google";
        resetLanguageDefaults();

        return fallbackToGoogle(text, sourceLang, targetLang);
    }

    // CORS jumpscare
    const { status, data } = await Native.makeDeeplTranslateRequest(
        settings.store.service === "deepl-pro",
        settings.store.deeplApiKey,
        JSON.stringify({
            text: [text],
            target_lang: targetLang,
            source_lang: sourceLang.split("-")[0]
        })
    );

    switch (status) {
        case 200:
            break;
        case -1:
            throw "连不上 DeepL API，请检查网络";
        case 403:
            throw "DeepL API Key 无效或版本不对";
        case 456:
            showDeeplApiQuotaToast();
            return fallbackToGoogle(text, sourceLang, targetLang);
        default:
            throw `DeepL 翻译失败（${status}），请稍后再试`;
    }

    const { translations }: DeeplData = JSON.parse(data);
    const src = translations[0].detected_source_language;

    return {
        sourceLanguage: DeeplLanguages[src] ?? src,
        text: translations[0].text
    };
}

async function kagiTranslate(text: string, sourceLang: string, targetLang: string): Promise<TranslationValue> {
    const { status, data } = await Native.makeKagiTranslateRequest(
        settings.store.kagiSession, text, sourceLang, targetLang
    );

    switch (status) {
        case 200:
            break;
        case 401:
            throw "Kagi 会话令牌无效或已过期";
        default:
            throw `Kagi 翻译失败（${status}），请稍后再试`;
    }

    const { detected_language, translation }: KagiData = data;

    return {
        sourceLanguage: detected_language.label,
        text: translation
    };
}

function toDeeplxLanguage(language: string): string {
    switch (language) {
        case "":
        case "auto":
            return "auto";
        case "zh-hans":
        case "zh-hant":
        case "zh-cn":
        case "zh-tw":
        case "zh_cn":
        case "zh_tw":
            return "ZH";
        default:
            return language.toUpperCase();
    }
}

const showDeeplxFallbackToast = onlyOnce(
    (reason: string) => showToast({ text: `DeepLX ${reason}，已自动切 Google 翻译`, variant: "critical" })
);

async function deeplxTranslate(text: string, sourceLang: string, targetLang: string): Promise<TranslationValue> {
    const key = settings.store.deeplxApiKey.trim();
    if (!key) {
        showToast({ text: "还没填 DeepLX Key，已切回 Google 翻译", variant: "critical" });

        settings.store.service = "google";
        resetLanguageDefaults();

        return fallbackToGoogle(text, sourceLang, targetLang);
    }

    // DeepLX 任何失败（524 超时、连不上、Key 无效、限流、返回异常）
    // 都自动 fallback Google，只弹简短中文提示，不抛接口返回的 HTML。
    // 不改 service 设置：DeepLX 恢复后下次仍优先用它。
    let reason: string;
    try {
        const { status, data } = await Native.makeDeeplxTranslateRequest(
            key,
            text,
            toDeeplxLanguage(sourceLang),
            toDeeplxLanguage(targetLang)
        );

        if (status === 200) {
            let parsed: DeeplxData | null = null;
            try { parsed = JSON.parse(data); } catch { /* 非 JSON，按失败处理 */ }
            if (parsed?.data) {
                const src = (parsed.source_lang ?? "").toLowerCase();
                return {
                    sourceLanguage: DeeplLanguages[src] ?? parsed.source_lang ?? sourceLang,
                    text: parsed.data
                };
            }
            reason = "没返回译文";
        } else if (status === -1) {
            reason = "连不上（网络超时）";
        } else if (status === 401 || status === 403) {
            reason = "Key 无效";
        } else if (status === 429) {
            reason = "请求太频繁";
        } else if (status === 524 || status === 502 || status === 503 || status === 504) {
            reason = `服务超时（${status}）`;
        } else {
            reason = `翻译失败（${status}）`;
        }
    } catch {
        reason = "请求出错";
    }

    showDeeplxFallbackToast(reason);
    return fallbackToGoogle(text, sourceLang, targetLang);
}
