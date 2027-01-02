#!/usr/bin/env node
/*
 * Offline smoke test for the plugin's lookup() without Discord/Electron.
 * Bundles vencordZhCN/index.ts with esbuild and replaces Vencord runtime
 * imports with tiny stubs. Also checks the auto-translate default stays off.
 *
 * Usage: node tools/verify-runtime.mjs [path/to/Equicord]
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(process.argv[2] || join(scriptDir, "..", "..", "Equicord"));
const require = createRequire(join(srcRoot, "package.json"));
const esbuild = require("esbuild");
const entry = join(scriptDir, "..", "vencordZhCN", "index.ts");
const source = readFileSync(entry, "utf8");
const settings = { translatePluginDescriptions: true, translateSidebar: true, translateContextMenus: true, autoTranslateMissingV2: false };
const stubs = {
    "@api/PluginManager": "export const plugins = {};",
    "@api/Settings": "export const definePluginSettings = (def) => ({ store: globalThis.__zhcnTestSettings, def });",
    "@utils/types": "export default function definePlugin(p) { return p; } export const OptionType = { BOOLEAN: 0, STRING: 1 };",
};
const result = await esbuild.build({
    stdin: {
        contents: source + "\nexport { lookup, settings as zhcnSettings };",
        resolveDir: dirname(entry),
        loader: "ts",
        sourcefile: "vencordZhCN.index.ts",
    },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    target: "node22",
    logLevel: "silent",
    plugins: [{
        name: "vencord-stubs",
        setup(build) {
            build.onResolve({ filter: /^@api\/|^@utils\/types$/ }, args => ({ path: args.path, namespace: "stub" }));
            build.onLoad({ filter: /.*/, namespace: "stub" }, args => ({ contents: stubs[args.path], loader: "js" }));
            build.onResolve({ filter: /^\.\/native$/ }, args => ({ path: args.path, namespace: "native" }));
            build.onLoad({ filter: /.*/, namespace: "native" }, () => ({ contents: "export async function autoTranslate() { return null; }", loader: "js" }));
        },
    }],
});
const exported = {};
const sandbox = {
    exports: exported,
    module: { exports: exported },
    require,
    globalThis: null,
    VencordNative: { pluginHelpers: {} },
    requestAnimationFrame: () => {},
};
sandbox.globalThis = sandbox;
sandbox.__zhcnTestSettings = settings;
sandbox.globalThis.__zhcnTestSettings = settings;
vm.runInNewContext(result.outputFiles[0].text, sandbox, { filename: "vencordZhCN.bundle.cjs" });
const { lookup, zhcnSettings } = sandbox.module.exports;

let failures = 0;
function check(condition, label) {
    if (!condition) { failures++; console.error("FAIL", label); }
}

const exact = [
    ["Translation provider", "翻译服务"],
    ["Copy Role Data", "复制身份组数据"],
    ["Set Online", "设为在线"],
    ["Open Logs For Channel", "查看频道日志"],
    ["Current assigned to variant 3", undefined],
    ["Currently assigned to variant 3", "当前分配到变体 3"],
];
for (const [input, expected] of exact) {
    const got = lookup(input);
    check(got === expected, `${JSON.stringify(input)} → ${JSON.stringify(got)} (expected ${JSON.stringify(expected)})`);
}

const dynamic = [
    ["1,234 members in voice", "1,234 人在语音中"],
    ["Messages loaded in 42ms (just now)", "消息加载耗时 42ms（just now）"],
    ["Found 2 commits from repository", "在仓库中找到 2 个提交"],
    ["• 3 new settings", "• 3 项新设置"],
    ["Repository check: abc1234 → def5678", "仓库检查：abc1234 → def5678"],
    ["Enrollment in Sample Quest failed due to rate limits.", "报名任务「Sample」失败，原因是触发速率限制。"],
    ["Quest Automation Unlocked.", "任务自动化已解锁。"],
    ["Copy Decoded Content 2", "复制解码内容 2"],
    ["Successfully blocked user", "已成功屏蔽该用户"],
    ["Muted 1234 servers in My Folder", "在「My Folder」中已静音 1234 个服务器"],
    ["There are 7 updates available. Click the button above to download and install.", "有 7 个可用更新。点击上方按钮下载并安装。"],
    ["You're running the latest version of Equicord.", "你正在运行最新版 Equicord。"],
    ["Open Song in Spotify", "在 Spotify 中打开歌曲"],
    ["TIdal Track Menu", "TIdal Track 菜单"],
];
for (const [input, expected] of dynamic) {
    const got = lookup(input);
    if (expected === null) continue;
    check(got === expected, `${JSON.stringify(input)} → ${JSON.stringify(got)} (expected ${JSON.stringify(expected)})`);
}

check(zhcnSettings.store.autoTranslateMissingV2 === false, "autoTranslateMissingV2 default must remain false");
check(lookup("hello everyone") === undefined, "ordinary chat English must not be translated");
check(lookup("Plugins") === "插件", "known UI word should translate");

console.log(`runtime smoke: ${failures === 0 ? "PASS" : "FAIL"} (${failures} failures; autoTranslateMissingV2=${zhcnSettings.store.autoTranslateMissingV2})`);
process.exit(failures ? 1 : 0);
