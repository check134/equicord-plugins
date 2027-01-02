#!/usr/bin/env node
/*
 * VencordZhCN UI copy audit (read-only).
 *
 * Uses the TypeScript parser from a local Equicord checkout to inventory
 * user-facing copy, dynamic templates and JSX mixed text. Compares the
 * inventory with translations.ts and the runtime PATTERNS in index.ts.
 *
 * Usage:
 *   node tools/audit-ui.mjs ../Equicord --out tools/output/current
 *   node tools/audit-ui.mjs ../Equicord --dict path/to/translations.ts --engine path/to/index.ts
 *
 * Outputs: inventory.json, report.json, report.md.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (name, fallback) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const positional = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--")));
let srcRoot = positional[0] || process.env.EQUICORD_SRC || join(scriptDir, "..", "..", "Equicord");
if (!existsSync(join(srcRoot, "src"))) {
    console.error(`Equicord source not found: ${srcRoot}`);
    process.exit(2);
}
srcRoot = resolve(srcRoot);
const dictPath = resolve(flag("--dict", join(scriptDir, "..", "vencordZhCN", "translations.ts")));
const enginePath = resolve(flag("--engine", join(scriptDir, "..", "vencordZhCN", "index.ts")));
const outDir = resolve(flag("--out", join(scriptDir, "output", "current")));
const require = createRequire(import.meta.url);
let ts;
for (const candidate of [join(srcRoot, "node_modules", "typescript"), "typescript"]) {
    try { ts = require(candidate); break; } catch { /* try next */ }
}
if (!ts) {
    console.error("TypeScript parser not found. Run pnpm install in the Equicord checkout first.");
    process.exit(2);
}

// ---------- dictionary + runtime patterns ----------
const dictModule = await import(`${pathToFileURL(dictPath).href}?mtime=${statSync(dictPath).mtimeMs}`);
const uiDict = dictModule.uiTranslations ?? {};
const descDict = dictModule.pluginDescriptionTranslations ?? {};
const dictionary = new Set([...Object.keys(uiDict), ...Object.keys(descDict)]);

const engineSource = readFileSync(enginePath, "utf8");
const engineFile = ts.createSourceFile(enginePath, engineSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const runtimePatterns = [];
function walk(node, fn) {
    fn(node);
    ts.forEachChild(node, child => walk(child, fn));
}
walk(engineFile, node => {
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || node.name.text !== "PATTERNS") return;
    const arr = node.initializer;
    if (!arr || !ts.isArrayLiteralExpression(arr)) return;
    for (const el of arr.elements) {
        if (!ts.isArrayLiteralExpression(el) || el.elements.length < 2) continue;
        const [reNode, repNode] = el.elements;
        if (!ts.isRegularExpressionLiteral(reNode) || !ts.isStringLiteralLike(repNode)) continue;
        const raw = reNode.getText(engineFile);
        const slash = raw.lastIndexOf("/");
        runtimePatterns.push({
            source: raw.slice(1, slash),
            flags: raw.slice(slash + 1),
            regex: new RegExp(raw.slice(1, slash), raw.slice(slash + 1)),
            replacement: repNode.text,
        });
    }
});
if (!runtimePatterns.length) console.warn("Warning: no runtime PATTERNS found in engine");

// ---------- inventory ----------
const staticMap = new Map();
const dynamicMap = new Map();
const files = [];
let parsedFiles = 0;
let skippedLiteralCount = 0;
const SCAN_DIRS = ["plugins", "equicordplugins", "components", "utils", "api", "shared"];

function normalize(s) {
    return s.replace(/\s+/g, " ").replace(/[‘’]/g, "'").replace(/[“”]/g, "\"").trim();
}
function relOf(file) {
    return relative(srcRoot, file).split(sep).join("/");
}
function scopeOf(rel) {
    let m = rel.match(/^src\/(?:equicordplugins|plugins)\/([^/]+)/);
    if (m) return m[1];
    m = rel.match(/^src\/([^/]+)/);
    return m ? `src/${m[1]}` : "其他";
}
function isCodeLike(s) {
    const t = s.trim();
    if (!t || !/[A-Za-z]/.test(t)) return true;
    if (/[\u3400-\u9fff]/u.test(t)) return true;
    if (/^(?:https?:)?\/\//i.test(t) || /\s/.test(t) === false && /^[\w.-]+\.(?:ts|tsx|js|jsx|css|json|png|jpe?g|gif|svg|md|html|webp|mp3|wav|ogg)$/i.test(t)) return true;
    if (/^[\w.+-]+@[\w-]+\.[\w.]+$/.test(t)) return true;
    if (/^#[0-9a-fA-F]{3,8}$/.test(t)) return true;
    if (/^[A-Za-z0-9+/=]{20,}$/.test(t)) return true;
    return false;
}
function addStatic(raw, category, field, file, node) {
    const text = normalize(raw);
    if (!text || isCodeLike(text)) { skippedLiteralCount++; return; }
    // Single letters, punctuation-only format strings and date tokens are
    // inventoried as non-copy so they can be excluded with evidence.
    if (!/[A-Za-z]{2,}/.test(text)) { skippedLiteralCount++; return; }
    if (/^(?:YYYY|MM|DD|HH|mm|ss|A-Z0-9_.:-)+$/.test(text) && !/\s/.test(text)) { skippedLiteralCount++; return; }
    const key = text;
    const pos = node ? engineLessPosition(file, node) : null;
    let rec = staticMap.get(key);
    if (!rec) {
        rec = { text: key, category, fields: new Set(), sources: new Set(), locations: [] };
        staticMap.set(key, rec);
    }
    rec.fields.add(field);
    rec.sources.add(relOf(file));
    if (pos && rec.locations.length < 8) rec.locations.push({ file: relOf(file), ...pos });
}
function engineLessPosition(file, node) {
    const sf = parsedFilesByPath.get(file);
    if (!sf) return null;
    const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    return { line: pos.line + 1, column: pos.character + 1 };
}
const parsedFilesByPath = new Map();

function addDynamic(parts, kind, category, field, file, node, extra = {}) {
    // parts: [{ type: "text", value } | { type: "expr", expr }]
    const clean = [];
    for (const p of parts) {
        if (p.type === "text") {
            const v = p.value.replace(/\s+/g, " ");
            if (!v) continue;
            if (clean.length && clean.at(-1).type === "text") clean.at(-1).value += v;
            else clean.push({ type: "text", value: v });
        } else {
            clean.push({ type: "expr", expr: p.expr });
        }
    }
    if (!clean.length) return;
    if (clean[0].type === "text") clean[0].value = clean[0].value.trimStart();
    if (clean.at(-1).type === "text") clean.at(-1).value = clean.at(-1).value.trimEnd();
    if (clean[0]?.type === "text" && !clean[0].value) clean.shift();
    if (clean.at(-1)?.type === "text" && !clean.at(-1).value) clean.pop();
    if (!clean.length) return;
    let n = 0;
    const canonical = clean.map(p => p.type === "text" ? p.value : `{${n++}}`).join("");
    const staticLetters = clean.filter(p => p.type === "text").map(p => p.value).join(" ");
    if (!/[A-Za-z]{2,}/.test(staticLetters)) return;
    // Skip obvious code/CSS/URL/identifier builders.
    if (/^(?:[\w./:@#-]+)$/.test(canonical.replace(/\{\d+\}/g, "X")) && !/[A-Z][a-z]+/.test(staticLetters)) return;
    if (/https?:\/\/|www\.|\.(?:png|jpe?g|svg|gif|webp|css|tsx?|jsx?)(?:\b|$)/i.test(canonical)) return;
    if (/^[\w-]+\s*[:=]\s*X/.test(canonical) && /[a-z]-[a-z]/i.test(staticLetters)) return;
    if (/[{};]|=>|\b(?:function|return|const|let|var|className|querySelector|dispatch|type)\b/.test(staticLetters) && !/[A-Z][a-z]+ [a-z]+/.test(staticLetters)) return;
    const pos = node ? engineLessPosition(file, node) : null;
    let rec = dynamicMap.get(canonical);
    if (!rec) {
        rec = { canonical, kind, parts: clean, category, fields: new Set(), sources: new Set(), locations: [], ...extra };
        dynamicMap.set(canonical, rec);
    }
    rec.fields.add(field);
    rec.sources.add(relOf(file));
    if (pos && rec.locations.length < 8) rec.locations.push({ file: relOf(file), ...pos });
    return rec;
}

const UI_FIELDS = new Set([
    "description", "displayName", "label", "title", "subtitle", "header", "placeholder",
    "tooltip", "aria-label", "ariaLabel", "aria-description", "ariaDescription",
    "confirmText", "cancelText", "aria-valuetext", "ariaValueText", "alt", "children",
    "emptyState", "message", "body", "content", "text", "hint", "helperText",
]);
const NOT_UI_OBJECTS = new Set([
    "packageJson", "manifest", "headers", "requestInit", "event", "options", "type",
]);
const KNOWN_UI_CALLS = new Map([
    ["showToast", [0]], ["showNotification", [0, 1]], ["toast", [0]], ["setTooltip", [0]],
    ["showConfirmationModal", [0]], ["openModal", [0]], ["openWarningModal", [0]],
    ["Alerts.show", [0]],
]);
// JSX props named `name` are labels on these local form wrappers, not DOM
// identifiers. (Generic `name="..."` on a custom component is reviewed below.)
const NAMED_FORM_COMPONENTS = new Set(["TextSetting", "SelectSetting", "SwitchSetting", "SliderSetting", "NumberSetting", "AllowServerSetting"]);

function propertyNameText(name, sf) {
    if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) return name.text;
    return name.getText(sf);
}
function callName(callee, sf) {
    if (ts.isIdentifier(callee)) return callee.text;
    if (ts.isPropertyAccessExpression(callee)) {
        const left = callee.expression.getText(sf);
        return `${left}.${callee.name.text}`;
    }
    return callee.getText(sf);
}

function flattenPlus(node, sf, out = []) {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        flattenPlus(node.left, sf, out);
        flattenPlus(node.right, sf, out);
        return out;
    }
    if (ts.isParenthesizedExpression(node)) return flattenPlus(node.expression, sf, out);
    if (ts.isStringLiteralLike(node)) {
        if (out.length && out.at(-1).type === "text") out.at(-1).value += node.text;
        else out.push({ type: "text", value: node.text });
        return out;
    }
    out.push({ type: "expr", expr: node.getText(sf) });
    return out;
}
function templateParts(node, sf) {
    if (ts.isNoSubstitutionTemplateLiteral(node)) return [{ type: "text", value: node.text }];
    const parts = [{ type: "text", value: node.head.text }];
    for (const span of node.templateSpans) {
        parts.push({ type: "expr", expr: span.expression.getText(sf) });
        parts.push({ type: "text", value: span.literal.text });
    }
    return parts;
}
function unwrap(node) {
    while (node && (
        ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)
        || ts.isNonNullExpression(node) || ts.isAwaitExpression(node)
    )) node = node.expression;
    return node;
}

const SKIP_CALLS = new Set(["require", "import", "console.log", "console.warn", "console.error", "console.debug", "console.info", "RegExp"]);
const SKIP_UI_CALLS = new Set(["sendBotMessage", "sendMessage", "sendMessageToChannel"]);
const SCAN_SKIP_FILES = new Set();
let currentFile = null;
let currentSf = null;
const categoryStack = [];
function currentCategory(field) {
    if (categoryStack.includes("settings")) return "插件设置项";
    if (categoryStack.includes("plugin") && field === "description") return "插件简介";
    return "界面字段";
}

function collectValue(rawNode, ctx, seen = new Set()) {
    if (!rawNode || seen.has(rawNode)) return;
    seen.add(rawNode);
    let node = unwrap(rawNode);
    if (!node) return;
    if (ts.isJsxExpression(node)) {
        if (!node.expression) return;
        node = unwrap(node.expression);
    }
    const sf = currentSf;
    if (ts.isStringLiteralLike(node)) {
        addStatic(node.text, ctx.category, ctx.field, currentFile, node);
        return;
    }
    if (ts.isTemplateExpression(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        const parts = templateParts(node, sf);
        if (parts.some(p => p.type === "expr")) {
            addDynamic(parts, ctx.kind ?? "template", ctx.category, ctx.field, currentFile, node);
            // Also inventory literal pieces inside ${...} only when they are
            // themselves renderable (nested template/ternary).
            if (ts.isTemplateExpression(node)) {
                for (const span of node.templateSpans) collectValue(span.expression, ctx, seen);
            }
        } else {
            addStatic(parts[0].value, ctx.category, ctx.field, currentFile, node);
        }
        return;
    }
    if (ts.isTaggedTemplateExpression(node)) {
        collectValue(node.template, ctx, seen);
        return;
    }
    if (ts.isConditionalExpression(node)) {
        collectValue(node.whenTrue, ctx, seen);
        collectValue(node.whenFalse, ctx, seen);
        return;
    }
    if (ts.isBinaryExpression(node)) {
        const k = node.operatorToken.kind;
        if (k === ts.SyntaxKind.PlusToken) {
            const parts = flattenPlus(node, sf);
            if (parts.some(p => p.type === "expr")) {
                // Coerce adjacent string literals; treat everything else as a runtime value.
                addDynamic(parts.filter((p, i) => !(p.type === "expr" && /^\d+(?:\.\d+)?$/.test(p.expr))), ctx.kind ?? "concat", ctx.category, ctx.field, currentFile, node);
            } else if (parts.length) {
                addStatic(parts.map(p => p.value).join(""), ctx.category, ctx.field, currentFile, node);
            }
            return;
        }
        if (k === ts.SyntaxKind.QuestionQuestionToken || k === ts.SyntaxKind.BarBarToken) {
            const left = unwrap(node.left);
            if (ts.isStringLiteralLike(left) || ts.isTemplateExpression(left) || ts.isNoSubstitutionTemplateLiteral(left)) collectValue(left, ctx, seen);
            collectValue(node.right, ctx, seen);
            return;
        }
        if (k === ts.SyntaxKind.AmpersandAmpersandToken) {
            collectValue(node.right, ctx, seen);
            return;
        }
        return;
    }
    if (ts.isCallExpression(node)) {
        const name = callName(node.expression, sf);
        if (name === "String.raw" || name === "stripIndent") {
            collectValue(node.arguments[0], ctx, seen);
        }
        return;
    }
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) return;
}

const SKIP_ATTRS = new Set([
    "className", "class", "id", "key", "href", "src", "type", "name", "value", "defaultValue",
    "style", "rel", "target", "role", "tabIndex", "htmlFor", "for", "to", "size", "variant",
    "color", "fill", "stroke", "viewBox", "d", "width", "height", "onClick", "onChange",
    "onInput", "onBlur", "onFocus", "onMouseEnter", "onMouseLeave", "onContextMenu", "disabled",
    "checked", "selected", "data-testid",
]);

function markSource(file) {
    currentFile = file;
}

function visit(node, ctx, sf) {
    if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) || ts.isExportDeclaration(node)
        || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isModuleDeclaration(node)
        || ts.isImportTypeNode(node) || ts.isLiteralTypeNode(node) || ts.isPropertySignature(node)
        || ts.isMethodSignature(node) || ts.isCallSignatureDeclaration(node) || ts.isConstructSignatureDeclaration(node)
        || ts.isIndexSignatureDeclaration(node) || ts.isMappedTypeNode(node) || ts.isTypeReferenceNode(node)
        || ts.isTypeParameterDeclaration(node) || ts.isExpressionWithTypeArguments(node) || ts.isEnumDeclaration(node)) return;

    if (ts.isCallExpression(node)) {
        const name = callName(node.expression, sf);
        if (SKIP_CALLS.has(name) || SKIP_UI_CALLS.has(name)) return;
        if (name === "definePluginSettings" || name === "definePlugin") {
            categoryStack.push(name === "definePluginSettings" ? "settings" : "plugin");
            for (const a of node.arguments) visit(a, ctx, sf);
            categoryStack.pop();
            return;
        }
        if (KNOWN_UI_CALLS.has(name)) {
            const indices = KNOWN_UI_CALLS.get(name);
            for (const i of indices) {
                if (i >= node.arguments.length) continue;
                collectValue(node.arguments[i], { category: name.includes("Toast") || name.includes("Notification") || name.includes("toast") || name.includes("Alerts") ? "通知/弹窗" : currentCategory("title"), field: name, kind: "template" }, new Set());
            }
            for (const arg of node.arguments) visit(arg, ctx, sf);
            return;
        }
        visit(node.expression, ctx, sf);
        for (const a of node.arguments) visit(a, ctx, sf);
        return;
    }
    if (ts.isObjectLiteralExpression(node)) {
        for (const prop of node.properties) {
            if (ts.isPropertyAssignment(prop)) {
                const key = propertyNameText(prop.name, sf);
                if (UI_FIELDS.has(key) && !NOT_UI_OBJECTS.has(key)) {
                    collectValue(prop.initializer, { category: currentCategory(key), field: key, kind: "template" }, new Set());
                }
                visit(prop.initializer, ctx, sf);
            } else if (ts.isShorthandPropertyAssignment(prop)) {
                // identifier reference: resolved only when its declaration had a UI field
            } else if (ts.isSpreadAssignment(prop)) {
                visit(prop.expression, ctx, sf);
            }
        }
        return;
    }
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
        const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
        if (tag) {
            for (const attr of tag.attributes.properties) {
                if (ts.isJsxSpreadAttribute(attr)) { visit(attr.expression, ctx, sf); continue; }
                const name = attr.name.getText(sf);
                const openingTag = tag.tagName.getText(sf).split(".").at(-1);
                if (UI_FIELDS.has(name) || (name === "name" && NAMED_FORM_COMPONENTS.has(openingTag))) {
                    collectValue(attr.initializer, {
                        category: currentCategory(name), field: `jsx:${name}`, kind: "template",
                    }, new Set());
                }
                if (attr.initializer && ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
                    visit(attr.initializer.expression, ctx, sf);
                }
            }
        }
        if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
            const children = node.children;
            // Mixed JSX text/expression sequences become templates.
            let seq = [];
            let nestedElements = [];
            const flush = () => {
                if (seq.some(p => p.type === "expr") && seq.some(p => p.type === "text" && /[A-Za-z]/.test(p.value))) {
                    const meaningful = seq.filter(p => p.type === "expr" || p.value.trim() || seq.length > 1);
                    addDynamic(meaningful, "jsx-mixed", currentCategory("children"), "jsx:children", currentFile, node, { jsxTag: ts.isJsxElement(node) ? node.openingElement.tagName.getText(sf) : "Fragment" });
                }
                seq = [];
            };
            for (const child of children) {
                if (ts.isJsxText(child)) {
                    seq.push({ type: "text", value: child.text });
                } else if (ts.isJsxExpression(child)) {
                    if (!child.expression) continue;
                    const expr = unwrap(child.expression);
                    if (ts.isJsxElement(expr) || ts.isJsxFragment(expr) || ts.isJsxSelfClosingElement(expr)) {
                        seq.push({ type: "expr", expr: child.expression.getText(sf) });
                        nestedElements.push(expr);
                    } else if (ts.isCallExpression(expr) && expr.arguments.some(a => ts.isJsxElement(unwrap(a)) || ts.isJsxFragment(unwrap(a)))) {
                        // e.g. {items.map(x => <div>...</div>)}: not an inline sentence
                        flush();
                        visit(child.expression, ctx, sf);
                    } else {
                        seq.push({ type: "expr", expr: child.expression.getText(sf) });
                        // Directly rendered strings/templates/conditionals need
                        // extraction even though they are not JSX children.
                        const canRenderText = ts.isStringLiteralLike(expr) || ts.isTemplateExpression(expr)
                            || ts.isTaggedTemplateExpression(expr) || ts.isConditionalExpression(expr)
                            || (ts.isBinaryExpression(expr) && [ts.SyntaxKind.PlusToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(expr.operatorToken.kind))
                            || (ts.isCallExpression(expr) && ["String.raw", "stripIndent"].includes(callName(expr.expression, sf)));
                        if (canRenderText) collectValue(expr, { category: currentCategory("children"), field: "jsx:children", kind: "template" }, new Set());
                        // Nested JSX in a ternary branch still needs its own attrs/text visited.
                        visit(child.expression, ctx, sf);
                    }
                } else {
                    // Nested JSX element boundary; keep as placeholder in surrounding sentence.
                    seq.push({ type: "expr", expr: child.getText(sf).slice(0, 120) });
                    nestedElements.push(child);
                }
            }
            flush();
            for (const nested of nestedElements) visit(nested, ctx, sf);
        }
        return;
    }
    if (ts.isJsxExpression(node)) {
        // Handled by parent JSX; standalone visit for safety.
        if (node.expression) visit(node.expression, ctx, sf);
        return;
    }
    ts.forEachChild(node, child => visit(child, ctx, sf));
}

const allFiles = [];
for (const dir of SCAN_DIRS) {
    const root = join(srcRoot, "src", dir);
    if (!existsSync(root)) continue;
    const pending = [root];
    while (pending.length) {
        const dirPath = pending.pop();
        for (const name of readdirSync(dirPath)) {
            const p = join(dirPath, name);
            const st = statSync(p);
            if (st.isDirectory()) pending.push(p);
            else if (/\.(?:ts|tsx)$/.test(name) && !name.endsWith(".d.ts") && !name.endsWith(".test.ts") && !name.endsWith(".test.tsx")) allFiles.push(p);
        }
    }
}
allFiles.sort();
for (const file of allFiles) {
    if (SCAN_SKIP_FILES.has(file)) continue;
    const src = readFileSync(file, "utf8");
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    parsedFilesByPath.set(file, sf);
    files.push(relOf(file));
    parsedFiles++;
    markSource(file);
    currentSf = sf;
    categoryStack.length = 0;
    visit(sf, { category: "界面字段", field: "source", kind: "template" }, sf);
    parsedFilesByPath.delete(file);
}

const staticEntries = [...staticMap.values()].map(e => ({
    text: e.text,
    category: e.category,
    fields: [...e.fields].sort(),
    sources: [...e.sources].sort(),
    locations: e.locations,
    translated: dictionary.has(e.text),
    inUi: Object.hasOwn(uiDict, e.text),
    inDescriptions: Object.hasOwn(descDict, e.text),
})).sort((a, b) => a.text.localeCompare(b.text));

const dynamicEntries = [...dynamicMap.values()].map(e => ({
    canonical: e.canonical,
    kind: e.kind,
    category: e.category,
    jsxTag: e.jsxTag,
    parts: e.parts,
    fields: [...e.fields].sort(),
    sources: [...e.sources].sort(),
    locations: e.locations,
})).sort((a, b) => a.canonical.localeCompare(b.canonical));

const untranslatedStatic = staticEntries.filter(e => !e.translated);
const report = {
    generatedAt: new Date().toISOString(),
    srcRoot,
    upstreamHead: readFileSync(join(srcRoot, ".git", "HEAD"), "utf8").trim(),
    dictPath,
    enginePath,
    filesScanned: parsedFiles,
    dictionaryEntries: { ui: Object.keys(uiDict).length, pluginDescriptions: Object.keys(descDict).length, unique: dictionary.size },
    runtimePatterns: runtimePatterns.length,
    staticTotal: staticEntries.length,
    staticTranslated: staticEntries.length - untranslatedStatic.length,
    staticUntranslated: untranslatedStatic.length,
    dynamicTemplates: dynamicEntries.length,
    dynamicByKind: Object.fromEntries([...new Set(dynamicEntries.map(d => d.kind))].map(k => [k, dynamicEntries.filter(d => d.kind === k).length])),
    staticByCategory: Object.fromEntries([...new Set(staticEntries.map(d => d.category))].map(k => [k, { total: staticEntries.filter(d => d.category === k).length, translated: staticEntries.filter(d => d.category === k && d.translated).length }])),
    skippedLiteralCount,
};

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "inventory.json"), JSON.stringify({ report, staticEntries, dynamicEntries }, null, 2) + "\n");
writeFileSync(join(outDir, "static-untranslated.json"), JSON.stringify(untranslatedStatic, null, 2) + "\n");
writeFileSync(join(outDir, "dynamic.json"), JSON.stringify(dynamicEntries, null, 2) + "\n");
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2) + "\n");

let md = "# VencordZhCN 界面文案审计\n\n";
md += `- Equicord 源码：\`${srcRoot}\`（HEAD ${report.upstreamHead}）\n`;
md += `- 扫描：${parsedFiles} 个源码文件，${SCAN_DIRS.map(d => `src/${d}`).join("、")}\n`;
md += `- 静态文案：${staticEntries.length} 条；已译 ${report.staticTranslated}；未译 ${report.staticUntranslated}\n`;
md += `- 动态模板：${dynamicEntries.length} 条（${Object.entries(report.dynamicByKind).map(([k, v]) => `${k} ${v}`).join("、") || "无"}）\n`;
md += `- 词典：UI ${report.dictionaryEntries.ui} + 插件简介 ${report.dictionaryEntries.pluginDescriptions}；运行时 PATTERNS ${runtimePatterns.length}\n\n`;
md += "## 未译静态文案\n\n";
for (const e of untranslatedStatic) {
    md += `- [${e.category}] ${e.text.replace(/\|/g, "\\|")} — ${e.sources.slice(0, 2).join("、")}${e.sources.length > 2 ? ` 等 ${e.sources.length} 个文件` : ""}\n`;
}
md += "\n## 动态模板清单\n\n";
for (const e of dynamicEntries) {
    const expr = e.parts.filter(p => p.type === "expr").map(p => p.expr.replace(/\s+/g, " ").slice(0, 90)).join(" ┃ ");
    md += `- [${e.kind}/${e.category}] \`${e.canonical.replace(/`/g, "'")}\` — ${e.sources[0]}\n  - 插值：${expr}\n`;
}
writeFileSync(join(outDir, "report.md"), md);
console.log(JSON.stringify(report, null, 2));
console.log(`输出：${outDir}`);
