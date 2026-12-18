import { defineConfig } from "vitepress";
import { version } from "../../package.json";

const DOCS_VERSION = `v${version}`;

// Keep in sync with the generated manifest: `npm run build && node dist/manifest.js /tmp/manifest.json`
// then read `.toolCount` (same number as the rows in docs/**/tools/reference.md).
const TOOL_COUNT = 185;

const enNav = [
  { text: "Guide", link: "/getting-started/credentials" },
  { text: "Platforms", link: "/platforms/claude-desktop" },
  { text: "Tools", link: "/tools/reference" },
  { text: DOCS_VERSION, link: "/changelog" },
  { text: "Cloud", link: "https://mcp-telegram.com" },
];

const ruNav = [
  { text: "Руководство", link: "/ru/getting-started/credentials" },
  { text: "Платформы", link: "/ru/platforms/claude-desktop" },
  { text: "Инструменты", link: "/ru/tools/reference" },
  { text: DOCS_VERSION, link: "/ru/changelog" },
  { text: "Облако", link: "https://mcp-telegram.com" },
];

const zhNav = [
  { text: "指南", link: "/zh/getting-started/credentials" },
  { text: "平台", link: "/zh/platforms/claude-desktop" },
  { text: "工具", link: "/zh/tools/reference" },
  { text: DOCS_VERSION, link: "/zh/changelog" },
  { text: "云版本", link: "https://mcp-telegram.com" },
];

const enSidebar = [
  {
    text: "Getting Started",
    items: [
      { text: "Get API Credentials", link: "/getting-started/credentials" },
      { text: "Installation", link: "/getting-started/installation" },
      { text: "Login", link: "/getting-started/login" },
    ],
  },
  {
    text: "Platforms",
    items: [
      { text: "Claude Desktop", link: "/platforms/claude-desktop" },
      { text: "Claude Code", link: "/platforms/claude-code" },
      { text: "Cursor / VS Code", link: "/platforms/cursor" },
      { text: "ChatGPT", link: "/platforms/chatgpt" },
      { text: "Mastra", link: "/platforms/mastra" },
    ],
  },
  {
    text: "Guides",
    items: [
      { text: "Summarize Unread Messages", link: "/guides/read-unread" },
      { text: "Search Messages", link: "/guides/search-messages" },
      { text: "Manage Groups", link: "/guides/manage-groups" },
      { text: "Stickers", link: "/guides/stickers" },
      { text: "Multiple Accounts", link: "/guides/multiple-accounts" },
    ],
  },
  {
    text: "Reference",
    items: [
      { text: `All Tools (${TOOL_COUNT})`, link: "/tools/reference" },
      { text: "Changelog", link: "/changelog" },
      { text: "Troubleshooting", link: "/troubleshooting" },
      { text: "FAQ", link: "/faq" },
    ],
  },
];

const ruSidebar = [
  {
    text: "Начало работы",
    items: [
      { text: "Получение API ключей", link: "/ru/getting-started/credentials" },
      { text: "Установка", link: "/ru/getting-started/installation" },
      { text: "Вход", link: "/ru/getting-started/login" },
    ],
  },
  {
    text: "Платформы",
    items: [
      { text: "Claude Desktop", link: "/ru/platforms/claude-desktop" },
      { text: "Claude Code", link: "/ru/platforms/claude-code" },
      { text: "Cursor / VS Code", link: "/ru/platforms/cursor" },
      { text: "ChatGPT", link: "/ru/platforms/chatgpt" },
      { text: "Mastra", link: "/ru/platforms/mastra" },
    ],
  },
  {
    text: "Руководства",
    items: [
      { text: "Непрочитанные сообщения", link: "/ru/guides/read-unread" },
      { text: "Поиск сообщений", link: "/ru/guides/search-messages" },
      { text: "Управление группами", link: "/ru/guides/manage-groups" },
      { text: "Стикеры", link: "/ru/guides/stickers" },
      { text: "Несколько аккаунтов", link: "/ru/guides/multiple-accounts" },
    ],
  },
  {
    text: "Справочник",
    items: [
      { text: `Все инструменты (${TOOL_COUNT})`, link: "/ru/tools/reference" },
      { text: "Список изменений", link: "/ru/changelog" },
      { text: "Решение проблем", link: "/ru/troubleshooting" },
      { text: "FAQ", link: "/ru/faq" },
    ],
  },
];

const zhSidebar = [
  {
    text: "快速开始",
    items: [
      { text: "获取 API 凭证", link: "/zh/getting-started/credentials" },
      { text: "安装", link: "/zh/getting-started/installation" },
      { text: "登录", link: "/zh/getting-started/login" },
    ],
  },
  {
    text: "平台",
    items: [
      { text: "Claude Desktop", link: "/zh/platforms/claude-desktop" },
      { text: "Claude Code", link: "/zh/platforms/claude-code" },
      { text: "Cursor / VS Code", link: "/zh/platforms/cursor" },
      { text: "ChatGPT", link: "/zh/platforms/chatgpt" },
      { text: "Mastra", link: "/zh/platforms/mastra" },
    ],
  },
  {
    text: "使用指南",
    items: [
      { text: "汇总未读消息", link: "/zh/guides/read-unread" },
      { text: "搜索消息", link: "/zh/guides/search-messages" },
      { text: "管理群组", link: "/zh/guides/manage-groups" },
      { text: "贴纸", link: "/zh/guides/stickers" },
      { text: "多账户", link: "/zh/guides/multiple-accounts" },
    ],
  },
  {
    text: "参考",
    items: [
      { text: `所有工具 (${TOOL_COUNT})`, link: "/zh/tools/reference" },
      { text: "更新日志", link: "/zh/changelog" },
      { text: "故障排除", link: "/zh/troubleshooting" },
      { text: "常见问题", link: "/zh/faq" },
    ],
  },
];

const base = "/mcp-telegram/";

export default defineConfig({
  // Titled "Self-Hosted Docs", not plain "Telegram MCP Server", on purpose.
  // This site (mcp-telegram.github.io) documents running the OSS server
  // yourself; mcp-telegram.com is the hosted product. Both used to target the
  // identical string "Telegram MCP Server", so we competed with ourselves for
  // one query while ranking ~17th on it — two weak pages instead of one strong
  // one. The content genuinely differs (install/CLI/tool reference here vs
  // signup/quickstart there), so a cross-site canonical would be wrong; naming
  // each for what it actually is, is the honest fix.
  title: "Telegram MCP Server — Self-Hosted Docs",
  description: `Self-hosting docs for the open-source Telegram MCP Server: install the npm package or Docker image, log in over MTProto and wire it into Claude, ChatGPT, Cursor or Codex. ${TOOL_COUNT} userbot tools: messages, media, reactions, polls, stories. For the hosted version see mcp-telegram.com.`,
  base,
  head: [
    [
      "link",
      {
        rel: "icon",
        type: "image/svg+xml",
        href: "/mcp-telegram/logo.svg",
      },
    ],
    [
      "script",
      {},
      `
      (function() {
        var base = document.querySelector('base')?.getAttribute('href') || '${base}';
        var stripped = base.replace(/\\/$/, '');
        var path = window.location.pathname;
        if (path.replace(/\\/$/, '') === stripped || path === base) {
          var lang = (navigator.language || navigator.userLanguage || 'en').toLowerCase();
          if (lang.startsWith('ru')) {
            window.location.replace(base + 'ru/');
          } else if (lang.startsWith('zh')) {
            window.location.replace(base + 'zh/');
          }
        }
      })();
      `,
    ],
  ],
  locales: {
    root: {
      label: "English",
      lang: "en",
      themeConfig: {
        nav: enNav,
        sidebar: enSidebar,
      },
    },
    ru: {
      label: "Русский",
      lang: "ru",
      title: "Telegram MCP Server — документация по self-hosted",
      description: `Документация по самостоятельному запуску open-source Telegram MCP Server: установка npm-пакета или Docker-образа, вход по MTProto, подключение к Claude, ChatGPT, Cursor и Codex. ${TOOL_COUNT} инструментов userbot: сообщения, медиа, реакции, опросы, истории. Облачная версия — на mcp-telegram.com.`,
      themeConfig: {
        nav: ruNav,
        sidebar: ruSidebar,
        outline: { label: "На этой странице" },
        lastUpdated: { text: "Обновлено" },
        docFooter: { prev: "Назад", next: "Далее" },
        editLink: {
          pattern: "https://github.com/mcp-telegram/mcp-telegram/edit/main/docs/:path",
          text: "Редактировать на GitHub",
        },
      },
    },
    zh: {
      label: "中文",
      lang: "zh-CN",
      title: "Telegram MCP Server — 自托管文档",
      description: `开源 Telegram MCP Server 的自托管文档：安装 npm 包或 Docker 镜像，通过 MTProto 登录，并接入 Claude、ChatGPT、Cursor 或 Codex。${TOOL_COUNT} 个 userbot 工具：消息、媒体、表情回应、投票、快拍。托管版本请访问 mcp-telegram.com。`,
      themeConfig: {
        nav: zhNav,
        sidebar: zhSidebar,
        outline: { label: "本页目录" },
        lastUpdated: { text: "最后更新" },
        docFooter: { prev: "上一页", next: "下一页" },
        editLink: {
          pattern: "https://github.com/mcp-telegram/mcp-telegram/edit/main/docs/:path",
          text: "在 GitHub 上编辑",
        },
      },
    },
  },
  themeConfig: {
    logo: "/logo.svg",
    socialLinks: [
      { icon: "github", link: "https://github.com/mcp-telegram/mcp-telegram" },
      {
        icon: "npm",
        link: "https://www.npmjs.com/package/@overpod/mcp-telegram",
      },
    ],
    editLink: {
      pattern: "https://github.com/mcp-telegram/mcp-telegram/edit/main/docs/:path",
      text: "Edit this page on GitHub",
    },
    search: {
      provider: "local",
    },
    footer: {
      message: "Released under the MIT License.",
      copyright: "© 2025 overpod",
    },
  },
});
