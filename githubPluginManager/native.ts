/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026 Checkra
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

import { execFile } from "child_process";
import type { IpcMainInvokeEvent } from "electron";
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "fs/promises";
import { homedir } from "os";
import { basename, dirname, join, resolve } from "path";

export interface RegistryEntry {
    name: string;
    dirName: string;
    repoUrl: string;
    subPath: string;
    installedAt: string;
    needsRestart?: boolean;
    version?: string;
}

export interface PluginCandidate {
    subPath: string;
    dirName: string;
    pluginName: string;
    needsRestart: boolean;
    version?: string;
}

export interface ReplaceConfirm {
    pluginName: string;
    dirName: string;
    repoUrl: string;
    existingRepoUrl?: string;
}

export type InstallResult =
    | { ok: true; entry: RegistryEntry; message: string; needsRestart: boolean; }
    | { ok: false; error: string; candidates?: PluginCandidate[]; needsReplaceConfirm?: ReplaceConfirm; };

export type ListResult =
    | { ok: true; entries: RegistryEntry[]; sourceRoot: string | null; }
    | { ok: false; error: string; entries: RegistryEntry[]; };

export interface ProgressState {
    stage: string;
    message: string;
    updatedAt: number;
}

export interface UpdateCheckEntry {
    name: string;
    localVersion: string | null;
    remoteVersion: string | null;
    hasUpdate: boolean;
    error?: string;
}

export type ActionResult =
    | { ok: true; message: string; entry?: RegistryEntry; needsRestart?: boolean; }
    | { ok: false; error: string; };

// Only plain https://github.com/owner/repo links (optional .git / trailing
// slash). Anything else is rejected before it ever reaches git.
const REPO_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/;
const DIR_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

let busy = false;

const SOURCE_REPO = "https://github.com/check134/Equicord-Plus.git";
const SOURCE_BRANCH = "custom";
let progress: ProgressState = { stage: "idle", message: "", updatedAt: 0 };

function setProgress(stage: string, message: string) {
    progress = { stage, message, updatedAt: Date.now() };
}

export async function getProgress(): Promise<ProgressState> {
    return progress;
}

async function exists(path: string): Promise<boolean> {
    try {
        await stat(path);
        return true;
    } catch {
        return false;
    }
}

async function isSourceRoot(dir: string): Promise<boolean> {
    return await exists(join(dir, "src", "userplugins"))
        && await exists(join(dir, "scripts", "build", "build.mjs"));
}

// This code is bundled into the patcher: Vencord puts it in dist/, Equicord
// in dist/desktop/. Walk up from every plausible starting point until a
// directory containing src/userplugins and the build script is found, so
// both layouts (and the prebuilt zip layout, which has neither) behave.
async function findSourceRoot(): Promise<string | null> {
    const starts = [
        __dirname,
        process.env.EQUICORD_DIRECTORY,
        process.env.EQUICORD_USER_DATA_DIR,
        process.env.VENCORD_DIRECTORY,
        process.env.VENCORD_USER_DATA_DIR,
        process.cwd()
    ].filter((v): v is string => !!v);

    // A previously bootstrapped source tree (see ensureRoot) and the
    // conventional local checkout location also count.
    starts.push(bootstrapDir(), join(homedir(), "Equicord-Plus-src"));
    if (process.platform === "win32") starts.push("D:\\Equicord-Plus");

    const seen = new Set<string>();
    for (const start of starts) {
        let dir = resolve(start);
        for (let depth = 0; depth < 8; depth++) {
            if (!seen.has(dir)) {
                seen.add(dir);
                if (await isSourceRoot(dir)) return dir;
            }
            const parent = dirname(dir);
            if (parent === dir) break;
            dir = parent;
        }
    }
    return null;
}

// Where the source tree goes when running from the prebuilt zip: next to
// the zip package folder when we know it, otherwise in the home directory.
function bootstrapDir(): string {
    const dataDir = process.env.EQUICORD_USER_DATA_DIR || process.env.VENCORD_USER_DATA_DIR;
    if (dataDir) return join(dirname(resolve(dataDir)), "Equicord-Plus-src");
    return join(homedir(), "Equicord-Plus-src");
}

function toolName(name: string): string {
    // pnpm/npm are .cmd shims on Windows; execFile needs the extension.
    return process.platform === "win32" && (name === "pnpm" || name === "npm") ? `${name}.cmd` : name;
}

async function checkTool(name: string, args: string[], hint: string): Promise<void> {
    try {
        await run(toolName(name), args, homedir(), 30_000);
    } catch {
        throw new Error(hint);
    }
}

async function ensurePnpm(): Promise<void> {
    try {
        await run(toolName("pnpm"), ["--version"], homedir(), 30_000);
        return;
    } catch { /* fall through to installing it */ }
    setProgress("deps", "没找到 pnpm，正在用 npm 自动安装 pnpm…");
    try {
        await run(toolName("npm"), ["install", "-g", "pnpm@12.29.0"], homedir(), 300_000);
        await run(toolName("pnpm"), ["--version"], homedir(), 30_000);
    } catch (e) {
        throw new Error(`自动安装 pnpm 失败。请手动在终端运行 npm install -g pnpm@12.29.0 后重启 Discord 再试。\n${e instanceof Error ? e.message : String(e)}`);
    }
}

// Prebuilt zip installs have no source tree, and installing a plugin means
// copying it into src/userplugins and rebuilding. So on first use from a
// zip install, download the Equicord-Plus source (custom branch, which
// already carries the zh plugin and this manager) next to the zip package,
// install dependencies and build. Returns bootstrapped=true when the
// running build is not the source build yet, so the caller injects after
// installing the plugin.
async function ensureRoot(): Promise<{ root: string; bootstrapped: boolean; }> {
    const existing = await findSourceRoot();
    if (existing) {
        // Running from the zip but a source tree already exists nearby:
        // still needs an inject after building to switch Discord over.
        const runningFromSource = resolve(__dirname).startsWith(resolve(existing));
        return { root: existing, bootstrapped: !runningFromSource };
    }

    const dest = bootstrapDir();
    setProgress("check", "预构建包没有源码，正在准备自动下载源码（只需第一次）…");
    await checkTool("node", ["--version"],
        "没找到 Node.js，无法自动下载源码构建。请先安装 Node.js 22 或更新版本：https://nodejs.org/zh-cn/download ，装完重启 Discord 再点获取插件。");
    await checkTool("git", ["--version"],
        "没找到 Git，无法自动下载源码。请先安装 Git：https://git-scm.com/downloads ，装完重启 Discord 再点获取插件。");
    await ensurePnpm();

    if (await exists(dest)) {
        // Incomplete/foreign directory: move it aside instead of deleting.
        const aside = `${dest}.broken-${Date.now()}`;
        setProgress("download", `已存在的 ${dest} 不是完整源码，正在移到 ${aside}…`);
        await rename(dest, aside);
    }
    setProgress("download", `正在下载 Equicord-Plus 源码到 ${dest}（custom 分支）…`);
    await run("git", ["clone", "--branch", SOURCE_BRANCH, "--depth", "1", SOURCE_REPO, dest], dirname(dest), 600_000);
    if (!await isSourceRoot(dest))
        throw new Error(`源码下载完成但 ${dest} 里没有 src/userplugins，结构不对，已停止。`);

    setProgress("deps", "源码下载完成，正在安装依赖（pnpm install，第一次可能要几分钟）…");
    await run(toolName("pnpm"), ["install", "--no-frozen-lockfile"], dest, 900_000);

    setProgress("build", "依赖装好了，正在构建…");
    await build(dest);
    return { root: dest, bootstrapped: true };
}

async function inject(root: string): Promise<void> {
    setProgress("inject", "正在注入源码版到 Discord，Discord 可能自动关闭，稍后手动重新打开…");
    await run("node", ["scripts/runInstaller.mjs", "--", "--install"], root, 300_000);
}

function registryPath(root: string) {
    return join(root, ".github-plugins.json");
}

function cacheDir(root: string) {
    return join(root, ".github-plugin-cache");
}

async function readRegistry(root: string): Promise<RegistryEntry[]> {
    try {
        const raw = await readFile(registryPath(root), "utf8");
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((e): e is RegistryEntry =>
            e && typeof e.name === "string" && typeof e.dirName === "string"
            && typeof e.repoUrl === "string" && typeof e.subPath === "string"
            && DIR_NAME_RE.test(e.dirName));
    } catch {
        return [];
    }
}

async function writeRegistry(root: string, entries: RegistryEntry[]) {
    const path = registryPath(root);
    const tmp = path + ".tmp";
    await writeFile(tmp, JSON.stringify(entries, null, 2) + "\n", "utf8");
    await rename(tmp, path);
}

interface RunResult {
    stdout: string;
    stderr: string;
}

function run(command: string, args: string[], cwd: string, timeoutMs: number): Promise<RunResult> {
    return new Promise((resolve, reject) => {
        execFile(command, args, { cwd, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
            if (error) {
                const tail = `${stdout}\n${stderr}`.trim().split("\n").slice(-25).join("\n");
                reject(new Error(tail || error.message));
            } else {
                resolve({ stdout, stderr });
            }
        });
    });
}

async function build(root: string): Promise<void> {
    // Same approach as Vencord's own git updater: rely on node in PATH.
    await run("node", ["scripts/build/build.mjs"], root, 300_000);
}

function parseRepoUrl(url: string): { owner: string; repo: string; normalized: string; } {
    const match = REPO_URL_RE.exec(url.trim());
    if (!match) throw new Error("链接格式不对。只接受 https://github.com/作者/仓库 这种仓库主页链接。");
    const [, owner, repo] = match;
    if (repo === "." || repo === ".." || repo.endsWith("."))
        throw new Error("仓库名不合法。");
    return { owner, repo, normalized: `https://github.com/${owner}/${repo}` };
}

async function cloneOrPull(root: string, owner: string, repo: string, normalized: string): Promise<string> {
    const dest = join(cacheDir(root), `${owner}-${repo}`);
    await mkdir(cacheDir(root), { recursive: true });

    if (await exists(join(dest, ".git"))) {
        const { stdout } = await run("git", ["-C", dest, "remote", "get-url", "origin"], root, 30_000);
        const origin = stdout.trim().replace(/\.git$/, "").replace(/\/$/, "");
        if (origin !== normalized)
            throw new Error(`缓存目录 ${dest} 指向的是另一个仓库（${origin}），已停止，避免装错。请手动删除该缓存目录后重试。`);
        await run("git", ["-C", dest, "pull", "--ff-only"], root, 180_000);
    } else if (await exists(dest)) {
        throw new Error(`缓存目录 ${dest} 已存在但不是 git 仓库，已停止。请手动删除它后重试。`);
    } else {
        await run("git", ["clone", "--depth", "1", normalized + ".git", dest], root, 180_000);
    }
    return dest;
}

function parsePluginName(source: string, fallback: string): string {
    const defineIdx = source.indexOf("definePlugin");
    const scope = defineIdx >= 0 ? source.slice(defineIdx) : source;
    const match = /\bname\s*:\s*["'`]([^"'`\n]+)["'`]/.exec(scope);
    return match ? match[1].trim() : fallback;
}

// A plugin declares whether installing/updating it needs a Discord restart
// via plugin.json ("needsRestart": true) or README.md frontmatter
// (needsRestart: true). No marker means no restart prompt.
async function readPluginVersion(dir: string): Promise<string | undefined> {
    try {
        const meta = JSON.parse(await readFile(join(dir, "plugin.json"), "utf8"));
        if (typeof meta?.version === "string" && meta.version.trim()) return meta.version.trim();
    } catch { /* no plugin.json or no version field */ }
    return undefined;
}

async function readNeedsRestart(dir: string): Promise<boolean> {
    try {
        const meta = JSON.parse(await readFile(join(dir, "plugin.json"), "utf8"));
        if (typeof meta?.needsRestart === "boolean") return meta.needsRestart;
    } catch { /* no plugin.json, fall through to README frontmatter */ }
    try {
        const readme = await readFile(join(dir, "README.md"), "utf8");
        const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readme);
        if (frontmatter) return /^needsRestart:\s*true\s*$/m.test(frontmatter[1]);
    } catch { /* no README either */ }
    return false;
}

async function readVersion(dir: string): Promise<string | undefined> {
    try {
        const meta = JSON.parse(await readFile(join(dir, "plugin.json"), "utf8"));
        if (typeof meta?.version === "string" && meta.version.trim()) return meta.version.trim();
    } catch { /* no plugin.json / no version */ }
    return undefined;
}

async function inspectDir(dir: string, subPath: string, fallbackName: string): Promise<PluginCandidate | null> {
    for (const file of ["index.ts", "index.tsx"]) {
        const indexPath = join(dir, file);
        if (!await exists(indexPath)) continue;
        const source = await readFile(indexPath, "utf8");
        if (!source.includes("definePlugin")) return null;
        const dirName = subPath === "." ? fallbackName : basename(dir);
        if (!DIR_NAME_RE.test(dirName)) return null;
        return { subPath, dirName, pluginName: parsePluginName(source, dirName), needsRestart: await readNeedsRestart(dir), version: await readPluginVersion(dir) };
    }
    return null;
}

async function findCandidates(repoDir: string, repo: string): Promise<PluginCandidate[]> {
    const candidates: PluginCandidate[] = [];
    const rootCandidate = await inspectDir(repoDir, ".", repo);
    if (rootCandidate) candidates.push(rootCandidate);

    for (const entry of await readdir(repoDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name === ".git" || entry.name === "node_modules") continue;
        const candidate = await inspectDir(join(repoDir, entry.name), entry.name, entry.name);
        if (candidate) candidates.push(candidate);
    }
    return candidates;
}

async function copyPlugin(src: string, dest: string) {
    await cp(src, dest, {
        recursive: true,
        filter: srcPath => {
            const name = basename(srcPath);
            return name !== ".git" && name !== "node_modules";
        }
    });
}

async function installInternal(url: string, subPath: string | undefined, replaceConfirmed: boolean): Promise<InstallResult> {
    const { root, bootstrapped } = await ensureRoot();
    setProgress("download", "正在下载插件仓库…");
    const { owner, repo, normalized } = parseRepoUrl(url);
    const repoDir = await cloneOrPull(root, owner, repo, normalized);
    const candidates = await findCandidates(repoDir, repo);

    if (candidates.length === 0)
        return { ok: false, error: "这个仓库里没找到 Equicord/Vencord 插件（根目录和一层子目录里都没有含 definePlugin 的 index.ts / index.tsx）。" };

    let candidate: PluginCandidate | undefined;
    if (subPath !== undefined) {
        // subPath must exactly match a scanned candidate: no path traversal.
        candidate = candidates.find(c => c.subPath === subPath);
        if (!candidate)
            return { ok: false, error: `仓库里没有名为「${subPath}」的插件目录（仓库结构可能变了）。`, candidates };
    } else if (candidates.length === 1) {
        candidate = candidates[0];
    } else {
        return { ok: false, error: "这个仓库里有多个插件，请点选要安装的那个：", candidates };
    }

    const registry = await readRegistry(root);
    const existingEntry = registry.find(e => e.dirName === candidate.dirName);
    const dest = join(root, "src", "userplugins", candidate.dirName);
    const destExists = await exists(dest);

    // Same-name plugin already present (whether installed by this manager
    // from another repo, or placed there manually like the bundled
    // VencordZhCN): only replace after the UI shows an explicit confirm
    // naming the plugin and the source repo.
    const isSameSourceUpdate = !!existingEntry && existingEntry.repoUrl === normalized;
    if (destExists && !isSameSourceUpdate && !replaceConfirmed)
        return {
            ok: false,
            error: `src/userplugins/${candidate.dirName} 已存在同名插件「${candidate.pluginName}」，需要你确认是否替换。`,
            needsReplaceConfirm: {
                pluginName: candidate.pluginName,
                dirName: candidate.dirName,
                repoUrl: normalized,
                existingRepoUrl: existingEntry?.repoUrl
            }
        };

    const src = candidate.subPath === "." ? repoDir : join(repoDir, candidate.subPath);
    const backup = destExists ? join(cacheDir(root), `.backup-${candidate.dirName}-${Date.now()}`) : null;

    if (backup) await rename(dest, backup);
    try {
        await copyPlugin(src, dest);
        setProgress("build", "插件已复制，正在构建…");
        await build(root);
    } catch (e) {
        // Roll back: remove the half-installed copy, restore the old one.
        await rm(dest, { recursive: true, force: true }).catch(() => { });
        let rollbackNote = backup ? "已恢复之前的版本。" : "已删除刚复制的文件，没有留下残留。";
        if (backup) {
            try {
                await rename(backup, dest);
            } catch {
                rollbackNote = `恢复旧版本失败，旧文件还在 ${backup}，请手动处理。`;
            }
        }
        return { ok: false, error: `构建失败，插件没有装上。${rollbackNote}\n${e instanceof Error ? e.message : String(e)}` };
    }
    if (backup) await rm(backup, { recursive: true, force: true }).catch(() => { });

    const entry: RegistryEntry = {
        name: candidate.pluginName,
        dirName: candidate.dirName,
        repoUrl: normalized,
        subPath: candidate.subPath,
        installedAt: existingEntry?.installedAt ?? new Date().toISOString(),
        needsRestart: candidate.needsRestart,
        version: candidate.version
    };
    await writeRegistry(root, [...registry.filter(e => e.dirName !== entry.dirName), entry]);

    if (bootstrapped) {
        try {
            await inject(root);
        } catch (e) {
            return { ok: false, error: `插件已装进源码目录 ${root} 并构建成功，但注入失败。\n请手动在该目录运行 pnpm inject 后重启 Discord。\n${e instanceof Error ? e.message : String(e)}` };
        }
        setProgress("done", "完成，已切换到源码版。");
        return {
            ok: true,
            entry,
            needsRestart: candidate.needsRestart,
            message: `「${entry.name}」已获取并构建成功，源码已自动下载到 ${root} 并注入。重启 Discord 后生效，之后粘贴链接获取插件不用再下载源码。`
        };
    }
    setProgress("done", "构建完成，重启 Discord 后生效。");

    return {
        ok: true,
        entry,
        needsRestart: candidate.needsRestart,
        message: existingEntry || destExists
            ? `「${entry.name}」已替换为 ${normalized} 的版本并构建成功。重启 Discord 后生效。`
            : `「${entry.name}」已下载、构建成功，默认不启用。重启 Discord 后，在插件列表搜索「${entry.name}」手动打开开关。`
    };
}

async function withLock<T>(fn: () => Promise<T>, busyResult: T): Promise<T> {
    if (busy) return busyResult;
    busy = true;
    try {
        return await fn();
    } finally {
        busy = false;
    }
}

export async function install(_event: IpcMainInvokeEvent, url: string, subPath?: string, replaceConfirmed?: boolean): Promise<InstallResult> {
    return withLock(async () => {
        try {
            return await installInternal(String(url ?? ""), subPath === undefined ? undefined : String(subPath), replaceConfirmed === true);
        } catch (e) {
            return { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
    }, { ok: false, error: "已有安装/更新/卸载任务在进行，请等它结束。" });
}

export async function list(_event: IpcMainInvokeEvent): Promise<ListResult> {
    try {
        const root = await findSourceRoot();
        if (!root) return { ok: true, entries: [], sourceRoot: null };
        const entries = await readRegistry(root);
        for (const entry of entries) {
            if (!entry.version) entry.version = await readPluginVersion(join(root, "src", "userplugins", entry.dirName));
        }
        return { ok: true, entries, sourceRoot: root };
    } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e), entries: [] };
    }
}

export async function update(_event: IpcMainInvokeEvent, name: string): Promise<ActionResult> {
    return withLock(async () => {
        try {
            const { root } = await ensureRoot();
            const registry = await readRegistry(root);
            const entry = registry.find(e => e.name === name || e.dirName === name);
            if (!entry) return { ok: false, error: `注册表里没有「${name}」，无法更新。` };
            const result = await installInternal(entry.repoUrl, entry.subPath, true);
            return result.ok
                ? { ok: true, message: result.message, entry: result.entry, needsRestart: result.needsRestart }
                : { ok: false, error: result.error };
        } catch (e) {
            return { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
    }, { ok: false, error: "已有安装/更新/卸载任务在进行，请等它结束。" });
}

export async function uninstall(_event: IpcMainInvokeEvent, name: string): Promise<ActionResult> {
    return withLock(async () => {
        try {
            const { root } = await ensureRoot();
            const registry = await readRegistry(root);
            const entry = registry.find(e => e.name === name || e.dirName === name);
            if (!entry) return { ok: false, error: `注册表里没有「${name}」，无法卸载。` };

            const dest = join(root, "src", "userplugins", entry.dirName);
            const needsRestart = entry.needsRestart ?? await readNeedsRestart(dest);
            const backup = join(cacheDir(root), `.backup-${entry.dirName}-${Date.now()}`);
            await mkdir(cacheDir(root), { recursive: true });
            const hadDir = await exists(dest);
            if (hadDir) await rename(dest, backup);

            try {
                await build(root);
            } catch (e) {
                if (hadDir) await rename(backup, dest).catch(() => { });
                return { ok: false, error: `卸载后构建失败，已恢复插件文件。\n${e instanceof Error ? e.message : String(e)}` };
            }

            if (hadDir) await rm(backup, { recursive: true, force: true }).catch(() => { });
            await writeRegistry(root, registry.filter(e => e.dirName !== entry.dirName));
            return { ok: true, needsRestart, message: `「${entry.name}」已卸载并重新构建。重启 Discord 后从插件列表消失。缓存仓库还留在 .github-plugin-cache 里，可手动删除。` };
        } catch (e) {
            return { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
    }, { ok: false, error: "已有安装/更新/卸载任务在进行，请等它结束。" });
}

// Hourly version check: compare each installed plugin's local plugin.json
// version against the version in its source repository (raw file on the
// default branch). Different version = update available. Read-only, does
// not take the install lock.
export async function checkUpdates(_event: IpcMainInvokeEvent): Promise<{ ok: boolean; checkedAt: string; updates: UpdateCheckEntry[]; }> {
    const checkedAt = new Date().toISOString();
    const root = await findSourceRoot();
    if (!root) return { ok: true, checkedAt, updates: [] };
    const registry = await readRegistry(root);
    const updates = await Promise.all(registry.map(async (entry): Promise<UpdateCheckEntry> => {
        const localVersion = await readVersion(join(root, "src", "userplugins", entry.dirName)) ?? entry.version ?? null;
        try {
            const { owner, repo } = parseRepoUrl(entry.repoUrl);
            const sub = entry.subPath === "." ? "" : `${entry.subPath}/`;
            const url = `https://api.github.com/repos/${owner}/${repo}/contents/${sub}plugin.json?ref=HEAD`;
            const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "GitHubPluginManager", "Accept": "application/vnd.github.raw+json", "Cache-Control": "no-cache" }, cache: "no-store" });
            if (!res.ok) return { name: entry.name, localVersion, remoteVersion: null, hasUpdate: false, error: `仓库 plugin.json 读取失败（${res.status}）` };
            const meta = await res.json() as { version?: unknown; };
            const remoteVersion = typeof meta?.version === "string" && meta.version.trim() ? meta.version.trim() : null;
            return {
                name: entry.name,
                localVersion,
                remoteVersion,
                hasUpdate: !!localVersion && !!remoteVersion && localVersion !== remoteVersion
            };
        } catch (e) {
            return { name: entry.name, localVersion, remoteVersion: null, hasUpdate: false, error: e instanceof Error ? e.message : String(e) };
        }
    }));
    return { ok: true, checkedAt, updates };
}
