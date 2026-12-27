import { bindings, defineConfig } from "cf/config";

// 使用前请复制为 cloudflare.config.ts（该文件已被 .gitignore 忽略，不会提交到 Git）：
//   Copy-Item cloudflare.config.example.ts cloudflare.config.ts
export default defineConfig({
  worker: {
    name: "vless-minimal",
    entrypoint: "./_worker.js",
    compatibilityDate: "2026-12-27",
    // 绑定你自己的自定义二级域名（可绕开 workers.dev 默认域名被拦截的问题）
    domains: ["edge.example.com"],
    env: {
      // 绑定账号级 Cloudflare Secrets Store（运行时通过 await env.VLESS_UUID.get() 读取）
      // 经验教训：@cloudflare/config 1.0.0 中绑定字段名为 env（不是 bindings）
      VLESS_UUID: bindings.secretsStoreSecret({
        storeId: "YOUR_SECRETS_STORE_ID",
        secretName: "VLESS_UUID",
      }),
      // 全局回退 ProxyIP（用于访问 X、ChatGPT 等 Cloudflare 托管站点，可按需替换为自己的 VPS 或其他 ProxyIP）
      proxyip: bindings.text("pyip.ygkkk.dpdns.org"),
    },
    observability: {
      enabled: true,
      logs: {
        enabled: true,
        headSamplingRate: 1,
      },
      traces: {
        enabled: true,
        headSamplingRate: 1,
      },
    },
  },
});
