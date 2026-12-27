# cf-vless — Minimal, Transparent, Readable Cloudflare VLESS Worker

[简体中文](README.md) | [English](README.en.md) | [فارسی](README.fa.md) | [Русский](README.ru.md)

> A minimal **`VLESS + WebSocket + TLS`** implementation built for **FlClash (ClashMeta / Mihomo)** using the modern Cloudflare stack (**`cf` CLI 1.4.0 + Secrets Store**).
>
> **No obfuscation, no third-party subscription converters, ~14 KiB bundled (~5 KiB gzip). Every single line is readable and auditable.**

---

## Why This Minimal Version?

Common Cloudflare proxy scripts on GitHub often suffer from:
- **Thousands of lines or hundreds of KB of obfuscated JS**, cluttered with HTML panels, copy scripts, and multiple redundant protocol templates.
- **Outdated Wrangler configs and hardcoded UUIDs**, instead of Cloudflare's modern `cf` CLI and Secrets Store.
- **Reliance on third-party public CDN domains** that may fail or fluctuate at any time.

This repository focuses on one thing: **stripping away the bloat to leave a clean, modern, auditable VLESS Worker you can deploy in 5 minutes.**

| Aspect | Typical All-in-One Scripts | `cf-vless` |
| :--- | :--- | :--- |
| Size | ~2,465 lines (74 KB plain / 446 KB obfuscated) | Single minimal entrypoint (**~14 KiB / ~5 KiB gzip**) |
| Protocols | VLESS / Trojan / Socks5 / NAT64 mix | Focused on **`VLESS + WS + TLS`** (native FlClash support) |
| Subscriptions | HTML page + sing-box + generic + Clash | Minimal **`/<uuid>/clash`** YAML endpoint only |
| Secret Management | Hardcoded or plain env vars | **Cloudflare Secrets Store** account-level encrypted secret |
| Deployment CLI | Legacy `wrangler` | **`cf` CLI (1.4.0)** + `@cloudflare/vite-plugin` 2.x |
| Readability | Unicode escapes / heavy obfuscation / mutable globals | Clean comments, no shared mutable state, documented pitfalls |

---

## How It Works (3 Steps)

```mermaid
flowchart LR
    A["FlClash Client"] -->|"TLS + WebSocket (443)"| B["Cloudflare Worker<br/>(edge.example.com)"]
    B -->|"1. Verify Secrets Store UUID<br/>2. Parse VLESS target"| C{"Destination Type"}
    C -->|"Non-Cloudflare sites<br/>(Google / GitHub / YouTube)"| D["Direct connection"]
    C -->|"Cloudflare-hosted sites<br/>(X / ChatGPT)"| E["ProxyIP fallback"]
```

1. **Encrypted tunnel**: The client connects to the Worker over standard HTTPS (port 443) and upgrades to WebSocket.
2. **Auth & routing**: The Worker reads `VLESS_UUID` from Secrets Store, validates the header, and parses the target host/port.
3. **Relay traffic**: Regular destinations connect directly via `cloudflare:sockets`. Cloudflare-hosted sites fall back to `proxyip` when a direct connection returns no data.

---

## Project Structure

```text
.
├── README.md                        # Chinese documentation
├── README.en.md                     # English documentation
├── README.fa.md                     # Persian documentation
├── README.ru.md                     # Russian documentation
├── LICENSE                          # MIT License
└── minimal/
    ├── _worker.js                   # Core VLESS + WS + TCP + DNS(DoH) + /<uuid>/clash
    ├── cloudflare.config.example.ts # cf 1.4.0 template (copy to cloudflare.config.ts, gitignored)
    ├── vite.config.ts               # @cloudflare/vite-plugin 2.x config
    ├── package.json                 # dev / build / check / deploy scripts
    ├── flclash.example.yaml         # Standalone FlClash local config template
    ├── README.md                    # Concise maintenance guide
    └── .gitignore                   # Ignores cloudflare.config.ts / node_modules / .cloudflare
```

---

## 5-Minute Deployment Guide

### 1. Prerequisites
- Node.js `>= 22.18`
- A **custom domain** on Cloudflare (strongly recommended: a subdomain bypasses default `workers.dev` blocking in many networks)
- Install the official `cf` CLI globally:
  ```bash
  npm install --global cf@latest
  cf --version
  cf auth login
  ```

### 2. Create `VLESS_UUID` in Secrets Store
1. Generate a random UUID (PowerShell example):
   ```powershell
   [guid]::NewGuid().ToString()
   ```
2. In Cloudflare Dashboard **Secrets Store** (or via `cf secrets-store`), create a secret named `VLESS_UUID` with scope **`workers`**, and note your **Store ID**.

> Note when creating via `cf` CLI: the API request body must be a JSON array: `[{"name":"VLESS_UUID","value":"<your-uuid>","scopes":["workers"]}]`.

### 3. Configure the Project
```bash
git clone https://github.com/digitalboy/cf-vless.git
cd cf-vless/minimal
npm install
cp cloudflare.config.example.ts cloudflare.config.ts
```

Edit `minimal/cloudflare.config.ts` (already ignored by `.gitignore`):
- `domains`: set your custom subdomain, e.g. `["edge.your-domain.com"]`
- `VLESS_UUID.storeId`: your Secrets Store ID
- `proxyip`: fallback ProxyIP for Cloudflare-hosted sites like X and ChatGPT (optional; use your own VPS or a working ProxyIP)

### 4. Dry-Run Check & Deploy
```bash
npm run check    # Runs cf deploy --dry-run to verify bundle and bindings
npm run deploy   # Runs cf deploy
```

### 5. Import into FlClash
Add the subscription URL in FlClash:
```text
https://<your-domain>/<your-uuid>/clash
```
Or use [minimal/flclash.example.yaml](minimal/flclash.example.yaml) as a standalone local profile.

---

## Environment Variables & Bindings

| Name | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `VLESS_UUID` | Secrets Store binding | **Recommended** | Read at runtime via `await env.VLESS_UUID.get()` |
| `uuid` | Env var / Worker secret | Optional | Fallback when Secrets Store is not bound (comma-separated supported) |
| `proxyip` | Env var | Optional | Global fallback ProxyIP (`host`, `host:port`, `[ipv6]`, or `[ipv6]:port`) |
| `nodes` | Env var | Optional | Comma-separated server list for `/<uuid>/clash` (defaults to 5 official CF 443 IPs) |
| `doh_url` | Env var | Optional | DoH endpoint for UDP port 53 DNS queries (default `https://cloudflare-dns.com/dns-query`) |

**Per-node ProxyIP override**: Set `ws-opts.path` in Clash to `/pyip=example.com:443?ed=2048` to override `proxyip` for that node only.

---

## Real-World Pitfalls (Tested)

1. **WebSocket binary frames may arrive as `Blob` on newer `compatibilityDate`**
   - On compatibility dates such as `2026-12-27`, binary WebSocket messages may lack `.byteLength` and `.buffer`.
   - This Worker explicitly sets `server.binaryType = "arraybuffer"` and converts chunks via `toArrayBuffer()`.
2. **`@cloudflare/config 1.0.0` uses `env` (not `bindings`)**
   - `bindings.secretsStoreSecret(...)` must be placed under `worker.env`.
3. **`cf 1.4.0` requires a Vite build plugin**
   - Running `cf deploy --dry-run` without `@cloudflare/vite-plugin` fails with `No Cloudflare dev server is installed`.
4. **FlClash / Mihomo rule syntax**
   - `DOMAIN` performs exact matching and does **not** expand `*` wildcards. Use `DOMAIN-SUFFIX` without trailing `/`.
5. **Chicken-and-egg deploy issue**
   - If you are currently routed through this Worker **without** a working `proxyip`, `cf deploy` may fail to reach `api.cloudflare.com`. Switch to another node or direct connection briefly to deploy.

---

## Realistic Expectations & Limitations

- **Security ceiling**: Cloudflare Workers only accept HTTP/WebSocket inbound traffic; they do **not** support Reality, XTLS-Vision, or Hysteria 2. Workers excel at **zero server cost and simplicity**; for stronger censorship resistance, consider a self-hosted VPS running `VLESS + Reality`.
- **Plaintext detection risk**: This repository keeps plaintext readable code for auditing and learning. Cloudflare may still change detection rules and return **Error 1101**; if that happens, consider obfuscating during your local build.
- **Public ProxyIP reliability**: Third-party ProxyIPs can stop working anytime. If Google works while X/ChatGPT fail, replace `proxyip` in `cloudflare.config.ts` and redeploy.
- **Privacy**: Keep your real `cloudflare.config.ts` in `.gitignore` and never commit your domain, UUID, or Secrets Store ID.

---

## Acknowledgements

Protocol design inspired by open-source community projects:
- [EDtunnel](https://github.com/3Kmfi6HP/EDtunnel)
- [Cloudflare-vless-trojan](https://github.com/yonggekkk/Cloudflare-vless-trojan)
- [Cloudflare `cf` CLI & Secrets Store Docs](https://developers.cloudflare.com/cf/)

---

## License

Released under the [MIT License](LICENSE).
