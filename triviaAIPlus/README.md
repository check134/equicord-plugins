# TriviaAIPlus

用 AI 帮你回答问题。右键消息 →「用 AI 回答」，答案自动回复、填进聊天栏，或以机器人消息发出。

基于 Equicord 内置 TriviaAI 插件修改（GPL-3.0，原作者 yash），改动：

- 请求改走主进程（native），绕开 CORS。原版在渲染进程直接 fetch，
  很多中转站（如 mengxiapi）不返回跨域头，会被浏览器拦下报错
  `blocked by CORS policy`；修改版没这个问题。
- 界面、设置项、右键菜单全部中文。
- 默认系统提示词改中文，回复简体中文。

和内置 TriviaAI 不要同时开启，右键菜单会出现两个。

## 怎么用

1. 在管理器粘贴插件仓库地址，点选 TriviaAIPlus 获取，重启 Discord。
2. 插件列表搜 TriviaAIPlus 打开开关，点齿轮填三样：
   - API Key：你中转站的 Key
   - 模型：中转站模型列表里真有的模型名，一字不差
   - Endpoint：OpenAI 兼容地址，如 `https://mengxiapi.com/v1/chat/completions`
3. 右键任意消息 →「用 AI 回答」。

注意：这是桌面版插件（要用 native），网页版用不了。
消息内容会发给你填的 Endpoint 对应的服务商，介意就别开。
