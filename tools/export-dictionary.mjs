#!/usr/bin/env node
/*
 * export-dictionary.mjs — 自动导出 Vencord/Equicord 源码里全部用户可见英文，
 * 与现有汉化词典比对，列出还没翻译的。
 *
 * 用法：
 *   node tools/export-dictionary.mjs [源码目录] [--dict 词典路径] [--out 输出目录]
 *   源码目录默认：环境变量 VENCORD_SRC，或本仓库上一级的 ../Equicord，再退到 ../Vencord。
 *   词典默认：../vencordZhCN/translations.ts（相对本脚本）。
 *   输出默认：tools/output/（all-strings.json / untranslated.json / untranslated.md）。
 *
 * 提取规则（纯正则 + 简单解析，无第三方依赖，力所能及）：
 *   1. 对象字段：description / displayName / label / title / subtitle /
 *      header / placeholder 的字符串字面量（单引号、双引号、反引号均可）。
 *      - definePluginSettings(...) 块内的 description/displayName 记为「插件设置项」；
 *      - definePlugin({...}) 顶层的 description 记为「插件简介」；
 *      - 其余记为「界面字段」。
 *      name 字段不提取（插件名故意不译，保持可搜索）。
 *   2. JSX 属性：placeholder / title / aria-label / label 的字符串字面量。
 *   3. JSX 文本节点：>English text< 形式的英文短语。
 *   4. 常见提示调用的第一个字符串参数：showToast / showNotification。
 * 扫描范围：<源码>/src 下的 plugins、equicordplugins、components、utils、
 *   api、shared（.ts/.tsx，跳过 .d.ts 和 userplugins——那是咱们自己的插件）。
 *
 * 过滤规则（不算用户可见英文，直接丢弃）：
 *   - 不含至少两个连续英文字母；长度 < 3；
 *   - URL、文件路径、邮箱、颜色值（#fff）、纯符号/数字；
 *   - 代码标识符：camelCase / snake_case / kebab-case 单词、CSS 类名、
 *     全小写单词（多为内部键名）、全大写常量（多为枚举值）；
 *   - 含 ${} 插值的模板字符串（运行时拼接，词典匹配不上，单独计数报告）；
 *   - 含中文的字符串（已经是中文）。
 * 单个首字母大写的英文单词（如 Plugins、Themes）保留，多为界面标题。
 * 已知局限：设置项没写 displayName 时界面标题由键名自动生成，源码里没有
 * 英文原句，提取不到；动态拼接的句子也提取不到。这两类要靠实机截图补。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function argValue(flag, fallback) {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const positional = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--dict" && args[i - 1] !== "--out");

let srcRoot = positional[0] || process.env.VENCORD_SRC;
if (!srcRoot) {
    for (const cand of [join(scriptDir, "..", "..", "Equicord"), join(scriptDir, "..", "..", "Vencord")]) {
        if (existsSync(join(cand, "src"))) { srcRoot = cand; break; }
    }
}
if (!srcRoot || !existsSync(join(srcRoot, "src"))) {
    console.error("找不到源码目录。用法: node tools/export-dictionary.mjs <Equicord或Vencord源码目录>");
    process.exit(1);
}
srcRoot = resolve(srcRoot);
const dictPath = resolve(argValue("--dict", join(scriptDir, "..", "vencordZhCN", "translations.ts")));
const outDir = resolve(argValue("--out", join(scriptDir, "output")));

// ---------- 读现有词典 ----------
const dictKeys = new Set();
if (existsSync(dictPath)) {
    const dictSrc = readFileSync(dictPath, "utf8");
    for (const m of dictSrc.matchAll(/^\s*"((?:\\.|[^"\\])*)"\s*:/gm)) {
        try { dictKeys.add(JSON.parse(`"${m[1]}"`)); } catch { dictKeys.add(m[1]); }
    }
} else {
    console.error(`警告：词典不存在 ${dictPath}，全部按未译处理`);
}

// ---------- 过滤规则 ----------
let skippedTemplate = 0;
function isVisibleEnglish(raw) {
    const s = raw.trim();
    if (s.length < 3) return false;
    if (!/[A-Za-z]{2,}/.test(s)) return false;
    if (/[一-鿿]/.test(s)) return false;
    if (/^(https?:)?\/\//.test(s) || s.includes("://")) return false;
    if (/^[\w.+-]+@[\w-]+\.[\w.]+$/.test(s)) return false;
    if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return false;
    if (/^[\w.-]+\.(ts|tsx|js|jsx|css|json|png|jpg|gif|svg|md|html)$/i.test(s)) return false;
    if (/^[./~]/.test(s) && !s.includes(" ")) return false; // 路径
    if (!s.includes(" ")) {
        // 单个单词：只保留首字母大写、其余小写的界面词（如 Plugins）
        if (!/^[A-Z][a-z]+$/.test(s)) return false;
    }
    if (/&&|\|\||=>|===|!==|`|\$\{/.test(s)) return false; // 代码片段（JSX 文本误抓）
    if (/^[A-Z0-9_]+$/.test(s)) return false; // 全大写常量
    if (/^[\w-]+$/.test(s) && /[_-]/.test(s)) return false; // snake/kebab 标识符
    return true;
}

// ---------- 扫描 ----------
const SCAN_DIRS = ["plugins", "equicordplugins", "components", "utils", "api", "shared"];
function walk(dir, out = []) {
    if (!existsSync(dir)) return out;
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        const st = statSync(p);
        if (st.isDirectory()) walk(p, out);
        else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
    }
    return out;
}

/** 找某个调用/块在源码中的字符区间（简单括号配平，跳过字符串内容）。 */
function blockRanges(src, pattern) {
    const ranges = [];
    for (const m of src.matchAll(pattern)) {
        let i = m.index + m[0].length, depth = 1;
        while (i < src.length && depth > 0) {
            const c = src[i];
            if (c === '"' || c === "'" || c === "`") {
                const q = c; i++;
                while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; i++; }
            } else if (c === "(" || c === "{" || c === "[") depth++;
            else if (c === ")" || c === "}" || c === "]") depth--;
            i++;
        }
        ranges.push([m.index, i]);
    }
    return ranges;
}
const inRanges = (ranges, idx) => ranges.some(([a, b]) => idx >= a && idx < b);

function unescapeStr(s) {
    return s.replace(/\\(.)/g, (_, c) => ({ n: "\n", t: "\t", r: "\r" }[c] ?? c));
}

// key: 英文原文 -> { text, category, sources: Set<相对路径> }
const found = new Map();
function add(raw, category, relFile) {
    if (raw.includes("${")) { skippedTemplate++; return; }
    const text = unescapeStr(raw).trim().replace(/\s+/g, " ");
    if (!isVisibleEnglish(text)) return;
    const prev = found.get(text);
    if (prev) {
        prev.sources.add(relFile);
        // 分类优先级：插件简介 > 插件设置项 > 界面字段 > JSX 文本
        const rank = { "插件简介": 0, "插件设置项": 1, "界面字段": 2, "JSX文本": 3 };
        if (rank[category] < rank[prev.category]) prev.category = category;
    } else {
        found.set(text, { text, category, sources: new Set([relFile]) });
    }
}

const FIELD_RE = /\b(description|displayName|label|title|subtitle|header|placeholder)\s*:\s*(["'`])((?:\\.|(?!\2)[\s\S])*?)\2/g;
const JSX_ATTR_RE = /\b(placeholder|title|aria-label|label)\s*=\s*(["'])((?:\\.|(?!\2)[\s\S])*?)\2/g;
const JSX_TEXT_RE = />\s*([A-Za-z][^<>{}\n]{2,160}?)\s*</g;
const CALL_RE = /\b(?:showToast|showNotification)\s*\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*?)\1/g;

let fileCount = 0;
for (const dir of SCAN_DIRS) {
    for (const file of walk(join(srcRoot, "src", dir))) {
        fileCount++;
        const rel = relative(srcRoot, file).split(sep).join("/");
        const src = readFileSync(file, "utf8");
        const settingsRanges = blockRanges(src, /definePluginSettings\s*\(/g);
        const pluginRanges = blockRanges(src, /definePlugin\s*\(\s*\{/g);
        const inPluginDir = /^src\/(plugins|equicordplugins)\//.test(rel);

        for (const m of src.matchAll(FIELD_RE)) {
            const [, field, , value] = m;
            let category = "界面字段";
            if (inRanges(settingsRanges, m.index)) category = "插件设置项";
            else if (field === "description" && inPluginDir && inRanges(pluginRanges, m.index)) category = "插件简介";
            else if (inPluginDir && (field === "description" || field === "displayName")) category = "插件设置项";
            add(value, category, rel);
        }
        for (const m of src.matchAll(JSX_ATTR_RE)) add(m[3], "界面字段", rel);
        for (const m of src.matchAll(CALL_RE)) add(m[2], "界面字段", rel);
        if (file.endsWith(".tsx")) {
            for (const m of src.matchAll(JSX_TEXT_RE)) add(m[1], "JSX文本", rel);
        }
    }
}

// ---------- 比对与输出 ----------
const all = [...found.values()]
    .map(e => ({ text: e.text, category: e.category, sources: [...e.sources].sort(), translated: dictKeys.has(e.text) }))
    .sort((a, b) => a.text.localeCompare(b.text));
const untranslated = all.filter(e => !e.translated);

function groupOf(entry) {
    const s = entry.sources[0];
    const m = s.match(/^src\/(?:plugins|equicordplugins)\/([^/]+)/);
    if (m) return `插件 ${m[1]}`;
    const m2 = s.match(/^src\/([^/]+)/);
    return m2 ? `src/${m2[1]}` : "其他";
}

const byCategory = {};
for (const e of untranslated) byCategory[e.category] = (byCategory[e.category] || 0) + 1;

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "all-strings.json"), JSON.stringify(all, null, 2) + "\n");
writeFileSync(join(outDir, "untranslated.json"), JSON.stringify(untranslated, null, 2) + "\n");

const groups = new Map();
for (const e of untranslated) {
    const g = groupOf(e);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(e);
}
const sortedGroups = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);

let md = `# 未翻译英文清单\n\n`;
md += `- 源码目录：\`${srcRoot}\`\n- 扫描文件：${fileCount} 个\n`;
md += `- 提取到用户可见英文：${all.length} 条（去重后）\n`;
md += `- 词典已有：${all.length - untranslated.length} 条；未译：${untranslated.length} 条\n`;
md += `- 未译分布：${Object.entries(byCategory).map(([k, v]) => `${k} ${v}`).join("、") || "无"}\n`;
md += `- 含 \`\${}\` 插值的模板字符串跳过：${skippedTemplate} 处（运行时拼接，词典匹配不上）\n\n`;
md += `> 由 tools/export-dictionary.mjs 自动生成。设置项没写 displayName 时标题由键名自动生成，源码无原句，不在此清单内。\n\n`;
for (const [g, entries] of sortedGroups) {
    md += `## ${g}（${entries.length} 条）\n\n`;
    for (const e of entries) {
        md += `- [${e.category}] ${e.text.replace(/\|/g, "\\|")}  \n  出处：${e.sources.slice(0, 3).join("、")}${e.sources.length > 3 ? ` 等 ${e.sources.length} 个文件` : ""}\n`;
    }
    md += "\n";
}
writeFileSync(join(outDir, "untranslated.md"), md);

console.log(`源码目录: ${srcRoot}`);
console.log(`扫描文件: ${fileCount}`);
console.log(`提取英文(去重): ${all.length}`);
console.log(`词典已有: ${all.length - untranslated.length}  未译: ${untranslated.length}`);
console.log(`未译分布: ${Object.entries(byCategory).map(([k, v]) => `${k}=${v}`).join(", ") || "无"}`);
console.log(`模板字符串跳过: ${skippedTemplate}`);
console.log(`输出: ${join(outDir, "all-strings.json")}`);
console.log(`      ${join(outDir, "untranslated.json")}`);
console.log(`      ${join(outDir, "untranslated.md")}`);
