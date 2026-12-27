# Cloudflare VLESS Minimal（面向 FlClash）

精简自开源项目，移除了 Trojan、Socks5/HTTP、HTML 面板、多平台测速二进制与旧版 iSH 安装包，仅保留面向 **FlClash（ClashMeta / Mihomo）** 的极简 **`VLESS + WebSocket + TLS`** Worker 实现，并使用 **`cf` CLI（1.4.0）** 与 **Cloudflare Secrets Store** 管理。

## 目录结构

```text
.
├── README.md
└── minimal/
    ├── _worker.js                   # 核心 VLESS + WS + TCP + DNS(DoH) + /<uuid>/clash 订阅
    ├── cloudflare.config.example.ts # cf 1.4.0 配置模板（复制为 cloudflare.config.ts 使用，已 gitignore）
    ├── vite.config.ts               # @cloudflare/vite-plugin 2.x 构建配置
    ├── package.json                 # dev / build / check / deploy 脚本
    ├── flclash.example.yaml         # 独立 FlClash 本地配置模板
    ├── README.md                    # 详细环境变量与维护说明
    └── .gitignore
```

## 快速开始

```powershell
cd minimal
npm install
Copy-Item cloudflare.config.example.ts cloudflare.config.ts
# 编辑 cloudflare.config.ts，填入你的自定义域名、Secrets Store ID 和 proxyip

npm run check    # 构建与 dry-run 预演检查（cf deploy --dry-run）
npm run dev      # 本地开发调试
npm run deploy   # 部署到 Cloudflare（cf deploy）
```

### FlClash 订阅地址

部署完成后，在 FlClash 中导入：

```text
https://<你的域名>/<你的UUID>/clash
```

> 若后续更新了 `minimal/_worker.js` 后遇到“正在走本节点导致 `api.cloudflare.com` 上传失败”，临时切到其他节点或直连后再执行 `cf deploy` 即可。

## 关键经验与风险提示

1. **`compatibilityDate` 与 `Blob` 问题**：较新兼容日期（如 `2026-12-27`）下，Workers 的 `WebSocket` 二进制消息可能默认以 `Blob` 抵达（无 `.byteLength` / `.buffer`）；代码中已显式设置 `server.binaryType = "arraybuffer"` 并通过 `toArrayBuffer()` 兜底。
2. **`@cloudflare/config 1.0.0` 字段名**：绑定字段是 `env`（不是 `bindings`）。
3. **明文 VLESS 风险**：当前明文版实测可用，但 Cloudflare 仍可能随时调整特征检测规则；如将来出现 Error 1101，需考虑混淆构建。
4. **公共 `ProxyIP` 稳定性**：第三方公共中转随时可能失效；若将来 X/ChatGPT 访问失败而 Google 正常，更换 `cloudflare.config.ts` 中的 `proxyip` 并重新部署即可（有条件建议用自己的海外 VPS）。
