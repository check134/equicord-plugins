# TranslateDeepLX

翻译消息，支持 DeepLX（免费）、Google 翻译、DeepL 和 Kagi。

基于 Equicord / Vencord 官方内置插件 **Translate**
（`src/plugins/translate`，作者 Ven、AshtonMemer、koish1，GPL-3.0）
修改，新增 DeepLX 服务选项，其余功能与官方版一致：
右键消息翻译、聊天栏翻译按钮、发送前自动翻译。

## 怎么用 DeepLX

1. 打开 https://connect.linux.do ，登录 Linux.do 账号，复制你的
   DeepLX Api Key。
2. Discord 设置 → 插件，搜索 `TranslateDeepLX` 打开开关，
   点齿轮进设置。
3. Service 选「DeepLX（免费）- 需要填写 Key」。
4. DeepLX Key 那一栏**只填 Key**，不要填完整地址。
   插件会自动拼成 `https://api.deeplx.org/<Key>/translate` 调用。
   （误粘完整地址也能自动提取 Key，但推荐只填 Key。）
5. 右键任意消息 → Translate，即可翻译。

注意：和官方内置 Translate 插件功能重复，**两个不要同时开启**，
否则会出现两个翻译按钮。用这个就把官方 Translate 关掉。

## 说明

- DeepLX 是 Linux.do 提供的免费 DeepL 翻译服务，Key 与你的
  Linux.do 账号绑定，不要分享给别人。
- DeepLX 失败（服务超时 524、连不上、Key 无效、请求太频繁等）时，
  会自动切 Google 翻译并弹窗提示简短原因，不影响使用。
- 没填 Key 时会自动切回 Google 翻译。
- 收到的消息默认译成简体中文，发出的默认译成英文；
  可在聊天栏翻译按钮的设置弹窗里改。
