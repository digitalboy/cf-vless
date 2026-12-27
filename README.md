# cf-vless — 极简、透明、可读的 Cloudflare VLESS Worker

[简体中文](README.md) | [English](README.en.md) | [فارسی](README.fa.md) | [Русский](README.ru.md)

> 专为 **FlClash（ClashMeta / Mihomo）** 与现代 Cloudflare 技术栈（**`cf` CLI 1.4.0 + Secrets Store**）打造的极简 **`VLESS + WebSocket + TLS`** 实现。
>
> **不混淆、不藏私、不依赖第三方订阅转换，打包仅 ~14 KiB（gzip ~5 KiB），每一个字节你都能自己看懂和审计。**

---

## 为什么要做这个版本？

网上流传的 Cloudflare 代理脚本普遍存在几个痛点：
- **动辄几千行甚至几百 KB 混淆代码**，塞满 HTML 面板、复制脚本和十几种协议模板，普通开发者根本看不懂里面干了什么。
- **仍停留在旧版 Wrangler 配置和硬编码 UUID**，没有跟上 Cloudflare 最新的 `cf` CLI 和 Secrets Store 体系。
- **依赖作者维护的公共优选域名**，随时可能失效或波动。

这个仓库只做一件事：**把多余的壳全部剥掉，留下一份干净、现代、可审计、5 分钟能跑起来的极简 VLESS Worker。**

| 对比项 | 常见开源整合版 | 本项目（`cf-vless`） |
| :--- | :--- | :--- |
| 源码体积 | ~2,465 行（明文 74 KB / 混淆 446 KB） | 极简单一入口（构建后 **~14 KiB / gzip ~5 KiB**） |
| 协议范围 | VLESS / Trojan / Socks5 / NAT64 大杂烩 | 专注 **`VLESS + WS + TLS`**（FlClash 原生支持） |
| 订阅输出 | HTML 网页 + sing-box + 通用 + Clash | 仅保留极简 **`/<uuid>/clash`** YAML 接口 |
| 密钥管理 | 源码硬编码或明文环境变量 | **Cloudflare Secrets Store** 账号级加密存储 |
| 部署工具 | 旧版 `wrangler` | **`cf` CLI（1.4.0）** + `@cloudflare/vite-plugin` 2.x |
| 可读性 | Unicode 转义 / 强混淆 / 全局可变状态 | 清晰中文注释、无全局并发串号、踩坑全记录 |

---

## 工作原理（3 步看懂）

```mermaid
flowchart LR
    A["FlClash 客户端"] -->|"TLS + WebSocket (443)"| B["Cloudflare Worker<br/>(edge.example.com)"]
    B -->|"1. 校验 Secrets Store UUID<br/>2. 解析 VLESS 目标地址"| C{"目标网站类型"}
    C -->|"非 Cloudflare 站点<br/>(Google / GitHub / YouTube)"| D["直连目标服务器"]
    C -->|"Cloudflare 托管站点<br/>(X / ChatGPT)"| E["ProxyIP 中转"]
```

1. **建立加密通道**：客户端通过标准 HTTPS（443 端口）与 Worker 建立 WebSocket 长连接。
2. **验明身份与地址**：Worker 读取 Secrets Store 中的 `VLESS_UUID`，校验请求头并解析目标域名/端口。
3. **代为转发并回传**：普通网站直接通过 `cloudflare:sockets` 连接；Cloudflare 托管站点在直连无回包时自动回退到 `proxyip`。

---

## 目录结构

```text
.
├── README.md
└── minimal/
    ├── _worker.js                   # 核心 VLESS + WS + TCP + DNS(DoH) + /<uuid>/clash 订阅
    ├── cloudflare.config.example.ts # cf 1.4.0 配置模板（复制为 cloudflare.config.ts，已 gitignore）
    ├── vite.config.ts               # @cloudflare/vite-plugin 2.x 构建配置
    ├── package.json                 # dev / build / check / deploy 脚本
    ├── flclash.example.yaml         # 独立 FlClash 本地配置模板
    ├── README.md                    # 精简维护手册
    └── .gitignore                   # 自动忽略 cloudflare.config.ts / node_modules / .cloudflare
```

---

## 5 分钟部署指南

### 1. 环境准备
- Node.js `>= 22.18`
- 一个托管在 Cloudflare 上的**自定义域名**（强烈建议绑定二级域名，原生 `workers.dev` 在部分网络环境下容易被拦截）
- 全局安装官方 `cf` CLI：
  ```bash
  npm install --global cf@latest
  cf --version
  cf auth login
  ```

### 2. 在 Secrets Store 中创建 UUID
1. 生成一个随机 UUID（PowerShell 示例）：
   ```powershell
   [guid]::NewGuid().ToString()
   ```
2. 在 Cloudflare 控制台 **Secrets Store**（或通过 `cf secrets-store`）创建一个名为 `VLESS_UUID`、Scope 为 **`workers`** 的 Secret，记录你的 **Store ID**。

> 使用 `cf` CLI 创建时注意：请求体必须是 JSON 数组 `[{"name":"VLESS_UUID","value":"<你的UUID>","scopes":["workers"]}]`。

### 3. 配置项目
```bash
git clone https://github.com/digitalboy/cf-vless.git
cd cf-vless/minimal
npm install
cp cloudflare.config.example.ts cloudflare.config.ts
```

编辑 `minimal/cloudflare.config.ts`（该文件已被 `.gitignore` 忽略，不会误提交）：
- `domains`：改为你的自定义二级域名，例如 `["edge.your-domain.com"]`
- `VLESS_UUID.storeId`：填入你的 Secrets Store ID
- `proxyip`：用于访问 X、ChatGPT 等 Cloudflare 托管站点（可留空，或填入可用 ProxyIP / 你自己的 VPS）

### 4. 预演检查与部署
```bash
npm run check    # 执行 cf deploy --dry-run，确认打包与绑定无误
npm run deploy   # 执行 cf deploy 正式部署
```

### 5. 导入 FlClash
在 FlClash 中新增订阅 URL：
```text
https://<你的域名>/<你的UUID>/clash
```
也可以直接参考 [minimal/flclash.example.yaml](minimal/flclash.example.yaml) 进行本地配置。

---

## 环境变量与绑定说明

| 名称 | 类型 | 必填 | 说明 |
| :--- | :--- | :--- | :--- |
| `VLESS_UUID` | Secrets Store 绑定 | **推荐** | 运行时通过 `await env.VLESS_UUID.get()` 读取 |
| `uuid` | 普通环境变量 / Secret | 可选 | 未绑定 Secrets Store 时的回退（支持英文逗号分隔多个） |
| `proxyip` | 环境变量 | 可选 | 全局回退 ProxyIP（格式：`host` / `host:port` / `[ipv6]` / `[ipv6]:port`） |
| `nodes` | 环境变量 | 可选 | `/<uuid>/clash` 输出的节点列表（英文逗号分隔，默认 5 个 CF 官方 443 系 IP） |
| `doh_url` | 环境变量 | 可选 | UDP 53 端口 DNS 查询转发地址（默认 `https://cloudflare-dns.com/dns-query`） |

**单节点覆盖 ProxyIP**：在 Clash 节点的 `ws-opts.path` 中填入 `/pyip=example.com:443?ed=2048`，即可仅对该节点生效。

---

## 实测踩坑记录（省你几小时）

1. **`compatibilityDate` 较新时 WebSocket 二进制帧可能是 `Blob`**
   - 在 `2026-12-27` 等较新兼容日期下，二进制消息可能没有 `.byteLength` 和 `.buffer`。
   - 本项目已显式设置 `server.binaryType = "arraybuffer"` 并通过 `toArrayBuffer()` 兼容 `Blob` / `ArrayBufferView`。
2. **`@cloudflare/config 1.0.0` 的绑定字段名是 `env`**
   - 不是 `bindings`；使用 `bindings.secretsStoreSecret(...)` 时需放在 `worker.env` 下。
3. **`cf 1.4.0` 构建需要 Vite 插件**
   - 直接跑 `cf deploy --dry-run` 若缺少 `@cloudflare/vite-plugin` 会报 `No Cloudflare dev server is installed`。
4. **FlClash 规则写法避坑**
   - ClashMeta / Mihomo 中 `DOMAIN` 是精确匹配，不会展开 `*` 通配符；匹配主域名及子域名必须使用 `DOMAIN-SUFFIX`（且末尾不要带 `/`）。
5. **“鸡生蛋”部署问题**
   - 若你当前正走着**未配置 `proxyip` 的本节点**，部署时请求 `api.cloudflare.com` 可能会 `fetch failed`；临时切到其他节点或直连即可完成部署。

---

## 理性提醒与适用边界

- **关于安全性上限**：Cloudflare Workers 仅支持 HTTP/WebSocket 入站，不支持 Reality / XTLS-Vision / Hysteria 2。它的优势是**零服务器成本、部署简单**；如果追求更高抗封锁上限，请考虑自建海外 VPS 跑 `VLESS + Reality`。
- **关于明文特征检测**：本仓库保留明文可读源码以便审计与学习；Cloudflare 仍可能随时调整规则导致 **Error 1101**，届时可自行在本地构建阶段加入混淆。
- **关于公共 ProxyIP**：第三方公共 ProxyIP 随时可能失效。如果某天 **Google 正常但 X / ChatGPT 打不开**，通常是 ProxyIP 失效了，更换 `cloudflare.config.ts` 中的 `proxyip` 重新部署即可。
- **关于隐私**：请务必保持你的 `cloudflare.config.ts` 在 `.gitignore` 中，不要把自己的域名、UUID 或 Secrets Store ID 提交到公开仓库。

---

## 致谢

核心协议实现灵感与社区参考来自开源项目：
- [EDtunnel](https://github.com/3Kmfi6HP/EDtunnel)
- [Cloudflare-vless-trojan](https://github.com/yonggekkk/Cloudflare-vless-trojan)
- [Cloudflare `cf` CLI & Secrets Store Docs](https://developers.cloudflare.com/cf/)

---

## 开源协议

本项目采用 [MIT License](LICENSE) 开源。

