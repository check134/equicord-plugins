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

import { definePluginSettings } from "@api/Settings";
import { relaunch } from "@utils/native";
import definePlugin, { OptionType, PluginNative } from "@utils/types";
import { createRoot, React, useEffect, useRef, useState } from "@webpack/common";

import type { PluginCandidate, RegistryEntry, UpdateCheckEntry } from "./native";

const Native = VencordNative.pluginHelpers.GitHubPluginManager as PluginNative<typeof import("./native")>;

const settings = definePluginSettings({
    showExternalBadge: {
        type: OptionType.BOOLEAN,
        description: "在插件列表里给外部来源插件显示「GitHub · 外部来源」徽标",
        default: true
    },
    lastRepoUrl: {
        type: OptionType.STRING,
        description: "上次获取成功的 GitHub 仓库地址（自动记住，下次打开插件页自动填好）",
        default: ""
    }
});

const CONTAINER_ID = "vc-github-plugin-manager";
const BADGE_CLASS = "vc-github-external-badge";
const RESTART_BAR_ID = "vc-github-plugin-manager-restart-bar";

function showRestartBar(message: string) {
    document.getElementById(RESTART_BAR_ID)?.remove();

    const bar = document.createElement("div");
    bar.id = RESTART_BAR_ID;
    Object.assign(bar.style, {
        position: "fixed",
        left: "50%",
        bottom: "16px",
        transform: "translateX(-50%)",
        zIndex: "9999",
        display: "flex",
        gap: "12px",
        alignItems: "center",
        maxWidth: "min(720px, calc(100vw - 32px))",
        padding: "12px 16px",
        borderRadius: "8px",
        background: "var(--card-background-default, #2b2d31)",
        border: "1px solid var(--border-subtle, rgba(255,255,255,0.12))",
        boxShadow: "0 8px 24px rgba(0,0,0,0.45)",
        color: "var(--text-normal, #dbdee1)",
        fontSize: "14px",
        lineHeight: "1.5"
    });

    const text = document.createElement("span");
    text.textContent = message;
    text.style.flex = "1";

    const restartButton = document.createElement("button");
    restartButton.textContent = "立即重启";
    Object.assign(restartButton.style, {
        height: "32px",
        padding: "0 14px",
        borderRadius: "8px",
        border: "none",
        background: "var(--brand-500, #5865f2)",
        color: "#fff",
        fontWeight: "600",
        cursor: "pointer",
        flexShrink: "0"
    });
    restartButton.onclick = () => relaunch();

    const closeButton = document.createElement("button");
    closeButton.textContent = "稍后";
    Object.assign(closeButton.style, {
        height: "32px",
        padding: "0 14px",
        borderRadius: "8px",
        border: "none",
        background: "var(--button-secondary-background, #4e5058)",
        color: "#fff",
        cursor: "pointer",
        flexShrink: "0"
    });
    closeButton.onclick = () => bar.remove();

    bar.append(text, restartButton, closeButton);
    document.body.appendChild(bar);
}

// Latest hourly version-check result, shared between the plugin-level
// timer (runs even when the plugins tab is closed) and the manager card.
let lastUpdateCheck: { checkedAt: string; updates: UpdateCheckEntry[]; } | null = null;
let updateCheckTimer: ReturnType<typeof setInterval> | null = null;
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

async function runUpdateCheck() {
    try {
        const result = await Native.checkUpdates();
        if (result.ok) lastUpdateCheck = { checkedAt: result.checkedAt, updates: result.updates };
    } catch { /* offline etc: keep previous result */ }
    return lastUpdateCheck;
}

// Names of plugins installed through this manager, for badge matching.
let externalNames = new Set<string>();
let observer: MutationObserver | null = null;
let scheduled = false;
let root: ReturnType<typeof createRoot> | null = null;
let container: HTMLDivElement | null = null;

const styles: Record<string, React.CSSProperties> = {
    card: {
        background: "var(--card-background-default, #2b2d31)",
        border: "1px solid var(--border-subtle, rgba(255,255,255,0.08))",
        borderRadius: 8,
        padding: 16,
        marginTop: 16,
        color: "var(--text-normal, #dbdee1)",
        fontSize: 14,
        lineHeight: 1.5
    },
    title: { fontSize: 16, fontWeight: 700, marginBottom: 4, color: "var(--header-primary, #f2f3f5)" },
    warning: { color: "var(--text-warning, #f0b232)", marginBottom: 12 },
    row: { display: "flex", gap: 8, alignItems: "center" },
    input: {
        flex: 1,
        minWidth: 0,
        height: 40,
        padding: "0 12px",
        borderRadius: 8,
        border: "1px solid var(--border-subtle, rgba(255,255,255,0.08))",
        background: "var(--input-background, #1e1f22)",
        color: "var(--text-normal, #dbdee1)",
        outline: "none"
    },
    button: {
        height: 40,
        padding: "0 16px",
        borderRadius: 8,
        border: "none",
        background: "var(--brand-500, #5865f2)",
        color: "#fff",
        fontWeight: 600,
        cursor: "pointer",
        flexShrink: 0
    },
    smallButton: {
        height: 28,
        padding: "0 10px",
        borderRadius: 6,
        border: "none",
        background: "var(--button-secondary-background, #4e5058)",
        color: "#fff",
        cursor: "pointer",
        flexShrink: 0
    },
    status: { marginTop: 12, whiteSpace: "pre-wrap", wordBreak: "break-word" },
    entry: {
        display: "flex",
        gap: 8,
        alignItems: "center",
        padding: "8px 0",
        borderTop: "1px solid var(--border-subtle, rgba(255,255,255,0.08))"
    },
    entryInfo: { flex: 1, minWidth: 0 },
    link: { color: "var(--text-link, #00a8fc)", wordBreak: "break-all" },
    muted: { color: "var(--text-muted, #949ba4)", fontSize: 12 }
};

function applyBadges() {
    if (!settings.store.showExternalBadge) {
        document.querySelectorAll(`.${BADGE_CLASS}`).forEach(el => el.remove());
        return;
    }
    if (externalNames.size === 0) return;
    for (const title of document.querySelectorAll<HTMLElement>(".vc-addon-card .vc-addon-title")) {
        const name = title.textContent?.trim();
        if (!name || !externalNames.has(name)) continue;
        const nameRow = title.closest(".vc-addon-name");
        if (!nameRow || nameRow.querySelector(`.${BADGE_CLASS}`)) continue;
        const badge = document.createElement("span");
        badge.className = BADGE_CLASS;
        badge.textContent = "GitHub · 外部来源";
        badge.title = "此插件来自 GitHub 外部仓库，不是 Equicord/Vencord 官方插件。请自行鉴别安全，只启用你信得过的代码。";
        Object.assign(badge.style, {
            padding: "0 6px",
            borderRadius: "8px",
            height: "16px",
            fontSize: "12px",
            lineHeight: "16px",
            fontWeight: "500",
            color: "#fff",
            background: "#6e5494",
            flexShrink: "0",
            whiteSpace: "nowrap"
        });
        nameRow.appendChild(badge);
    }
}

async function refreshExternalNames() {
    try {
        const result = await Native.list();
        externalNames = new Set(result.entries.map(e => e.name));
    } catch {
        externalNames = new Set();
    }
    applyBadges();
}

function ManagerCard() {
    const [url, setUrl] = useState(() => settings.store.lastRepoUrl ?? "");
    const [entries, setEntries] = useState<RegistryEntry[]>([]);
    const [candidates, setCandidates] = useState<PluginCandidate[]>([]);
    const [status, setStatus] = useState("");
    const [isError, setIsError] = useState(false);
    const [busy, setBusy] = useState(false);
    const [needsBootstrap, setNeedsBootstrap] = useState(false);
    const updatingAllRef = useRef(false);
    const [updateInfo, setUpdateInfo] = useState<Map<string, UpdateCheckEntry>>(
        () => new Map((lastUpdateCheck?.updates ?? []).map(u => [u.name, u]))
    );
    const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(lastUpdateCheck?.checkedAt ?? null);
    const [checking, setChecking] = useState(false);

    async function reload() {
        try {
            const result = await Native.list();
            setEntries(result.entries);
            externalNames = new Set(result.entries.map(e => e.name));
            applyBadges();
            if (!result.ok) {
                setIsError(true);
                setStatus(result.error);
            } else {
                setNeedsBootstrap(result.sourceRoot === null);
            }
        } catch (e) {
            setIsError(true);
            setStatus(`读取已安装列表失败：${e instanceof Error ? e.message : String(e)}（此插件需要桌面版源码构建的 Equicord/Vencord）`);
        }
    }

    useEffect(() => {
        void reload();
        void (async () => {
            const result = await runUpdateCheck();
            if (result) {
                setUpdateInfo(new Map(result.updates.map(u => [u.name, u])));
                setLastCheckedAt(result.checkedAt);
            }
        })();
        const timer = setInterval(async () => {
            const result = await runUpdateCheck();
            if (result) {
                setUpdateInfo(new Map(result.updates.map(u => [u.name, u])));
                setLastCheckedAt(result.checkedAt);
            }
        }, UPDATE_CHECK_INTERVAL_MS);
        return () => clearInterval(timer);
    }, []);

    // While an install/update runs, poll the native side for stage updates
    // (first use from a prebuilt zip downloads the source tree and installs
    // dependencies, which takes a while).
    useEffect(() => {
        if (!busy) return;
        const timer = setInterval(async () => {
            try {
                const p = await Native.getProgress();
                if (p.message && !updatingAllRef.current) setStatus(p.message);
            } catch { /* native side busy or gone; keep last status */ }
        }, 1000);
        return () => clearInterval(timer);
    }, [busy]);

    async function doInstall(targetUrl: string, subPath?: string, replaceConfirmed = false) {
        setBusy(true);
        setCandidates([]);
        setIsError(false);
        setStatus(needsBootstrap ? "第一次使用：正在自动下载源码、安装依赖并构建，可能需要几分钟，请不要关闭 Discord…" : "正在下载仓库并构建，可能需要一两分钟，请不要关闭 Discord…");
        try {
            const result = await Native.install(targetUrl, subPath, replaceConfirmed);
            if (result.ok) {
                setStatus(result.message);
                settings.store.lastRepoUrl = targetUrl;
                setUrl(targetUrl);
                if (result.needsRestart) showRestartBar("插件已获取并构建完成，重启 Discord 后生效。");
            } else if (result.needsReplaceConfirm) {
                const r = result.needsReplaceConfirm;
                setBusy(false);
                const confirmed = confirm(
                    `同名插件「${r.pluginName}」已经存在（src/userplugins/${r.dirName}）${r.existingRepoUrl ? `，之前来自 ${r.existingRepoUrl}` : "，不是本管理器安装的"}。\n\n确定要用下面这个仓库的版本替换它吗？\n\n${r.repoUrl}\n\n外部插件的代码会在你的 Discord 和电脑上运行，请确认这是你信得过的仓库。替换后自动重新构建，重启 Discord 后生效，原来的开关状态保留。`
                );
                if (confirmed) {
                    await doInstall(targetUrl, subPath, true);
                    return;
                }
                setIsError(true);
                setStatus(`已取消，没有替换「${r.pluginName}」。`);
            } else {
                setIsError(true);
                setStatus(result.error);
                if (result.candidates?.length) setCandidates(result.candidates);
            }
        } catch (e) {
            setIsError(true);
            setStatus(`安装失败：${e instanceof Error ? e.message : String(e)}`);
        } finally {
            setBusy(false);
            void reload();
        }
    }

    function onInstallClick() {
        const target = url.trim();
        if (!target) {
            setIsError(true);
            setStatus("先把 GitHub 仓库链接粘贴进来，例如 https://github.com/作者/仓库");
            return;
        }
        const confirmed = confirm(
            `确定要从这个仓库下载并安装插件吗？\n\n${target}\n\n外部插件的代码会在你的 Discord 和电脑上运行，和你本人操作没有区别。请确认这是你信得过的仓库。装好后默认不启用，重启后需手动开启。`
        );
        if (confirmed) void doInstall(target);
    }

    async function doUpdate(entry: RegistryEntry) {
        if (!confirm(`确定要更新「${entry.name}」吗？\n\n来源：${entry.repoUrl}\n\n会拉取仓库最新代码并重新构建，重启 Discord 后生效。`)) return;
        setBusy(true);
        setIsError(false);
        setStatus(`正在更新「${entry.name}」…`);
        try {
            const result = await Native.update(entry.name);
            setIsError(!result.ok);
            setStatus(result.ok ? result.message : result.error);
            if (result.ok && result.needsRestart) showRestartBar(`「${entry.name}」已更新，重启 Discord 后生效。`);
        } catch (e) {
            setIsError(true);
            setStatus(`更新失败：${e instanceof Error ? e.message : String(e)}`);
        } finally {
            setBusy(false);
            void reload();
        }
    }

    async function doCheckUpdates() {
        if (checking || busy) return;
        setChecking(true);
        setIsError(false);
        setStatus("正在检测更新：对比本地与仓库版本号…");
        try {
            const result = await Native.checkUpdates();
            if (!result.ok) {
                setIsError(true);
                setStatus("检测更新失败，请稍后再试。");
                return;
            }
            lastUpdateCheck = { checkedAt: result.checkedAt, updates: result.updates };
            setUpdateInfo(new Map(result.updates.map(u => [u.name, u])));
            setLastCheckedAt(result.checkedAt);
            const withUpdate = result.updates.filter(u => u.hasUpdate);
            const unknown = result.updates.filter(u => !u.remoteVersion);
            setIsError(false);
            setStatus(withUpdate.length > 0
                ? `检测完成：${withUpdate.length} 个插件有新版（${withUpdate.map(u => `${u.name} v${u.localVersion} → v${u.remoteVersion}`).join("、")}），点对应插件的更新按钮或一键更新全部。`
                : `检测完成：全部 ${result.updates.length} 个外部插件已是最新版。${unknown.length ? `（${unknown.length} 个仓库版本未查到：${unknown.map(u => u.name).join("、")}）` : ""}`);
            void reload();
        } catch (e) {
            setIsError(true);
            setStatus(`检测更新失败：${e instanceof Error ? e.message : String(e)}`);
        } finally {
            setChecking(false);
        }
    }

    async function doUpdateAll() {
        if (entries.length === 0) return;
        if (!confirm(`确定要一键更新全部 ${entries.length} 个外部插件吗？\n\n会把全部插件都重新装一遍最新版（已经是最新版的也重装），逐个拉取仓库代码并重新构建，可能需要几分钟，重启 Discord 后生效。`)) return;
        setBusy(true);
        updatingAllRef.current = true;
        setIsError(false);
        const succeeded: string[] = [];
        const failed: string[] = [];
        let anyNeedsRestart = false;
        try {
            for (let i = 0; i < entries.length; i++) {
                const entry = entries[i];
                setStatus(`一键更新中（${i + 1}/${entries.length}）：正在更新「${entry.name}」…`);
                try {
                    const result = await Native.update(entry.name);
                    if (result.ok) {
                        succeeded.push(entry.name);
                        if (result.needsRestart) anyNeedsRestart = true;
                    } else {
                        failed.push(`${entry.name}：${result.error}`);
                    }
                } catch (e) {
                    failed.push(`${entry.name}：${e instanceof Error ? e.message : String(e)}`);
                }
            }
            const summary = `一键更新完成：成功 ${succeeded.length} 个${succeeded.length ? `（${succeeded.join("、")}）` : ""}`
                + (failed.length ? `\n失败 ${failed.length} 个：\n${failed.join("\n")}` : "")
                + (anyNeedsRestart ? "\n重启 Discord 后生效。" : "");
            setIsError(failed.length > 0);
            setStatus(summary);
            if (anyNeedsRestart && succeeded.length > 0)
                showRestartBar(`已一键更新 ${succeeded.length} 个外部插件，重启 Discord 后生效。`);
        } finally {
            updatingAllRef.current = false;
            setBusy(false);
            void reload();
            void runUpdateCheck().then(result => {
                if (result) {
                    setUpdateInfo(new Map(result.updates.map(u => [u.name, u])));
                    setLastCheckedAt(result.checkedAt);
                }
            });
        }
    }

    async function doUninstall(entry: RegistryEntry) {
        if (!confirm(`确定要卸载「${entry.name}」吗？\n\n会删除 src/userplugins/${entry.dirName} 并重新构建，重启 Discord 后从插件列表消失。`)) return;
        setBusy(true);
        setIsError(false);
        setStatus(`正在卸载「${entry.name}」…`);
        try {
            const result = await Native.uninstall(entry.name);
            setIsError(!result.ok);
            setStatus(result.ok ? result.message : result.error);
            if (result.ok && result.needsRestart) showRestartBar(`「${entry.name}」已卸载，重启 Discord 后从插件列表消失。`);
        } catch (e) {
            setIsError(true);
            setStatus(`卸载失败：${e instanceof Error ? e.message : String(e)}`);
        } finally {
            setBusy(false);
            void reload();
        }
    }

    return (
        <div style={styles.card}>
            <div style={styles.title}>从 GitHub 获取插件</div>
            <div style={styles.warning}>
                ⚠ 外部插件的代码会在你的 Discord 和电脑上运行，只装信得过的仓库，自行鉴别安全。装好后默认不启用，重启后在下方插件列表搜索名称手动开启。
            </div>
            {needsBootstrap && (
                <div style={{ ...styles.muted, marginBottom: 12 }}>
                    当前是预构建包，还没有源码。第一次获取插件时会自动从 check134/Equicord-Plus 下载源码、安装依赖、构建并注入（需要电脑已装 Node.js 和 Git），之后就和源码版一样了。
                </div>
            )}
            <div style={styles.row}>
                <input
                    style={styles.input}
                    placeholder="粘贴 GitHub 仓库链接，如 https://github.com/作者/仓库"
                    value={url}
                    disabled={busy}
                    onChange={e => setUrl(e.currentTarget.value)}
                    onKeyDown={e => {
                        if (e.key === "Enter" && !busy) onInstallClick();
                    }}
                />
                {url && (
                    <button
                        style={{ ...styles.smallButton, height: 40, padding: "0 12px" }}
                        disabled={busy}
                        title="清空输入框和记住的仓库地址"
                        onClick={() => {
                            setUrl("");
                            settings.store.lastRepoUrl = "";
                        }}
                    >
                        清空
                    </button>
                )}
                <button style={{ ...styles.button, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={onInstallClick}>
                    {busy ? "处理中…" : "获取插件"}
                </button>
            </div>

            {candidates.length > 0 && (
                <div style={{ marginTop: 12 }}>
                    {candidates.map(c => {
                        const installed = entries.find(e => e.dirName === c.dirName || e.name === c.pluginName);
                        const localVersion = installed ? updateInfo.get(installed.name)?.localVersion ?? installed.version : null;
                        const isLatest = !!installed && !!c.version && localVersion === c.version;
                        return (
                        <div key={c.subPath} style={styles.entry}>
                            <div style={styles.entryInfo}>
                                <div>{c.pluginName}{c.version ? <span style={styles.muted}> v{c.version}</span> : null}
                                    <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 700, color: installed ? (isLatest ? "var(--text-positive, #23a55a)" : "var(--text-warning, #f0b232)") : "var(--text-muted, #949ba4)" }}>
                                        {installed ? (isLatest ? `已安装 v${localVersion} · 已是最新` : `已安装 v${localVersion ?? "?"} · 可更新`) : "未安装"}
                                    </span>
                                </div>
                                <div style={styles.muted}>目录：{c.subPath === "." ? "仓库根目录" : c.subPath}</div>
                            </div>
                            <button
                                style={{ ...styles.smallButton, opacity: isLatest ? 0.55 : 1 }}
                                disabled={busy || isLatest}
                                onClick={() => void doInstall(url.trim(), c.subPath)}
                            >
                                {installed ? (isLatest ? "已安装" : "更新") : "装这个"}
                            </button>
                        </div>
                        );
                    })}
                </div>
            )}

            {status && (
                <div style={{ ...styles.status, color: isError ? "var(--text-danger, #f23f43)" : "var(--text-positive, #23a55a)" }}>
                    {status}
                </div>
            )}

            {entries.length > 0 && (
                <div style={{ marginTop: 16 }}>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 4 }}>
                        <div style={{ fontWeight: 700, flex: 1 }}>
                            已安装的外部插件（{entries.length}）
                            {[...updateInfo.values()].filter(u => u.hasUpdate).length > 0 && (
                                <span style={{ color: "var(--text-warning, #f0b232)" }}>
                                    {" "}· {[...updateInfo.values()].filter(u => u.hasUpdate).length} 个有新版
                                </span>
                            )}
                            {lastCheckedAt && (
                                <span style={styles.muted}> · 每小时自动检查版本，上次 {new Date(lastCheckedAt).toLocaleTimeString()}</span>
                            )}
                        </div>
                        <button
                            style={{ ...styles.smallButton, height: 32, padding: "0 14px", opacity: busy || checking ? 0.6 : 1 }}
                            disabled={busy || checking}
                            title="立即对比本地与仓库版本号"
                            onClick={() => void doCheckUpdates()}
                        >
                            {checking ? "检测中…" : "检测更新"}
                        </button>
                        <button
                            style={{ ...styles.button, height: 32, padding: "0 14px", opacity: busy || checking ? 0.6 : 1 }}
                            disabled={busy || checking}
                            onClick={() => void doUpdateAll()}
                        >
                            {busy ? "处理中…" : "一键更新全部"}
                        </button>
                    </div>
                    {entries.map(entry => (
                        <div key={entry.dirName} style={styles.entry}>
                            <div style={styles.entryInfo}>
                                <div>{entry.name}{entry.version ? <span style={styles.muted}> v{entry.version}</span> : null} <span style={{ ...styles.muted, background: "#6e5494", color: "#fff", borderRadius: 8, padding: "0 6px" }}>GitHub · 外部来源</span></div>
                                <div>
                                    <a style={styles.link} href={entry.repoUrl} target="_blank" rel="noreferrer">{entry.repoUrl}</a>
                                </div>
                                <div style={styles.muted}>
                                    目录 src/userplugins/{entry.dirName} · 安装于 {new Date(entry.installedAt).toLocaleString()}
                                    {(() => {
                                        const info = updateInfo.get(entry.name);
                                        if (!info) return null;
                                        if (info.hasUpdate) return <span style={{ color: "var(--text-warning, #f0b232)", fontWeight: 700 }}> · 有新版 v{info.remoteVersion}（本地 v{info.localVersion}）</span>;
                                        if (info.localVersion && info.remoteVersion) return <span> · 已是最新 v{info.localVersion}</span>;
                                        if (info.localVersion) return <span> · 本地 v{info.localVersion}，仓库版本未查到</span>;
                                        return null;
                                    })()}
                                </div>
                            </div>
                            {(() => {
                                const info = updateInfo.get(entry.name);
                                // Version differs from the source repo: show the
                                // update button. Same version: already latest,
                                // no button (one-click update still reinstalls
                                // everything). Unknown version: keep the button.
                                if (info && info.localVersion && info.remoteVersion && !info.hasUpdate) return null;
                                return (
                                    <button
                                        style={info?.hasUpdate
                                            ? { ...styles.smallButton, background: "var(--text-warning, #f0b232)", color: "#000", fontWeight: 700 }
                                            : styles.smallButton}
                                        disabled={busy}
                                        onClick={() => void doUpdate(entry)}
                                    >
                                        {info?.hasUpdate ? `更新到 v${info.remoteVersion}` : "更新"}
                                    </button>
                                );
                            })()}
                            <button style={styles.smallButton} disabled={busy} onClick={() => void doUninstall(entry)}>卸载</button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function findPluginsTab(): HTMLElement | null {
    // The plugins tab is the settings tab containing the plugin grid /
    // info card; other Vencord tabs do not have these.
    const anchor = document.querySelector<HTMLElement>(".vc-plugins-info-card, .vc-plugins-grid");
    return anchor?.closest<HTMLElement>(".vc-settings-tab") ?? null;
}

function ensureInjected() {
    if (container && !document.contains(container)) {
        root?.unmount();
        root = null;
        container = null;
    }
    if (document.getElementById(CONTAINER_ID)) {
        applyBadges();
        return;
    }
    const tab = findPluginsTab();
    if (!tab) return;

    container = document.createElement("div");
    container.id = CONTAINER_ID;
    const infoCard = tab.querySelector(".vc-plugins-info-card");
    if (infoCard?.parentElement) infoCard.after(container);
    else tab.prepend(container);

    root = createRoot(container);
    root.render(<ManagerCard />);
    applyBadges();
}

function isRelevant(records: MutationRecord[]): boolean {
    for (const record of records) {
        const target = record.target instanceof Element ? record.target : record.target.parentElement;
        if (target?.closest(".vc-settings-tab")) return true;
        for (const added of record.addedNodes) {
            if (!(added instanceof Element)) continue;
            if (added.matches(".vc-settings-tab, .vc-plugins-info-card, .vc-plugins-grid")
                || added.querySelector(".vc-settings-tab, .vc-plugins-info-card, .vc-plugins-grid"))
                return true;
        }
        for (const removed of record.removedNodes) {
            if (removed instanceof Element && (removed.id === CONTAINER_ID || removed.querySelector?.(`#${CONTAINER_ID}`)))
                return true;
        }
    }
    return false;
}

function schedule(records: MutationRecord[]) {
    if (scheduled || !isRelevant(records)) return;
    scheduled = true;
    requestAnimationFrame(() => {
        scheduled = false;
        if (observer) ensureInjected();
    });
}

export default definePlugin({
    name: "GitHubPluginManager",
    description: "在插件页粘贴 GitHub 仓库链接即可下载外部插件到本地（默认不启用，带外部来源徽标，请自行鉴别安全）",
    searchTerms: ["GitHub", "插件市场", "外部插件", "plugin manager", "install plugin"],
    tags: ["Utility"],
    authors: [{ name: "Checkra", id: 0n }],
    settings,

    start() {
        void refreshExternalNames();
        void runUpdateCheck();
        updateCheckTimer = setInterval(() => void runUpdateCheck(), UPDATE_CHECK_INTERVAL_MS);
        ensureInjected();
        observer = new MutationObserver(schedule);
        observer.observe(document.body, { childList: true, subtree: true });
    },

    stop() {
        if (updateCheckTimer) clearInterval(updateCheckTimer);
        updateCheckTimer = null;
        observer?.disconnect();
        observer = null;
        scheduled = false;
        root?.unmount();
        root = null;
        container?.remove();
        container = null;
        document.querySelectorAll(`.${BADGE_CLASS}`).forEach(el => el.remove());
        document.getElementById(RESTART_BAR_ID)?.remove();
        externalNames = new Set();
    }
});
