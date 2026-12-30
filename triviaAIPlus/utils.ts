/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { sendBotMessage } from "@api/Commands";
import { insertTextIntoChatInputBox, sendMessage } from "@utils/discord";
import { Logger } from "@utils/Logger";
import { PluginNative } from "@utils/types";
import { Message } from "@vencord/discord-types";
import { MessageStore, showToast, UserStore } from "@webpack/common";

import { settings } from "./settings";

const logger = new Logger("TriviaAIPlus");

const Native = VencordNative.pluginHelpers.TriviaAIPlus as PluginNative<typeof import("./native")>;

type TextPart = {
    type: "text";
    text: string;
};

type ImagePart = {
    type: "image_url";
    image_url: {
        url: string;
        detail?: "auto" | "high" | "low";
    };
};

export type ContentPayload = string | (TextPart | ImagePart)[];

export type ApiMessage = {
    role: "user" | "assistant";
    content: ContentPayload;
};

export async function getPayload(message: Message): Promise<ApiMessage[] | null> {
    const prevMessages = getPreviousMessages(message, settings.store.context);
    const allMessages = [...prevMessages, message];

    const currentUserId = UserStore.getCurrentUser().id;

    const payload: ApiMessage[] = [];

    for (const msg of allMessages) {
        const parsed = parseMessageContent(msg);
        if (!parsed) continue;

        const isOwn = msg.author?.id === currentUserId;
        const isTargetMessage = msg.id === message.id;
        const role = (isOwn && !isTargetMessage && settings.store.treatSelfAsAssistant) ? "assistant" : "user";

        let content = parsed;

        if (!isOwn && settings.store.passMessageAuthorName) {
            const username = msg.author?.username ?? "Unknown";
            const prefix = `${username}: `;

            if (typeof parsed === "string") {
                content = prefix + parsed;
            } else if (Array.isArray(parsed)) {
                content = [...parsed];
                const firstTextIdx = content.findIndex(p => p.type === "text");

                if (firstTextIdx !== -1) {
                    content[firstTextIdx] = {
                        type: "text",
                        text: prefix + (content[firstTextIdx] as TextPart).text
                    };
                } else {
                    content.unshift({
                        type: "text",
                        text: prefix
                    });
                }
            }
        }

        payload.push({ role, content });
    }

    if (payload.length === 0) return null;

    if (!settings.store.sendImagesAsBase64) return payload;

    return Promise.all(payload.map(async msg => {
        if (typeof msg.content === "string") return msg;

        const content = await Promise.all(msg.content.map(part => part.type === "image_url" ? toBase64Image(part) : part));

        return { ...msg, content: content.filter(part => part !== null) };
    }));
}

export function getPreviousMessages(message: Message, count: number): Message[] {
    const allMessages: Message[] = MessageStore.getMessages(message.channel_id)._array;
    const idx = allMessages.findIndex(m => m.id === message.id);
    if (idx <= 0 || count === 0) return [];
    return allMessages.slice(Math.max(0, idx - count), idx);
}

export function parseMessageContent(message: Message): ContentPayload | null {
    const textParts: string[] = [];

    if (message.content && message.content.trim().length > 0) {
        textParts.push(message.content);
    }

    message.embeds.forEach(embed => {
        const embedBuffer: string[] = [];

        const parts = [
            embed.provider?.name ? `> ${embed.provider.name}` : null,
            embed.author?.name ? `**${embed.author.name}**` : null,
            embed.rawTitle ? `## ${embed.rawTitle}` : null,
            embed.rawDescription ?? null,
            ...(embed.fields?.map(f => (f.rawName && f.rawValue) ? `**${f.rawName}**: ${f.rawValue}` : null) ?? []),
            embed.footer?.text ? `_${embed.footer.text}_` : null,
        ];

        parts.forEach(p => {
            if (p) embedBuffer.push(p);
        });

        if (embedBuffer.length > 0) textParts.push(embedBuffer.join("\n"));
    });

    const combinedText = textParts.join("\n\n");

    if (!settings.store.supportImages) {
        return combinedText || null;
    }

    const imageUrls = new Set<string>();

    message.attachments
        .filter(att => att.content_type?.startsWith("image/"))
        .forEach(att => imageUrls.add(att.proxy_url ?? att.url));

    message.embeds.forEach(embed => {
        const potentialUrls = [
            embed.image?.proxyURL ?? embed.image?.url,
            embed.thumbnail?.proxyURL ?? embed.thumbnail?.url,
            ...(embed.images?.map(img => img.proxyURL ?? img.url) ?? [])
        ];

        potentialUrls.forEach(url => {
            if (url) imageUrls.add(url);
        });
    });

    if (imageUrls.size === 0) {
        return combinedText || null;
    }

    const payload: (TextPart | ImagePart)[] = [];

    if (combinedText.length > 0) {
        payload.push({
            type: "text",
            text: combinedText
        });
    }

    imageUrls.forEach(url => {
        payload.push({
            type: "image_url",
            image_url: { url }
        });
    });

    return payload;
}

async function toBase64Image(part: ImagePart): Promise<ImagePart | null> {
    try {
        const req = await fetch(part.image_url.url);
        if (!req.ok) return null;

        let binary = "";
        const bytes = new Uint8Array(await req.arrayBuffer());
        for (let i = 0; i < bytes.length; i += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        }

        return {
            type: "image_url",
            image_url: { url: `data:${req.headers.get("content-type") ?? "image/png"};base64,${btoa(binary)}` }
        };
    } catch (e) {
        logger.warn("failed to convert image to base64", e);
        return null;
    }
}

export async function handleResponse(message: Message, response: string): Promise<string> {
    switch (settings.store.mode) {
        case "autoreply":
            sendMessage(
                message.channel_id,
                { content: response },
                true,
                { messageReference: { channel_id: message.channel_id, message_id: message.id } }
            );
            break;
        case "chatbar":
            insertTextIntoChatInputBox(response);
            break;
        case "bot":
            sendBotMessage(message.channel_id, { content: response });
            break;
    }

    return response;
}

function getSystemPrompt() {
    const currentUser = UserStore.getCurrentUser();
    const currentTime = new Date().toString();

    return settings.store.systemPrompt
        .replace(/{current_user}/g, currentUser?.username ?? "未知用户")
        .replace(/{current_time}/g, currentTime);
}

export async function getResponse(payload: ApiMessage[]): Promise<string> {
    if (!settings.store.apiKey || !settings.store.endpoint || !settings.store.model) {
        showToast({ text: "TriviaAIPlus：API 设置不完整，先去插件设置填 Key、模型和 Endpoint。", variant: "critical" });
        return "";
    }

    try {
        // 走主进程发请求，绕开渲染进程的 CORS 限制
        const { status, data: rawBody } = await Native.makeAiRequest(
            settings.store.endpoint,
            settings.store.apiKey,
            JSON.stringify({
                model: settings.store.model,
                messages: [
                    {
                        role: "system",
                        content: getSystemPrompt()
                    },
                    ...payload
                ],
                max_tokens: settings.store.maxTokens,
            })
        );

        if (status === -2) {
            showToast({ text: `TriviaAIPlus：${rawBody}`, variant: "critical" });
            return "";
        }
        if (status === -1) {
            logger.error("AI 请求连不上", rawBody);
            showToast({ text: "TriviaAIPlus：连不上 AI 接口，检查 Endpoint 地址和网络。", variant: "critical" });
            return "";
        }

        const data: { error?: { message?: string; }, choices?: { message: { content: string; }; }[]; } = (() => {
            try { return JSON.parse(rawBody); }
            catch { return {}; }
        })();

        if (status < 200 || status >= 300 || data.error) {
            const errorMsg = data.error?.message ?? rawBody ?? `状态码 ${status}`;
            logger.error(`API 报错: ${errorMsg}`);
            showToast({ text: `TriviaAIPlus：${errorMsg}`, variant: "critical" });
            return "";
        }

        const response = data.choices?.[0]?.message?.content;
        if (!response?.trim()) {
            logger.warn("AI 没有返回内容");
            showToast({ text: "TriviaAIPlus：AI 没有返回内容，换个模型试试。", variant: "critical" });
            return "";
        }

        return response;
    } catch (e) {
        logger.error("获取 AI 回复失败", e);
        showToast({ text: "TriviaAIPlus：获取 AI 回复失败。", variant: "critical" });
        return "";
    }
}
