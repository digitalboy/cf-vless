# 极简 VLESS + WS + TLS（面向 FlClash）

本目录是从原仓库中抽离出来的**最小可读版本**，移除了：
- HTML 配置页面与复制脚本
- Trojan / Socks5 / NAT64 套壳等无关协议与脚本
- sing-box、通用节点等其他订阅模板
- 多平台测速二进制与旧版 iSH 安装包

仅保留：
- [`_worker.js`](file:///c:/DavidCode/cloudflare-vless-trojan/minimal/_worker.js)：核心 VLESS + WebSocket + TCP + DNS(DoH) 转发逻辑 + 极简 `/<uuid>/clash` 订阅接口（共 515 行，原版为 2,465 行）
- [`flclash.example.yaml`](file:///c:/DavidCode/cloudflare-vless-trojan/minimal/flclash.example.yaml)：独立 FlClash 本地配置模板（含规则写法避坑说明）

---

## 一、环境变量

部署时在 Cloudflare Worker 设置中配置以下变量（建议 `uuid` 使用 secret）：

| 变量名 | 是否必填 | 说明 |
| :--- | :--- | :--- |
| `uuid` | **强烈建议** | 你的 VLESS UUID（支持英文逗号分隔多个） |
| `proxyip` | 可选 | 全局回退 ProxyIP（格式：`host`、`host:port`、`[ipv6]`、`[ipv6]:port`），用于访问 X、ChatGPT 等 CF 托管站点 |
| `nodes` | 可选 | `/<uuid>/clash` 返回的节点列表（英文逗号分隔，默认使用 5 个 CF 官方 443 系 IP） |
| `doh_url` | 可选 | UDP 53 端口 DNS 转发地址，默认 `https://cloudflare-dns.com/dns-query` |

### 接口说明
- **Clash 订阅**：`https://<你的域名>/<uuid>/clash`
- **单节点覆盖 ProxyIP**：在 Clash 节点的 `ws-opts.path` 中写 `/pyip=example.com:443?ed=2048`

---

## 二、使用 `cf` CLI（不再推荐新项目用 Wrangler）

本目录已初始化为 **`cf 1.4.0` + `@cloudflare/vite-plugin` 2.x + `vite` 8.x** 项目（无任何 `wrangler.*` 文件）：
- [`cloudflare.config.example.ts`](file:///c:/DavidCode/cloudflare-vless-trojan/minimal/cloudflare.config.example.ts)：配置模板，使用前复制为 `cloudflare.config.ts`（已加入 `.gitignore`，避免泄露个人域名和 Secrets Store ID）
- [`vite.config.ts`](file:///c:/DavidCode/cloudflare-vless-trojan/minimal/vite.config.ts)：`cf 1.4.0` 构建委托插件配置
- [`package.json`](file:///c:/DavidCode/cloudflare-vless-trojan/minimal/package.json)：提供 `dev` / `build` / `check` / `deploy` 脚本

常用命令（在 `minimal/` 目录下运行）：
```powershell
npm run check                                       # 等价于 cf deploy --dry-run（已验证通过：12.94 KiB / gzip 4.69 KiB）
npm run dev                                         # 本地开发调试
cf deploy --secrets-file .env.secrets               # 部署并随版本上传 secrets（推荐在此放入 uuid）
```

> 经验教训：`cf 1.4.0` 执行 `cf deploy --dry-run` 时必须安装 Cloudflare 构建/开发插件（如 `@cloudflare/vite-plugin` 2.x + `vite`），否则会报 `No Cloudflare dev server is installed`。

---

## 三、理性风险提示（必看）

1. **Error 1101 / 代码特征检测风险**：原仓库明确标注明文 `_worker.js` 容易触发 Cloudflare 检测。建议把本目录的 `_worker.js` 当作**干净可读源码**，实际公网部署前按需做混淆或验证测试。
2. **ProxyIP 失效风险**：公共 ProxyIP 随时可能不可用；访问不了 X/ChatGPT 等 CF 站点时，优先排查 `proxyip`。
3. **规则写法提醒**：FlClash（ClashMeta / Mihomo）中 `DOMAIN` 是精确匹配，不会解析 `*` 通配符；匹配子域名请使用 `DOMAIN-SUFFIX`（不要在域名末尾加 `/`）。
