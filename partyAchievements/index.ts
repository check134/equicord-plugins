import definePlugin from "@utils/types";
import { Toasts } from "@webpack/common";

export default definePlugin({
    name: "PartyAchievements",
    description: "一键解锁全部派对模式成就（本地成就，写入后重启 Discord 生效）",
    authors: [{ name: "Checkra", id: 0n }],
    start() {
        try {
            const key = "PoggermodeAchievementStore";
            const raw = localStorage.getItem(key);
            const data = raw ? JSON.parse(raw) : { _state: { unlockedAchievements: {} }, _version: 0 };
            data._state ??= {};
            data._state.unlockedAchievements ??= {};
            let added = 0;
            for (let i = 0; i < 20; i++) {
                if (!data._state.unlockedAchievements[i]) {
                    data._state.unlockedAchievements[i] = { achievementId: i, dateUnlocked: Date.now() + i * 100 };
                    added++;
                }
            }
            localStorage.setItem(key, JSON.stringify(data));
            if (added > 0) Toasts.show({ message: `派对模式成就已解锁 ${added} 个，重启 Discord 后查看`, type: Toasts.Type.SUCCESS, id: Toasts.genId() });
        } catch (e) {
            Toasts.show({ message: `派对模式成就解锁失败：${e instanceof Error ? e.message : String(e)}`, type: Toasts.Type.FAILURE, id: Toasts.genId() });
        }
    }
});
