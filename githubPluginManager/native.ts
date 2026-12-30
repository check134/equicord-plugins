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
import { basename, dirname, join, resolve } from "path";

export interface RegistryEntry {
    name: string;
    dirName: string;
    repoUrl: string;
    subPath: string;
    installedAt: string;
}

export interface PluginCandidate {
    subPath: string;
    dirName: string;
    pluginName: string;
}

export interface ReplaceConfirm {
    pluginName: string;
    dirName: string;
    repoUrl: string;
    existingRepoUrl?: string;
}

export type InstallResult =
    | { ok: true; entry: RegistryEntry; message: string; }
    | { ok: false; error: string; candidates?: PluginCandidate[]; needsReplaceConfirm?: ReplaceConfirm; };

export type ListResult =
    | { ok: true; entries: RegistryEntry[]; }
    | { ok: false; error: string; entries: RegistryEntry[]; };

export type ActionResult =
    | { ok: true; message: string; entry?: RegistryEntry; }
    | { ok: false; error: string; };

// Only plain https://github.com/owner/repo links (optional .git / trailing
// slash). Anything else is rejected before it ever reaches git.
const REPO_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/;
const DIR_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

let busy = false;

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

async function requireRoot(): Promise<string> {
    const root = await findSourceRoot();
    if (!root)
        throw new Error(`没有找到 Equicord/Vencord 源码目录（从 ${__dirname} 向上没找到含 src/userplugins 的目录）。此插件只能在源码构建版 Equicord/Vencord 里工作，预构建包里无法获取插件。`);
    return root;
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

async function inspectDir(dir: string, subPath: string, fallbackName: string): Promise<PluginCandidate | null> {
    for (const file of ["index.ts", "index.tsx"]) {
        const indexPath = join(dir, file);
        if (!await exists(indexPath)) continue;
        const source = await readFile(indexPath, "utf8");
        if (!source.includes("definePlugin")) return null;
        const dirName = subPath === "." ? fallbackName : basename(dir);
        if (!DIR_NAME_RE.test(dirName)) return null;
        return { subPath, dirName, pluginName: parsePluginName(source, dirName) };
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
    const root = await requireRoot();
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
        installedAt: existingEntry?.installedAt ?? new Date().toISOString()
    };
    await writeRegistry(root, [...registry.filter(e => e.dirName !== entry.dirName), entry]);

    return {
        ok: true,
        entry,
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
        const root = await requireRoot();
        return { ok: true, entries: await readRegistry(root) };
    } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e), entries: [] };
    }
}

export async function update(_event: IpcMainInvokeEvent, name: string): Promise<ActionResult> {
    return withLock(async () => {
        try {
            const root = await requireRoot();
            const registry = await readRegistry(root);
            const entry = registry.find(e => e.name === name || e.dirName === name);
            if (!entry) return { ok: false, error: `注册表里没有「${name}」，无法更新。` };
            const result = await installInternal(entry.repoUrl, entry.subPath, true);
            return result.ok
                ? { ok: true, message: result.message, entry: result.entry }
                : { ok: false, error: result.error };
        } catch (e) {
            return { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
    }, { ok: false, error: "已有安装/更新/卸载任务在进行，请等它结束。" });
}

export async function uninstall(_event: IpcMainInvokeEvent, name: string): Promise<ActionResult> {
    return withLock(async () => {
        try {
            const root = await requireRoot();
            const registry = await readRegistry(root);
            const entry = registry.find(e => e.name === name || e.dirName === name);
            if (!entry) return { ok: false, error: `注册表里没有「${name}」，无法卸载。` };

            const dest = join(root, "src", "userplugins", entry.dirName);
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
            return { ok: true, message: `「${entry.name}」已卸载并重新构建。重启 Discord 后从插件列表消失。缓存仓库还留在 .github-plugin-cache 里，可手动删除。` };
        } catch (e) {
            return { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
    }, { ok: false, error: "已有安装/更新/卸载任务在进行，请等它结束。" });
}
