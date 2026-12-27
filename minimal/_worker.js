// 极简 VLESS + WebSocket + TLS Cloudflare Worker（专为 FlClash / ClashMeta 设计）
//
// 环境变量 / 绑定（支持 Cloudflare Secrets Store 与普通环境变量）：
//   VLESS_UUID : Cloudflare Secrets Store 绑定（推荐，通过 await env.VLESS_UUID.get() 读取）
//   uuid       : 普通环境变量 / Worker secret 回退（支持英文逗号分隔多个）
//   proxyip    : 全局回退 ProxyIP（可留空，后续用于访问 X、ChatGPT 等 Cloudflare 托管站点）
//                支持格式：host | host:port | [ipv6] | [ipv6]:port
//   nodes      : Clash 订阅节点列表（英文逗号分隔，默认使用少量 CF 官方 443 系 IP）
//                示例：104.16.0.0:443,172.66.0.0:443,your.domain.com:443
//   doh_url    : UDP 53 端口 DNS 查询转发地址（默认 https://cloudflare-dns.com/dns-query）
//
// HTTP 路由：
//   GET /<uuid>/clash -> 返回精简的 FlClash / ClashMeta YAML 订阅
//   其他 HTTP 路径     -> 返回简短状态文本（不包含网页 UI、复制脚本或其他订阅格式）
//
// WebSocket 路由：
//   任意路径升级为 WebSocket 即可作为 VLESS 节点
//   支持单节点路径覆盖 ProxyIP：/pyip=host[:port] 或 /pyip=[ipv6][:port]
//
// 经验教训：
//   1. 原版脚本把 userID / proxyIP / proxyPort 放在模块顶层可变变量中，并发请求会互相覆盖；
//      本文件改为每次 fetch() 独立解析为局部变量，避免串号。
//   2. 明文 VLESS Worker 直接部署到 Cloudflare 可能触发特征检测（Error 1101）；
//      建议本地维护本清晰源码，部署前按需做构建/混淆处理。
//   3. Cloudflare 的 connect() 对部分裸 IPv4 直连不稳定，保留 sslip.io 域名包装兜底。
//   4. compatibilityDate 较新时（如 2026-12-27），WebSocket 二进制消息可能默认以 Blob 抵达，
//      没有 .byteLength / .buffer；必须显式设置 server.binaryType = "arraybuffer" 并兼容 Blob。

import { connect } from "cloudflare:sockets";

const DEFAULT_DOH_URL = "https://cloudflare-dns.com/dns-query";
const DEFAULT_NODES = [
  "104.16.0.0:443",
  "104.17.0.0:443",
  "104.18.0.0:443",
  "172.66.0.0:443",
  "172.67.0.0:443",
];

const WS_READY_STATE_OPEN = 1;
const WS_READY_STATE_CLOSING = 2;

const BYTE_TO_HEX = Array.from({ length: 256 }, (_, i) => (i + 256).toString(16).slice(1));

export default {
  /**
   * @param {Request} request
   * @param {{ VLESS_UUID?: { get: () => Promise<string> }, uuid?: string, proxyip?: string, nodes?: string, doh_url?: string }} env
   * @returns {Promise<Response>}
   */
  async fetch(request, env) {
    try {
      const rawUuid =
        env?.VLESS_UUID && typeof env.VLESS_UUID.get === "function"
          ? await env.VLESS_UUID.get()
          : env?.uuid || "";
      const uuids = parseUUIDList(rawUuid);
      if (uuids.length === 0) {
        return new Response("Missing or invalid VLESS_UUID / uuid configuration", { status: 500 });
      }

      const dohURL = (env?.doh_url || DEFAULT_DOH_URL).trim();
      const globalProxy = parseHostPort(env?.proxyip || "", "443");
      const url = new URL(request.url);
      const upgradeHeader = request.headers.get("Upgrade");

      // 普通 HTTP 请求：仅提供极简 /<uuid>/clash 订阅接口
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
        const matchedUuid = uuids.find((id) => url.pathname === `/${id}/clash`);
        if (matchedUuid) {
          const hostName = request.headers.get("Host") || url.host;
          const nodes = parseNodes(env?.nodes);
          const yaml = buildClashYaml({ uuid: matchedUuid, hostName, nodes });
          return new Response(yaml, {
            status: 200,
            headers: {
              "Content-Type": "text/yaml; charset=utf-8",
              "Cache-Control": "no-store",
            },
          });
        }

        return new Response("OK", {
          status: 200,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }

      // WebSocket 请求：支持单节点路径覆盖 /pyip=...
      let effectiveProxy = globalProxy;
      const pyipMatch = url.pathname.match(/\/pyip=([^/]+)/i);
      if (pyipMatch?.[1]) {
        const decoded = decodeURIComponent(pyipMatch[1]).trim();
        const override = parseHostPort(decoded, "443");
        if (override.host) effectiveProxy = override;
      }

      return await handleVlessOverWS(request, { uuids, proxy: effectiveProxy, dohURL });
    } catch (err) {
      return new Response(err instanceof Error ? err.message : String(err), { status: 500 });
    }
  },
};

/**
 * 处理 VLESS over WebSocket 会话（TCP 转发 + UDP 53 DNS-over-HTTPS）
 */
async function handleVlessOverWS(request, config) {
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();
  server.binaryType = "arraybuffer";

  const earlyDataHeader = request.headers.get("sec-websocket-protocol") || "";
  const wsReadable = createReadableWebSocketStream(server, earlyDataHeader);

  const remoteSocketHolder = { value: null };
  let udpWrite = null;
  let isDns = false;

  wsReadable
    .pipeTo(
      new WritableStream({
        async write(chunk) {
          const buf = await toArrayBuffer(chunk);
          if (isDns && udpWrite) {
            await udpWrite(buf);
            return;
          }
          if (remoteSocketHolder.value) {
            const writer = remoteSocketHolder.value.writable.getWriter();
            await writer.write(new Uint8Array(buf));
            writer.releaseLock();
            return;
          }

          const header = parseVlessHeader(buf, config.uuids);
          if (header.hasError) {
            console.error("VLESS header error:", header.message);
            safeCloseWebSocket(server, 1008, `hdr:${header.message}`);
            throw new Error(header.message);
          }

          const responseHeader = new Uint8Array([header.version[0], 0]);
          const payload = new Uint8Array(buf).slice(header.rawDataIndex);

          if (header.isUDP) {
            if (header.portRemote !== 53) {
              throw new Error("Only UDP port 53 (DNS) is supported");
            }
            isDns = true;
            udpWrite = createDnsUdpWriter(server, responseHeader, config.dohURL);
            await udpWrite(payload);
            return;
          }

          handleTCPOutbound({
            remoteSocketHolder,
            addressRemote: header.addressRemote,
            portRemote: header.portRemote,
            initialData: payload,
            webSocket: server,
            responseHeader,
            proxy: config.proxy,
          });
        },
        close() {
          safeCloseWebSocket(server, 1000, "ws-readable-close");
        },
        abort() {
          safeCloseWebSocket(server, 1000, "ws-readable-abort");
        },
      })
    )
    .catch((err) => {
      console.error("wsReadable pipeTo error:", err?.message || err);
      safeCloseWebSocket(server, 1011, `ws:${err?.message || err}`);
    });

  return new Response(null, { status: 101, webSocket: client });
}

/**
 * 出站 TCP 连接：优先直连目标地址，若未收到任何回包且配置了 proxyip，则回退重试
 */
async function handleTCPOutbound({
  remoteSocketHolder,
  addressRemote,
  portRemote,
  initialData,
  webSocket,
  responseHeader,
  proxy,
}) {
  async function connectAndSend(host, port) {
    const isIPv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host);
    const hostname = isIPv4 ? `www.${host}.sslip.io` : stripIPv6Brackets(host);
    const socket = connect({ hostname, port: Number(port) });
    remoteSocketHolder.value = socket;
    const writer = socket.writable.getWriter();
    await writer.write(initialData);
    writer.releaseLock();
    return socket;
  }

  async function retryWithProxy() {
    if (!proxy.host) {
      safeCloseWebSocket(webSocket, 1000, `empty-no-proxy:${addressRemote}:${portRemote}`);
      return;
    }
    try {
      const retrySocket = await connectAndSend(proxy.host, proxy.port || portRemote);
      retrySocket.closed.catch((err) => console.error("retrySocket closed:", err?.message || err)).finally(() => safeCloseWebSocket(webSocket));
      await pipeRemoteToWS(retrySocket, webSocket, responseHeader, null);
    } catch (err) {
      console.error("retryWithProxy error:", err?.message || err);
      safeCloseWebSocket(webSocket);
    }
  }

  try {
    const socket = await connectAndSend(addressRemote, portRemote);
    await pipeRemoteToWS(socket, webSocket, responseHeader, retryWithProxy);
  } catch (err) {
    console.error("handleTCPOutbound error:", addressRemote, portRemote, err?.message || err);
    if (proxy.host) {
      await retryWithProxy();
    } else {
      safeCloseWebSocket(webSocket, 1011, `tcp:${err?.message || err}`);
    }
  }
}

/**
 * 将远端 TCP Socket 数据回传至 WebSocket
 */
async function pipeRemoteToWS(remoteSocket, webSocket, responseHeader, onEmptyRetry) {
  let header = responseHeader;
  let hasIncomingData = false;

  await remoteSocket.readable
    .pipeTo(
      new WritableStream({
        async write(chunk, controller) {
          hasIncomingData = true;
          if (webSocket.readyState !== WS_READY_STATE_OPEN) {
            controller.error("WebSocket is not open");
            return;
          }
          if (header) {
            webSocket.send(await new Blob([header, chunk]).arrayBuffer());
            header = null;
          } else {
            webSocket.send(chunk);
          }
        },
      })
    )
    .catch((err) => {
      console.error("pipeRemoteToWS error:", err?.message || err);
      safeCloseWebSocket(webSocket, 1011, `pipe:${err?.message || err}`);
    });

  if (!hasIncomingData && onEmptyRetry) {
    await onEmptyRetry();
  }
}

/**
 * 处理 UDP 53 端口 DNS 查询，通过 DoH 转发
 */
function createDnsUdpWriter(webSocket, responseHeader, dohURL) {
  let headerSent = false;

  return async function writeDnsChunk(chunk) {
    const view = chunk instanceof ArrayBuffer ? new Uint8Array(chunk) : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    for (let offset = 0; offset + 2 <= view.byteLength; ) {
      const packetLen = new DataView(view.buffer, view.byteOffset + offset, 2).getUint16(0);
      offset += 2;
      if (offset + packetLen > view.byteLength) break;

      const dnsQuery = view.slice(offset, offset + packetLen);
      offset += packetLen;

      const resp = await fetch(dohURL, {
        method: "POST",
        headers: { "content-type": "application/dns-message" },
        body: dnsQuery,
      });
      const result = await resp.arrayBuffer();
      const sizeBuf = new Uint8Array([(result.byteLength >> 8) & 0xff, result.byteLength & 0xff]);

      if (webSocket.readyState === WS_READY_STATE_OPEN) {
        const parts = headerSent ? [sizeBuf, result] : [responseHeader, sizeBuf, result];
        webSocket.send(await new Blob(parts).arrayBuffer());
        headerSent = true;
      }
    }
  };
}

/**
 * 解析 VLESS 协议头：
 *   [version:1][uuid:16][optLen:1][opt:optLen][cmd:1][port:2][addrType:1][addr:var][payload...]
 */
function parseVlessHeader(buffer, validUUIDs) {
  const bytes = buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  if (bytes.byteLength < 24) {
    return { hasError: true, message: "Invalid VLESS header length" };
  }

  const version = new Uint8Array(bytes, 0, 1);
  const clientUUID = bytesToUUID(new Uint8Array(bytes, 1, 16));
  if (!validUUIDs.includes(clientUUID)) {
    return { hasError: true, message: "Invalid UUID" };
  }

  const optLength = new Uint8Array(bytes, 17, 1)[0];
  const cmdIndex = 18 + optLength;
  if (cmdIndex + 4 > bytes.byteLength) {
    return { hasError: true, message: "Truncated VLESS header" };
  }

  const command = new Uint8Array(bytes, cmdIndex, 1)[0];
  if (command !== 1 && command !== 2) {
    return { hasError: true, message: `Unsupported command: ${command}` };
  }
  const isUDP = command === 2;

  const portIndex = cmdIndex + 1;
  const portRemote = new DataView(bytes, portIndex, 2).getUint16(0);

  const addrTypeIndex = portIndex + 2;
  const addrType = new Uint8Array(bytes, addrTypeIndex, 1)[0];
  let addrValueIndex = addrTypeIndex + 1;
  let addrLength = 0;
  let addressRemote = "";

  if (addrType === 1) {
    addrLength = 4;
    addressRemote = new Uint8Array(bytes, addrValueIndex, addrLength).join(".");
  } else if (addrType === 2) {
    addrLength = new Uint8Array(bytes, addrValueIndex, 1)[0];
    addrValueIndex += 1;
    addressRemote = new TextDecoder().decode(new Uint8Array(bytes, addrValueIndex, addrLength));
  } else if (addrType === 3) {
    addrLength = 16;
    const view = new DataView(bytes, addrValueIndex, addrLength);
    const segments = [];
    for (let i = 0; i < 8; i++) segments.push(view.getUint16(i * 2).toString(16));
    addressRemote = segments.join(":");
  } else {
    return { hasError: true, message: `Invalid address type: ${addrType}` };
  }

  if (!addressRemote) {
    return { hasError: true, message: "Empty destination address" };
  }

  return {
    hasError: false,
    version,
    isUDP,
    portRemote,
    addressRemote,
    rawDataIndex: addrValueIndex + addrLength,
  };
}

/**
 * 将 WebSocket 封装为 ReadableStream，并支持 Sec-WebSocket-Protocol 0-RTT early data
 */
function createReadableWebSocketStream(webSocket, earlyDataHeader) {
  let cancelled = false;

  return new ReadableStream({
    start(controller) {
      webSocket.addEventListener("message", (event) => {
        if (!cancelled) controller.enqueue(event.data);
      });
      webSocket.addEventListener("close", () => {
        safeCloseWebSocket(webSocket);
        if (!cancelled) controller.close();
      });
      webSocket.addEventListener("error", (err) => {
        controller.error(err);
      });

      const { earlyData, error } = base64UrlToArrayBuffer(earlyDataHeader);
      if (error) {
        controller.error(error);
      } else if (earlyData) {
        controller.enqueue(earlyData);
      }
    },
    cancel() {
      cancelled = true;
      safeCloseWebSocket(webSocket);
    },
  });
}

/**
 * 生成精简的 FlClash / ClashMeta YAML 订阅
 */
function buildClashYaml({ uuid, hostName, nodes }) {
  const proxyNames = [];
  const proxyBlocks = nodes.map((node, idx) => {
    const name = `CF-VLESS-${idx + 1}-${node.host}:${node.port}`;
    proxyNames.push(name);
    const server = node.host.includes(":") && !node.host.startsWith("[") ? `[${node.host}]` : node.host;
    return [
      `  - name: "${name}"`,
      `    type: vless`,
      `    server: ${server}`,
      `    port: ${node.port}`,
      `    uuid: ${uuid}`,
      `    tls: true`,
      `    servername: ${hostName}`,
      `    client-fingerprint: chrome`,
      `    network: ws`,
      `    ws-opts:`,
      `      path: "/?ed=2048"`,
      `      headers:`,
      `        Host: ${hostName}`,
    ].join("\n");
  });

  const nameList = proxyNames.map((n) => `      - "${n}"`).join("\n");

  return [
    `mixed-port: 7890`,
    `allow-lan: false`,
    `mode: rule`,
    `log-level: warning`,
    ``,
    `proxies:`,
    proxyBlocks.join("\n"),
    ``,
    `proxy-groups:`,
    `  - name: Proxy`,
    `    type: select`,
    `    proxies:`,
    `      - Auto`,
    nameList,
    `      - DIRECT`,
    `  - name: Auto`,
    `    type: url-test`,
    `    url: https://www.gstatic.com/generate_204`,
    `    interval: 300`,
    `    tolerance: 50`,
    `    proxies:`,
    nameList,
    ``,
    `rules:`,
    `  - MATCH,Proxy`,
    ``,
  ].join("\n");
}

function parseUUIDList(raw) {
  return String(raw)
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s));
}

function parseNodes(raw) {
  const list = raw
    ? String(raw)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : DEFAULT_NODES;
  return list.map((entry) => parseHostPort(entry, "443")).filter((n) => n.host);
}

function parseHostPort(input, defaultPort = "443") {
  const value = String(input || "").trim();
  if (!value) return { host: "", port: defaultPort };
  if (value.startsWith("[")) {
    const closeIdx = value.indexOf("]");
    if (closeIdx === -1) return { host: value, port: defaultPort };
    const host = value.slice(0, closeIdx + 1);
    const rest = value.slice(closeIdx + 1);
    const port = rest.startsWith(":") && rest.slice(1) ? rest.slice(1) : defaultPort;
    return { host, port };
  }
  const colonIdx = value.lastIndexOf(":");
  if (colonIdx > 0 && value.indexOf(":") === colonIdx) {
    return { host: value.slice(0, colonIdx), port: value.slice(colonIdx + 1) || defaultPort };
  }
  return { host: value, port: defaultPort };
}

function stripIPv6Brackets(host) {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

function bytesToUUID(bytes) {
  let out = "";
  for (let i = 0; i < 16; i++) {
    out += BYTE_TO_HEX[bytes[i]];
    if (i === 3 || i === 5 || i === 7 || i === 9) out += "-";
  }
  return out;
}

function base64UrlToArrayBuffer(str) {
  if (!str) return { earlyData: null, error: null };
  try {
    const normalized = str.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(normalized);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return { earlyData: bytes.buffer, error: null };
  } catch (error) {
    return { earlyData: null, error };
  }
}

async function toArrayBuffer(chunk) {
  if (chunk instanceof ArrayBuffer) return chunk;
  if (chunk instanceof Blob) return await chunk.arrayBuffer();
  if (ArrayBuffer.isView(chunk)) {
    return chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength);
  }
  return new TextEncoder().encode(String(chunk ?? "")).buffer;
}

function safeCloseWebSocket(ws, code = 1000, reason = "") {
  try {
    if (ws.readyState === WS_READY_STATE_OPEN || ws.readyState === WS_READY_STATE_CLOSING) {
      const safeReason = String(reason || "").slice(0, 100);
      ws.close(code, safeReason);
    }
  } catch {
    // 忽略重复关闭异常
  }
}
