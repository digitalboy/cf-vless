# cf-vless — پیاده‌سازی مینیمال، شفاف و خوانای VLESS روی Cloudflare Workers

[简体中文](README.md) | [English](README.en.md) | [فارسی](README.fa.md) | [Русский](README.ru.md)

> پیاده‌سازی مینیمال **`VLESS + WebSocket + TLS`** مخصوص **FlClash (ClashMeta / Mihomo)** با ابزارهای مدرن کلودفلر (**`cf` CLI 1.4.0 + Secrets Store**).
>
> **بدون مبهم‌سازی (Obfuscation)، بدون وابستگی به تبدیل‌کننده‌های اشتراک شخص ثالث، حجم نهایی تنها حدود ~14 KiB (~5 KiB gzip). تمام کدها کاملاً خوانا و قابل ممیزی هستند.**

---

## چرا این نسخه مینیمال؟

اسکریپت‌های رایج Cloudflare Worker در گیت‌هاب معمولاً این مشکلات را دارند:
- **هزاران خط یا صدها کیلوبایت کد مبهم‌سازی‌شده** همراه با پنل HTML، اسکریپت‌های اضافی و چندین پروتکل غیرضروری.
- **تنظیمات قدیمی Wrangler و UUID هاردکدشده** به جای `cf` CLI و Secrets Store جدید کلودفلر.
- **وابستگی به دامنه‌های عمومی شخص ثالث** که ممکن است هر لحظه از کار بیفتند.

این مخزن فقط یک هدف دارد: **حذف تمام اضافات و ارائه یک Worker تمیز، مدرن و قابل بررسی که در ۵ دقیقه راه‌اندازی می‌شود.**

| ویژگی | اسکریپت‌های رایج | `cf-vless` |
| :--- | :--- | :--- |
| حجم کد | ~2,465 خط (74 KB متن ساده / 446 KB مبهم) | تک‌فایل مینیمال (**~14 KiB / ~5 KiB gzip**) |
| پروتکل | ترکیبی از VLESS / Trojan / Socks5 / NAT64 | متمرکز بر **`VLESS + WS + TLS`** (پشتیبانی بومی FlClash) |
| خروجی اشتراک | HTML + sing-box + generic + Clash | فقط مسیر **`/<uuid>/clash`** با فرمت YAML |
| مدیریت UUID | هاردکد یا متغیر محیطی ساده | **Cloudflare Secrets Store** (رمزنگاری در سطح اکانت) |
| ابزار استقرار | `wrangler` قدیمی | **`cf` CLI (1.4.0)** + `@cloudflare/vite-plugin` 2.x |
| خوانایی | مبهم‌سازی سنگین و متغیرهای گلوبال ناامن | توضیحات شفاف، بدون تداخل هم‌زمان و مستندسازی خطاها |

---

## نحوه کار (در ۳ مرحله)

```mermaid
flowchart LR
    A["FlClash Client"] -->|"TLS + WebSocket (443)"| B["Cloudflare Worker<br/>(edge.example.com)"]
    B -->|"1. Verify Secrets Store UUID<br/>2. Parse VLESS target"| C{"Destination Type"}
    C -->|"Non-Cloudflare sites<br/>(Google / GitHub / YouTube)"| D["Direct connection"]
    C -->|"Cloudflare-hosted sites<br/>(X / ChatGPT)"| E["ProxyIP fallback"]
```

1. **کانال رمزنگاری‌شده**: کلاینت از طریق HTTPS استاندارد (پورت 443) به Worker متصل شده و به WebSocket ارتقا می‌دهد.
2. **احراز هویت و مسیریابی**: Worker مقدار `VLESS_UUID` را از Secrets Store می‌خواند، هدر VLESS را بررسی و آدرس مقصد را استخراج می‌کند.
3. **انتقال ترافیک**: سایت‌های عادی مستقیم از طریق `cloudflare:sockets` متصل می‌شوند و برای سایت‌های میزبان کلودفلر (مثل X و ChatGPT) در صورت عدم پاسخ مستقیم از `proxyip` استفاده می‌شود.

---

## راهنمای راه‌اندازی در ۵ دقیقه

### ۱. پیش‌نیازها
- Node.js نسخه `>= 22.18`
- یک **دامنه اختصاصی (Custom Domain)** روی Cloudflare (استفاده از زیردامنه به شدت توصیه می‌شود تا محدودیت‌های `workers.dev` دور زده شود)
- نصب سراسری `cf` CLI رسمی:
  ```bash
  npm install --global cf@latest
  cf --version
  cf auth login
  ```

### ۲. ساخت `VLESS_UUID` در Secrets Store
1. یک UUID تصادفی بسازید (مثال در PowerShell):
   ```powershell
   [guid]::NewGuid().ToString()
   ```
2. در پنل Cloudflare بخش **Secrets Store** یک سکرت با نام `VLESS_UUID` و scope برابر **`workers`** بسازید و **Store ID** را یادداشت کنید.

> در صورت استفاده از `cf` CLI، بدنه درخواست API باید آرایه JSON باشد: `[{"name":"VLESS_UUID","value":"<your-uuid>","scopes":["workers"]}]`.

### ۳. پیکربندی پروژه
```bash
git clone https://github.com/digitalboy/cf-vless.git
cd cf-vless/minimal
npm install
cp cloudflare.config.example.ts cloudflare.config.ts
```

فایل `minimal/cloudflare.config.ts` (که در `.gitignore` قرار دارد) را ویرایش کنید:
- `domains`: زیردامنه اختصاصی شما، مانند `["edge.your-domain.com"]`
- `VLESS_UUID.storeId`: شناسه Store ID شما
- `proxyip`: آدرس ProxyIP کمکی برای سایت‌های کلودفلر مانند X و ChatGPT (اختیاری)

### ۴. بررسی و استقرار
```bash
npm run check    # اجرای cf deploy --dry-run
npm run deploy   # استقرار نهایی با cf deploy
```

### ۵. افزودن به FlClash
لینک اشتراک زیر را در FlClash وارد کنید:
```text
https://<your-domain>/<your-uuid>/clash
```
یا از فایل نمونه [minimal/flclash.example.yaml](minimal/flclash.example.yaml) برای تنظیم محلی استفاده کنید.

---

## نکات تجربی مهم (تست‌شده)

1. **فریم‌های باینری WebSocket در `compatibilityDate` جدید ممکن است `Blob` باشند**: در نسخه‌های جدید (مثل `2026-12-27`) ممکن است `.byteLength` و `.buffer` وجود نداشته باشد. در این پروژه `server.binaryType = "arraybuffer"` و تابع `toArrayBuffer()` اضافه شده است.
2. **نام فیلد بایندینگ در `@cloudflare/config 1.0.0`**: نام فیلد `env` است (نه `bindings`).
3. **نیاز `cf 1.4.0` به پلاگین Vite**: بدون `@cloudflare/vite-plugin` دستور `cf deploy --dry-run` با خطای `No Cloudflare dev server is installed` متوقف می‌شود.
4. **قوانین FlClash / Mihomo**: قانون `DOMAIN` تطبیق دقیق انجام می‌دهد و `*` را پشتیبانی نمی‌کند؛ برای ساب‌دامین‌ها از `DOMAIN-SUFFIX` بدون `/` انتهایی استفاده کنید.

---

## محدودیت‌ها و هشدارهای منطقی

- **سقف امنیتی**: Cloudflare Workers فقط ورودی HTTP/WebSocket را می‌پذیرد و از Reality، XTLS-Vision یا Hysteria 2 پشتیبانی نمی‌کند. برای مقاومت بالاتر در برابر فیلترینگ شدید، استفاده از VPS شخصی با `VLESS + Reality` گزینه قوی‌تری است.
- **ریسک شناسایی کد ساده (Error 1101)**: کد این مخزن برای شفافیت و یادگیری بدون مبهم‌سازی منتشر شده است؛ کلودفلر ممکن است هر زمان قواعد تشخیص خود را تغییر دهد.
- **پایداری ProxyIP عمومی**: آدرس‌های ProxyIP عمومی ممکن است هر لحظه از کار بیفتند. اگر Google باز می‌شود ولی X/ChatGPT باز نمی‌شود، `proxyip` را در `cloudflare.config.ts` تغییر دهید و دوباره `cf deploy` اجرا کنید.

---

## مجوز

این پروژه تحت مجوز [MIT License](LICENSE) منتشر شده است.
