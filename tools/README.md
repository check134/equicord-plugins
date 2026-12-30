# tools/export-dictionary.mjs —— 自动导出全部词典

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

## 局限

- 设置项没写 `displayName` 时，界面标题由键名自动生成，源码里没有英文
  原句，提取不到，要靠实机截图补。
- 动态拼接的句子提取不到；JSX 文本是正则抓的，偶有误抓/漏抓，
  清单是「待译候选」，翻译前扫一眼。
- 分类是启发式的（如命令的 description 也会算进「插件简介」）。
