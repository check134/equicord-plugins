/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

export const settings = definePluginSettings({
    apiKey: {
        type: OptionType.STRING,
        displayName: "API Key",
        description: "你中转站的 API 密钥。",
        default: "",
        placeholder: "在这里填你的 API Key",
        componentProps: {
            type: "password"
        }
    },
    model: {
        type: OptionType.STRING,
        displayName: "模型",
        description: "要使用的 AI 模型，填中转站模型列表里真有的名字，一字不差。",
        default: "google/gemini-3-flash-preview",
        placeholder: "例如 gpt-6.1-sol、google/gemini-3-flash-preview"
    },
    systemPrompt: {
        type: OptionType.STRING,
        displayName: "系统提示词",
        description: "AI 的系统提示词。占位符：{current_user}、{current_time}",
        default: "你是一个乐于助人的助手，帮用户回答问题和解决问题。始终用简体中文回复，简洁直接，先给结论再给理由，不确定的事明说不确定，不要编造。\n当前用户：{current_user}\n当前时间：{current_time}",
        placeholder: "输入系统提示词",
        multiline: true
    },
    maxTokens: {
        type: OptionType.NUMBER,
        displayName: "最大 Token 数",
        description: "回复中的最大 token 数。",
        default: 500
    },
    endpoint: {
        type: OptionType.STRING,
        displayName: "Endpoint（接口地址）",
        description: "OpenAI 兼容接口地址。请求走主进程，不受 CORS 跨域限制，中转站也能用。",
        default: "https://openrouter.ai/api/v1/chat/completions",
        placeholder: "例如 https://mengxiapi.com/v1/chat/completions"
    },
    context: {
        type: OptionType.NUMBER,
        displayName: "上下文条数",
        description: "作为上下文包含的先前消息数量，0 表示不看前文。",
        default: 0
    },
    passMessageAuthorName: {
        type: OptionType.BOOLEAN,
        displayName: "附带作者名",
        description: "将消息传递给 AI 时，在消息内容前加上作者名称。这有助于 AI 区分对话中的不同用户。",
        default: true
    },
    treatSelfAsAssistant: {
        type: OptionType.BOOLEAN,
        displayName: "把自己当助手",
        description: "启用后，你自己的消息在上下文中会被视为助手消息。这会导致某些模型开始生成同人小说。",
        default: false
    },
    mode: {
        type: OptionType.SELECT,
        displayName: "回答方式",
        description: "AI 的回答怎么处理？",
        options: [
            { label: "自动回复", value: "autoreply" },
            { label: "填进聊天栏", value: "chatbar", default: true },
            { label: "机器人消息（Clyde）", value: "bot" }
        ]
    },
    supportImages: {
        type: OptionType.BOOLEAN,
        displayName: "支持图片",
        description: "把消息里的图片也传给 AI 看（如果有）。不是所有模型都支持。",
        default: true
    },
    sendImagesAsBase64: {
        type: OptionType.BOOLEAN,
        displayName: "图片转 Base64 发送",
        description: "把图片转成 base64 再发给 AI。",
        default: false
    }
});
