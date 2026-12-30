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

import * as DataStore from "@api/DataStore";
import { PlainSettings, Settings } from "@api/Settings";
import { relaunch } from "@utils/native";
import definePlugin from "@utils/types";
import { saveFile } from "@utils/web";
import { createRoot, React, useEffect, useRef, useState } from "@webpack/common";

import Plugins from "~plugins";

const PLUGIN_NAME = "PluginBackup";
const STORE_KEY = "PluginBackup_snapshots";
const CONTAINER_ID = "vc-plugin-backup";
const RESTART_BAR_ID = "vc-plugin-backup-restart-bar";

interface Snapshot {
    id: string;
    name: string;
    createdAt: number;
    /** plugin name -> full settings entry (enabled + config) */
    plugins: Record<string, { enabled: boolean; [key: string]: any; }>;
}

function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value ?? null)) as T;
}

function enabledCount(snapshot: Snapshot): number {
    return Object.values(snapshot.plugins).filter(p => p.enabled).length;
}

function captureSnapshot(name: string): Snapshot {
    const plugins: Snapshot["plugins"] = {};
    for (const plugin of Object.values(Plugins)) {
        const entry = PlainSettings.plugins[plugin.name];
        const enabled = entry?.enabled ?? plugin.required ?? plugin.enabledByDefault ?? false;
        // Only record plugins that are on or have any saved config, to keep
        // snapshots small; everything else is implicitly off with defaults.
        if (!enabled && !entry) continue;
        plugins[plugin.name] = { ...clone(entry ?? {}), enabled: !!enabled };
    }
    return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name,
        createdAt: Date.now(),
        plugins
    };
}

async function loadSnapshots(): Promise<Snapshot[]> {
    const list = await DataStore.get<Snapshot[]>(STORE_KEY);
    return Array.isArray(list) ? list : [];
}

async function saveSnapshots(list: Snapshot[]) {
    await DataStore.set(STORE_KEY, list);
}

function isValidSnapshot(value: any): value is Snapshot {
    return !!value
        && typeof value === "object"
        && typeof value.createdAt === "number"
        && !!value.plugins
        && typeof value.plugins === "object"
        && Object.values(value.plugins).every(
            (p: any) => !!p && typeof p === "object" && typeof p.enabled === "boolean"
        );
}

function restoreSnapshot(snapshot: Snapshot) {
    // Plugins in the snapshot: restore enabled state and config exactly.
    for (const [name, entry] of Object.entries(snapshot.plugins)) {
        Settings.plugins[name] = clone(entry);
    }
    // Plugins currently on but not in the snapshot were off (or absent)
    // back then: turn them off, but keep their config so nothing is lost.
    for (const plugin of Object.values(Plugins)) {
        if (plugin.name in snapshot.plugins) continue;
        const entry = PlainSettings.plugins[plugin.name];
        if (entry?.enabled) Settings.plugins[plugin.name] = { ...clone(entry), enabled: false };
    }
    // Never let a restore switch this plugin off, or the user loses the
    // way back. It was on when any snapshot was taken anyway.
    const self = PlainSettings.plugins[PLUGIN_NAME];
    Settings.plugins[PLUGIN_NAME] = { ...clone(self ?? {}), enabled: true };
}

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
    muted: { color: "var(--text-muted, #949ba4)", fontSize: 12 }
};

function BackupCard() {
    const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
    const [name, setName] = useState("");
    const [status, setStatus] = useState("");
    const [isError, setIsError] = useState(false);
    const [busy, setBusy] = useState(false);
    const fileRef = useRef<HTMLInputElement>(null);

    async function reload() {
        try {
            setSnapshots(await loadSnapshots());
        } catch (e) {
            setIsError(true);
            setStatus(`读取快照失败：${e instanceof Error ? e.message : String(e)}`);
        }
    }

    useEffect(() => {
        void reload();
    }, []);

    async function persist(list: Snapshot[], okMessage: string) {
        setBusy(true);
        try {
            await saveSnapshots(list);
            setSnapshots(list);
            setIsError(false);
            setStatus(okMessage);
        } catch (e) {
            setIsError(true);
            setStatus(`保存失败：${e instanceof Error ? e.message : String(e)}`);
        } finally {
            setBusy(false);
        }
    }

    function onCreate() {
        const snapshot = captureSnapshot(name.trim() || `快照 ${new Date().toLocaleString()}`);
        setName("");
        void persist(
            [snapshot, ...snapshots],
            `已创建快照「${snapshot.name}」：启用 ${enabledCount(snapshot)} 个插件，共记录 ${Object.keys(snapshot.plugins).length} 个插件的开关和配置。`
        );
    }

    function onRestore(snapshot: Snapshot) {
        const confirmed = confirm(
            `确定要恢复快照「${snapshot.name}」吗？\n\n`
            + `创建时间：${new Date(snapshot.createdAt).toLocaleString()}\n`
            + `快照里启用了 ${enabledCount(snapshot)} 个插件。\n\n`
            + "恢复会把每个插件的开关和配置改回快照时的样子；现在开着、快照里没有的插件会被关掉（配置保留）。\n"
            + "恢复后需要重启 Discord 才生效。建议先给当前状态建一个快照，方便反悔。"
        );
        if (!confirmed) return;
        try {
            restoreSnapshot(snapshot);
            setIsError(false);
            setStatus(`已恢复快照「${snapshot.name}」，重启 Discord 后生效。`);
            showRestartBar(`已恢复插件快照「${snapshot.name}」，重启 Discord 后生效。`);
        } catch (e) {
            setIsError(true);
            setStatus(`恢复失败：${e instanceof Error ? e.message : String(e)}`);
        }
    }

    function onDelete(snapshot: Snapshot) {
        if (!confirm(`确定要删除快照「${snapshot.name}」吗？删了就找不回来了。`)) return;
        void persist(snapshots.filter(s => s.id !== snapshot.id), `已删除快照「${snapshot.name}」。`);
    }

    function onExport(snapshot: Snapshot) {
        const confirmed = confirm(
            `确定要导出快照「${snapshot.name}」为 JSON 文件吗？\n\n`
            + "⚠ 快照里包含每个插件的全部配置，可能有 API Key、Token 等敏感信息。"
            + "导出的文件不要发给别人，也不要传到公开的地方。"
        );
        if (!confirmed) return;
        const date = new Date(snapshot.createdAt).toISOString().slice(0, 10);
        saveFile(new File(
            [JSON.stringify({ type: "equicord-plugin-backup", version: 1, snapshot }, null, 2)],
            `plugin-backup-${date}.json`,
            { type: "application/json" }
        ));
        setIsError(false);
        setStatus(`已导出快照「${snapshot.name}」。文件含插件配置，可能有 API Key 等敏感信息，请妥善保管。`);
    }

    async function onImportFile(file: File) {
        try {
            const parsed = JSON.parse(await file.text());
            const snapshot = parsed?.type === "equicord-plugin-backup" ? parsed.snapshot : parsed;
            if (!isValidSnapshot(snapshot)) {
                setIsError(true);
                setStatus("导入失败：这不是有效的插件快照 JSON 文件。");
                return;
            }
            const imported: Snapshot = {
                ...snapshot,
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                name: snapshot.name || `导入的快照 ${new Date(snapshot.createdAt).toLocaleString()}`
            };
            await persist(
                [imported, ...snapshots],
                `已导入快照「${imported.name}」：启用 ${enabledCount(imported)} 个插件。点「恢复」才会真正应用。`
            );
        } catch (e) {
            setIsError(true);
            setStatus(`导入失败：${e instanceof Error ? e.message : String(e)}`);
        }
    }

    return (
        <div style={styles.card}>
            <div style={styles.title}>插件备份快照</div>
            <div style={styles.warning}>
                ⚠ 快照会保存每个插件的开关状态和全部配置，配置里可能有 API Key、Token 等敏感信息。导出的 JSON 文件不要发给别人。
            </div>
            <div style={styles.row}>
                <input
                    style={styles.input}
                    placeholder="快照名字（可不填，默认用当前时间）"
                    value={name}
                    disabled={busy}
                    onChange={e => setName(e.currentTarget.value)}
                    onKeyDown={e => {
                        if (e.key === "Enter" && !busy) onCreate();
                    }}
                />
                <button style={{ ...styles.button, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={onCreate}>
                    创建快照
                </button>
                <button
                    style={{ ...styles.button, background: "var(--button-secondary-background, #4e5058)", opacity: busy ? 0.6 : 1 }}
                    disabled={busy}
                    onClick={() => fileRef.current?.click()}
                >
                    导入 JSON
                </button>
                <input
                    ref={fileRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: "none" }}
                    onChange={e => {
                        const file = e.currentTarget.files?.[0];
                        e.currentTarget.value = "";
                        if (file) void onImportFile(file);
                    }}
                />
            </div>

            {status && (
                <div style={{ ...styles.status, color: isError ? "var(--text-danger, #f23f43)" : "var(--text-positive, #23a55a)" }}>
                    {status}
                </div>
            )}

            {snapshots.length === 0
                ? <div style={{ ...styles.muted, marginTop: 12 }}>还没有快照。点「创建快照」把当前启用了哪些插件、每个插件的配置存下来。</div>
                : (
                    <div style={{ marginTop: 16 }}>
                        <div style={{ fontWeight: 700, marginBottom: 4 }}>快照（{snapshots.length}）</div>
                        {snapshots.map(snapshot => (
                            <div key={snapshot.id} style={styles.entry}>
                                <div style={styles.entryInfo}>
                                    <div>{snapshot.name}</div>
                                    <div style={styles.muted}>
                                        {new Date(snapshot.createdAt).toLocaleString()} · 启用 {enabledCount(snapshot)} 个插件 · 共记录 {Object.keys(snapshot.plugins).length} 个
                                    </div>
                                </div>
                                <button style={styles.smallButton} disabled={busy} onClick={() => onRestore(snapshot)}>恢复</button>
                                <button style={styles.smallButton} disabled={busy} onClick={() => onExport(snapshot)}>导出</button>
                                <button style={styles.smallButton} disabled={busy} onClick={() => onDelete(snapshot)}>删除</button>
                            </div>
                        ))}
                    </div>
                )}
        </div>
    );
}

let observer: MutationObserver | null = null;
let scheduled = false;
let root: ReturnType<typeof createRoot> | null = null;
let container: HTMLDivElement | null = null;

function findPluginsTab(): HTMLElement | null {
    const anchor = document.querySelector<HTMLElement>(".vc-plugins-info-card, .vc-plugins-grid");
    return anchor?.closest<HTMLElement>(".vc-settings-tab") ?? null;
}

function ensureInjected() {
    if (container && !document.contains(container)) {
        root?.unmount();
        root = null;
        container = null;
    }
    if (document.getElementById(CONTAINER_ID)) return;
    const tab = findPluginsTab();
    if (!tab) return;

    container = document.createElement("div");
    container.id = CONTAINER_ID;
    // Sit below the GitHub manager card when it is present, else right
    // after the info card, matching the manager's placement.
    const manager = tab.querySelector("#vc-github-plugin-manager");
    const infoCard = tab.querySelector(".vc-plugins-info-card");
    if (manager) manager.after(container);
    else if (infoCard?.parentElement) infoCard.after(container);
    else tab.prepend(container);

    root = createRoot(container);
    root.render(<BackupCard />);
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
    name: PLUGIN_NAME,
    description: "备份当前启用了哪些插件和每个插件的配置，创建快照，可恢复、导出和导入 JSON",
    searchTerms: ["备份", "快照", "backup", "snapshot", "导出配置", "恢复插件"],
    tags: ["Utility"],
    authors: [{ name: "Checkra", id: 0n }],

    start() {
        ensureInjected();
        observer = new MutationObserver(schedule);
        observer.observe(document.body, { childList: true, subtree: true });
    },

    stop() {
        observer?.disconnect();
        observer = null;
        scheduled = false;
        root?.unmount();
        root = null;
        container?.remove();
        container = null;
        document.getElementById(RESTART_BAR_ID)?.remove();
    }
});
