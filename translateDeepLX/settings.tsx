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

import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { OptionType } from "@utils/types";

import { openTranslateModal } from "./TranslateModal";

export const settings = definePluginSettings({
    receivedInput: {
        type: OptionType.STRING,
        description: "收到的消息从哪种语言翻译",
        default: "auto",
        hidden: true
    },
    receivedOutput: {
        type: OptionType.STRING,
        description: "收到的消息翻译成哪种语言",
        default: "zh-CN",
        hidden: true
    },
    sentInput: {
        type: OptionType.STRING,
        description: "你发的消息从哪种语言翻译",
        default: "auto",
        hidden: true
    },
    sentOutput: {
        type: OptionType.STRING,
        description: "你发的消息翻译成哪种语言",
        default: "en",
        hidden: true
    },
    service: {
        type: OptionType.SELECT,
        description: IS_WEB ? "翻译服务（网页版不可用）" : "翻译服务",
        hidden: IS_WEB,
        options: [
            { label: "Google 翻译", value: "google", default: true },
            { label: "DeepLX（免费）- 需要填写 Key", value: "deeplx" },
            { label: "DeepL 免费版 - 需要填写 Key", value: "deepl" },
            { label: "DeepL 专业版 - 需要填写 Key", value: "deepl-pro" },
            { label: "Kagi 翻译 - 需要填写 Key", value: "kagi" }
        ] as const,
        onChange: resetLanguageDefaults
    },
    deeplxApiKey: {
        type: OptionType.STRING,
        displayName: "DeepLX Key",
        description: "只填 Key，不要填完整地址。Key 在 connect.linux.do 登录后获取，插件会自动拼成 https://api.deeplx.org/<Key>/translate",
        default: ""
    },
    deeplApiKey: {
        type: OptionType.STRING,
        displayName: "DeepL API Key",
        description: "你的 DeepL API Key（在 deepl.com/your-account 获取）",
        default: ""
    },
    kagiSession: {
        type: OptionType.STRING,
        description: "你的 Kagi 会话令牌（在 kagi.com/settings?p=user_details 获取）",
        default: ""
    },
    autoTranslate: {
        type: OptionType.BOOLEAN,
        description: "发送前自动翻译你的消息。也可以 Shift+点击或右键翻译按钮来开关",
        default: false
    },
    showAutoTranslateTooltip: {
        type: OptionType.BOOLEAN,
        description: "消息被自动翻译时，在聊天栏按钮上显示提示",
        default: true
    },
    manageTranslateSettings: {
        type: OptionType.COMPONENT,
        component: () => (
            <Button onClick={openTranslateModal}>
                自定义翻译语言和自动翻译
            </Button>
        )
    }
}, {
    deeplxApiKey: {
        hidden() { return this.store.service !== "deeplx"; }
    },
    deeplApiKey: {
        hidden() { return this.store.service !== "deepl" && this.store.service !== "deepl-pro"; }
    },
    kagiSession: {
        hidden() { return this.store.service !== "kagi"; }
    }
}).withPrivateSettings<{
    dismissedAutoTranslateAlert?: boolean;
}>();

export function resetLanguageDefaults() {
    // 收到的消息默认译成简体中文；发出的消息默认译成英文
    if (IS_WEB || settings.store.service === "google") {
        settings.store.receivedInput = "auto";
        settings.store.receivedOutput = "zh-CN";
        settings.store.sentInput = "auto";
        settings.store.sentOutput = "en";
    } else if (settings.store.service === "kagi") {
        settings.store.receivedInput = "auto";
        settings.store.receivedOutput = "zh_cn";
        settings.store.sentInput = "auto";
        settings.store.sentOutput = "en";
    } else {
        // DeepL / DeepLX 的语言码用 zh-hans 表示简体中文
        settings.store.receivedInput = "";
        settings.store.receivedOutput = "zh-hans";
        settings.store.sentInput = "";
        settings.store.sentOutput = "en-us";
    }
}
