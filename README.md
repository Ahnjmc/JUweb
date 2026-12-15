# 墨迹 (JUweb) — 个人博客

零外部依赖的静态博客。文章数据在构建期写成静态 HTML，**关闭 JavaScript 也能完整阅读**；运行时不加载任何 CDN、框架或字体服务。

站点采用 **纸本刻度（Paper & Rule）** 风格：近中性纸墨、零彩色强调色、单栏 40rem 中轴、双线权重发丝线分隔、Instrument Sans + Inter 本地自托管字体。历经 Newsprint → 深色科技风 → Swiss Grid → Janis Ahn 风格多轮改版，2026-12-15 定稿为当前的极简单栏风格。信息结构仍是 Index-First。**已移除浏览器内的文章编辑模块**，网站不提供后台，发布流程收敛为「编辑 JSON → 构建 → 提交」。

## 快速开始

需要 Node.js ≥ 18（仅用于本地预览、构建与测试；部署后不需要）。

```bash
npm start          # 本地预览 http://localhost:8080/
npm run build      # 由 data/articles.json 生成 index.html、page/*.html、posts/*.html、sitemap.xml
npm test           # 核心逻辑单元测试
```

也可用任意静态服务器（如 `python3 -m http.server 8080`）。不要用 `file://` 直接打开：ES Modules 会被浏览器拦截。

## 发布文章

**没有管理后台**。文章是仓库里的文件，发布只有一条路径：

1. 编辑 `data/articles.json`（字段见下），把 `version` 加一、`updatedAt` 改为当天日期。
2. 运行 `npm run build`。
3. 提交并推送仓库，GitHub Pages 自动发布。

> 同步到部署仓库时**必须全量拷 `posts/`**，不能只拷新增的那一篇：期号写在每一篇文章页的报头与页脚，`version` 加一后全部文章页都会变。只拷新文章会让旧文章页停留在上一期。

`index.html` 与 `posts/*.html` 是**生成物**，请改 `templates/` 下的模板或 `data/articles.json`，不要直接改生成页。

## 数据结构

```json
{
  "version": 2,
  "updatedAt": "2026-11-11",
  "articles": [
    {
      "id": 1,
      "title": "文章标题",
      "excerpt": "归档页的一行摘要",
      "date": "2024-01-01",
      "category": "技术",
      "tags": ["Python", "入门"],
      "content": "<p>支持有限 HTML 的正文</p>"
    }
  ]
}
```

- `version`：期号，显示在报头与页脚；每次发布递增。
- `id`：正整数且唯一，决定文章页文件名 `posts/<id>.html`。
- `date`：`YYYY-MM-DD`，归档按日期倒序。
- `content`：构建期经白名单消毒后写入静态正文，浏览器端 `js/post.js` 再做一次 DOM 消毒。`<script>`、`<iframe>`、`on*`、`javascript:` 等一律移除。

归档每页 7 篇；超过时构建脚本会生成 `page/2.html` 等分页与对应 sitemap 条目。

## 目录结构

```
├── index.html          生成物：报头 + 首屏 + 文章归档 + 刊记 band（关于合并页脚）
├── posts/              生成物：每篇文章一个独立静态页
├── page/               生成物：归档分页（文章超过 7 篇时出现）
├── float-controls.preview.html  两枚悬浮按钮的八态预览（noindex）
├── templates/
│   ├── index.html      首页 / 分页模板
│   ├── post.html       文章页模板
│   └── controls.html   两枚悬浮按钮的共享片段
├── css/
│   ├── tokens.css      设计令牌（近中性纸墨、双线权重、双字体栈、单栏中轴、间距刻度）
│   ├── fonts.css       本地字体声明（Instrument Sans / Inter 变量 woff2）
│   ├── float-controls.css  圆形悬浮按钮（实底高对比描边 + 八态）
│   └── style.css       页面样式（单栏中轴、纯文字清单行、文章正文）
├── js/
│   ├── core.js         纯函数：数据规范化、分页、日期、白名单消毒规则
│   ├── ui.js           主题切换、年份、提示条
│   ├── controls.js     两枚悬浮控件的共享逻辑
│   ├── app.js          首页渐进增强（主题 + 控件）
│   ├── post.js         文章页渐进增强（二次消毒 + 控件）
│   └── sanitize.js     浏览器 DOM 白名单消毒
├── data/articles.json  唯一内容源
├── media/bgyy.mp3      背景音乐（preload="none"，点击才加载）
├── build.mjs           静态页生成器
├── server.mjs          零依赖本地服务器
├── tests/              核心逻辑单元测试
├── design.md           设计系统（纸本刻度：令牌、单栏中轴、清单行、文章页排版）
├── favicon.svg / robots.txt / sitemap.xml
└── spec.md / checklist.md / tasks.md
```

## 设计系统

- **主题**：纸本刻度（Paper & Rule）。近中性纸墨（色度 ≤0.008，视觉仍是黑白灰），**零彩色强调色**；双线权重——发丝线 14% + 主刻线（浅 56% / 深 48%）分隔，直角、无卡片、无阴影、无渐变。深色为纸墨互换而非反转。
- **形态**：Index-First。**单栏中轴**（首页与文章页共用 40rem ≈ 640px，中文约 37 字一行）；文章清单每行纯文字三行「日期 → 标题 → 摘要」，日期等宽对齐像目录刻度；无右栏、无缩略图、无标签竖排（2026-12-15「极致减法」改版）。首屏 DRGJU 字标链接到 GitHub 主页（新标签打开）。**固定快速翻页** `.float-pager`：宽屏在右侧留白垂直居中、竖排「‹ 页码 ›」，窄屏收在右下回顶按钮上方，无需滑到页尾换页；页尾文字分页保留。
- **文章页**：单栏中轴，**正文定宽**（40rem ≈ 640px，17px / 1.8）；**标题区、代码块与表格以中轴为中心扩展到 `--measure-wide`（1040px）**。标题区为「期号刻度 + 主标题/副标题两栏」：两位期号左侧竖线刻度，标题按中英冒号由 `splitTitle()` 拆成主标题（`text-wrap: balance`，左对齐不拉伸）与副标题（灰色小一档），不用 justify；窄屏期号收成横排、标题自然折行。代码块用 `--color-code-bg` 独立底色 + 主刻线顶边 + `--font-mono` 等宽栈，**右上角有复制按钮**（运行时注入，点击复制代码并反馈）；表格为发丝线网格，表内文字 `--text-md`（14.5px）、英文/代码 `0.95em`（约 13.8px），窄屏横向滚动、首列固定 8rem。**文章目录**由 h2/h3 生成、点击平滑滚动并随阅读高亮：宽屏（≥87.5rem）固定在正文栏外左侧，中小屏改为右下角悬浮按钮 + 点击弹出的面板（位于回顶按钮上方，点条目/遮罩/ESC 收起），全宽度可用。
- **字体**：内容级用 **Instrument Sans**（Diatype 的开源替代），UI 级小字用 **Inter**，均为本地自托管的变量 woff2（30KB / 48KB 拉丁子集），中文回退 PingFang SC / 微软雅黑。**不请求 Google Fonts 或任何字体服务**。
- **主题切换**：**默认浅色**（纸面 `#FBFAF8`），报头「深色 / 浅色」按钮切换；深色纸墨互换、代码表面抬升。选择写入 `localStorage`（`juweb:theme`），模板在 CSS 生效前用内联脚本恢复，避免刷新与站内跳转时闪烁。
- **悬浮控件**：左下圆形音乐按钮为**单按钮切换**（播放/暂停共用一枚，图标与 `aria-pressed` 同步，`preload="none"` 点击才加载）；右下圆形回到顶部按钮（页首隐藏，滚动超过 240px 出现，点击回顶后保持隐藏）。两者使用实底 + 高对比描边，深色模式有独立令牌，八态齐全；样式与逻辑见 `css/float-controls.css` / `js/controls.js`，八态预览见 `float-controls.preview.html`。
- **可访问性**：`skip-link`、即时焦点环、`aria-pressed` / `aria-current`、`prefers-reduced-motion` 回退、语义化标题层级。

## 部署

GitHub Pages 指向仓库根目录（`main`）。canonical、OG URL 与 sitemap 使用 `https://drgju.github.io/JUweb/`；换域名时同步修改 `build.mjs` 的 `SITE_URL`、模板中的 canonical 与 `robots.txt`。

## 已知限制

- 无后端、无评论、无搜索、无浏览器内编辑；文章改动必须本地构建后提交。
- 文章页是长文，字数不受营销页的篇幅预算约束。
- 本机无 Chromium 内核浏览器，未做像素级渲染验证；已验证范围为构建、单元测试、CSS 令牌引用与 HTTP 资源可达性，目视复核项见 `checklist.md`。
- GitHub Pages 的 CDN 缓存约 10 分钟，刚推送后可能仍看到旧版本。
