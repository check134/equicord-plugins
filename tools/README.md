# 汉化审计工具

## 当前推荐工具

```bash
# 在仓库根目录；Equicord 源码需已 pnpm install（audit 使用它的 TypeScript）
node tools/audit-ui.mjs ../Equicord --out tools/output/current
node tools/verify-runtime.mjs ../Equicord
```

- `audit-ui.mjs`：只读扫描 `src/plugins`、`src/equicordplugins`、`src/components`、`src/utils`、`src/api`、`src/shared` 的 `.ts/.tsx`。提取对象字段与 JSX 属性、JSX 文本、通知/弹窗正文、模板字符串和 JSX 混排节点；与 `translations.ts` 的 `uiTranslations` / `pluginDescriptionTranslations` 及 `index.ts` 的 `PATTERNS` 对照。输出在 `tools/output/`，不入库。
- `verify-runtime.mjs`：用 esbuild 打包 `vencordZhCN/index.ts` 到内存，以桩替换 Vencord API，在 Node 中调用真实 `lookup()` 并断言 `autoTranslateMissingV2` 默认仍为 `false`。不启动 Discord。
- 静态候选不等于最终界面：格式名、品牌名、示例文本、内部标识及由整句模板消费的片段需人工剔除或单独处理。

## 1.0.20 实测记录（2026-01-02）

- 上游基线：`Equicord/Equicord` main `47f43a596c07a44da8d99e457960f0e705c2e516`；`src/plugins` 166 + `src/equicordplugins` 223 = 389 个目录（含 `_api`、`_core` 等内部目录）。
- AST 扫描：1,143 个源码文件；静态候选 4,083 条，其中 3,992 条命中词典、91 条未命中（含非文案候选；这是候选命中数，不等于真实 DOM 全量验收）。动态发现：385 个节点 = 224 个字符串模板 + 161 个 JSX 混排节点。另有 225 个字面量因不含双字母英文、纯符号/数字或已是中文被过滤。
- 动态模拟：对 224 个字符串模板人工约束取值，生成 396 个具体字符串；389 个能由词典或 435 条运行时 PATTERNS 翻译，7 个未命中是 5 条聊天命令输出、1 个 React 内部 `displayName`、1 个代码块演示文本（有意不译）。
- 解析器修正：JSX 属性中的表达式先解包 `JSXExpression`，不再漏掉 `title={`${name} details`}` 一类动态标题。
- 仍未处理：161 个 JSX 混排节点中有 111 个含英文片段（含重复片段及纯样式/代码样例，未逐条折算为独立条数）。React 会把混排句拆成多个文本节点，按整句写的词典/PATTERNS 不会自动命中；其中部分片段已由现有碎片词典覆盖，但未做真实 DOM 验收。因此 1.0.20 **不是全量完成**。
- 未进行真实 Discord 客户端启动、逐插件截图或右键菜单/悬停提示实测；只验证 AST 覆盖、Node 桩冒烟、Equicord 类型检查与 standalone 构建。

## 旧工具：tools/export-dictionary.mjs —— 正则版初筛

扫描 Vencord / Equicord 源码，提取全部用户可见英文，与现有汉化词典
（`vencordZhCN/translations.ts`）比对，列出还没翻译的。Node 直接跑，
无第三方依赖。

## 用法

```bash
# 在本仓库根目录，Equicord/Vencord 源码放在上一级时可省略参数
node tools/export-dictionary.mjs ../Equicord

# 可选参数
node tools/export-dictionary.mjs <源码目录> --dict <词典路径> --out <输出目录>
# 源码目录也可以用环境变量 VENCORD_SRC 指定
```

## 输出（默认 tools/output/，不进 git）

- `all-strings.json`：全部提取到的英文 + 分类 + 出处文件 + 是否已译
- `untranslated.json`：词典里没有的
- `untranslated.md`：按插件/文件分组的人读清单，带数量统计

## 提取规则

扫描源码 `src/` 下的 `plugins`、`equicordplugins`、`components`、`utils`、
`api`、`shared`（.ts/.tsx，跳过 .d.ts 和 userplugins）：

1. 对象字段 `description` / `displayName` / `label` / `title` / `subtitle` /
   `header` / `placeholder` 的字符串字面量。`definePluginSettings` 块内
   记为「插件设置项」，`definePlugin` 顶层 description 记为「插件简介」，
   其余记为「界面字段」。`name` 字段不提取（插件名故意不译，保持可搜索）。
2. JSX 属性 `placeholder` / `title` / `aria-label` / `label`。
3. JSX 文本节点（`>English text<`）。
4. `showToast` / `showNotification` 的第一个字符串参数。

## 过滤规则

丢弃：不含两个连续英文字母、长度 < 3、URL/路径/邮箱/颜色值、纯符号数字、
代码标识符（camelCase / snake_case / kebab-case、全小写键名、全大写常量）、
代码片段（含 `&&`、`=>` 等）、已含中文的字符串。单个首字母大写单词
（如 Plugins）保留，多为界面标题。含 `${}` 插值的模板字符串单独计数跳过
（运行时拼接，词典匹配不上）。

## 旧工具局限

- 设置项没写 `displayName` 时，界面标题由键名自动生成，源码里没有英文
  原句，提取不到，要靠实机截图补。
- 动态拼接的句子提取不到；JSX 文本是正则抓的，偶有误抓/漏抓，
  清单是「待译候选」，翻译前扫一眼。
- 分类是启发式的（如命令的 description 也会算进「插件简介」）。
