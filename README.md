# 百词斩助手 Web

百词斩助手的网页端项目。

它的目标是把浏览器里的查词、选词翻译、收藏同步、Anki 导出、学习复习等能力整合到一个 Web 界面里，方便用户在电脑上使用百词斩相关功能。

## 功能简介

- 选词翻译：选中网页单词后查看释义
- 单词搜索：搜索单词详情内容
- 收藏同步：同步收藏/取消收藏到百词斩
- Anki 导出：导出单词到 Anki
- 学习复习：在浏览器中背单词
- 英语学习 Agent：选择词书并规划路线，准备单词资料和 AI 用法，完成拼写、翻译批改与例句听写，支持分词书进度恢复

## 设计参考

其他页面参照新版 Agent 风格实现时，见 [Learning Agent 页面设计风格与复用规范](docs/learning-agent-design-style.md)，包含配色、排版、组件尺寸、暗色主题和响应式规则。

## 本地开发

在 Web 项目运行 `npm ci`，随后运行 `npm run dev`。在 `english-learning-agent` 项目运行 `npm ci` 和 `npm run dev`。浏览器访问 `http://localhost:5173`，登录后从用户菜单进入「英语学习 Agent」。

| 浏览器请求 | Vite 转发目标 | 可选覆盖项 |
| --- | --- | --- |
| `/api/*` | `https://www.baicizhan-helper.cn`，去掉 `/api` 前缀 | `API_PROXY_TARGET` |
| `/agent/*` | `http://127.0.0.1:18034/api/learning-agent/*` | `LEARNING_AGENT_PROXY_TARGET` |

Web 和 Agent 在开发时默认使用线上 Proxy。两者应使用同一个 Proxy，保证浏览器登录后签发的凭证能用于 Agent 的档案查询。

如需联调三个本地服务，先按 `baicizhan-helper-proxy` 的说明启动 Proxy（`127.0.0.1:18033`），再在各自项目目录启动 Web 和 Agent。

```sh
# baicizhan-helper-web
API_PROXY_TARGET=http://127.0.0.1:18033 npm run dev

# english-learning-agent
BAICIZHAN_HELPER_API_BASE_URL=http://127.0.0.1:18033 npm run dev
```

如需持久化本地覆盖，在 Web 根目录使用 `.env.development.local`，在 Agent 根目录使用 `.env`。修改后重启对应服务。开发环境可用 `curl http://localhost:5173/agent/health` 检查 Agent 转发。

Agent 页面点击“开始学习”按路线固定本批未学词；初始化只准备当前词，资料及 AI 内容就绪后立即进入 `/page/learning-agent/study`。学习当前词时只预加载紧邻的下一词，切换环节不会重复生成，后续单词在学习时逐词准备。切到尚未就绪的单词时显示 loading，成功后自动展示；预加载失败不打断当前学习，进入失败词后可重试该词。音频和例句图片文件仍按现有方式加载，预加载只提前准备资料、媒体地址及 AI 内容。

学习按单词依次完成基础信息、逐个搭配、拼写、全组翻译批改、例句听写。翻译接受语义通顺的同义表达，四类评语展示后均可继续，也可修改重交。缺失媒体资源可明确跳过对应环节，学习完成与错误次数由服务端准确计数；尚在准备资料的单词不会被跳过或提前计为完成。

每本词书分别保存未完成批次：首页显示“继续学习”和真实已学数。数量/路线变化下批生效，换书再切回可继续，数量为零也可恢复已有批次。输入即时保存本地草稿、一秒防抖上传，失焦或页面内退出立即保存；刷新恢复校验会话版本，多页面冲突提供重新加载入口。发音沿用英美偏好，测试阶段提供重播按钮。接口、缓存升级和提交去重规则见 [Agent README](../english-learning-agent/README.md#新词学习与进度恢复)。

## 生产部署

```sh
npm ci
npm run build
```

将 `dist/` 的内容发布到 Nginx 的站点目录，默认 `/opt/baicizhan-helper-web`。站点配置使用 `baicizhan-helper-proxy` 仓库的 `deploy/nginx.conf`。如果站点已有 HTTPS，在现有的 HTTPS 虚拟主机中合并路由和请求头配置。

| 同域请求 | Nginx 处理方式 |
| --- | --- |
| `/`、`/page/*`、静态资源 | 读取 `dist/`。直接打开或刷新 `/page/*` 时回退到 `index.html` |
| `/agent/*` | 转给本机 Agent（`127.0.0.1:18034`） |
| 普通接口，例如 `/userInfo`、`/booksInfo` | 保留路径并转给本机 Proxy（`127.0.0.1:18033`） |

Agent 在生产使用 `npm start`，默认通过本机 Proxy 验证用户。加载 Nginx 配置前先运行 `nginx -t`，部署后检查同域的 `/agent/health` 以及 `/page/learning-agent`。

本次功能更新应先部署 Agent，使 v2 内容、学习会话、逐词准备和批改 SSE 接口可用，再发布 Web。保留并备份 Agent 的持久 SQLite 文件；`/agent/` 代理须关闭缓冲并允许十分钟长连接。已有完整资源批次与未完成准备的批次可继续恢复。
