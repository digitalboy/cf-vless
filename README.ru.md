# cf-vless — Минимальный, прозрачный и читаемый Cloudflare VLESS Worker

[简体中文](README.md) | [English](README.en.md) | [فارسی](README.fa.md) | [Русский](README.ru.md)

> Минималистичная реализация **`VLESS + WebSocket + TLS`** для **FlClash (ClashMeta / Mihomo)** на современном стеке Cloudflare (**`cf` CLI 1.4.0 + Secrets Store**).
>
> **Без обфускации, без сторонних конвертеров подписок, размер сборки всего ~14 KiB (~5 KiB gzip). Каждую строку можно прочитать и проверить самостоятельно.**

---

## Зачем нужна эта минимальная версия?

Типичные скрипты для Cloudflare Workers на GitHub обычно страдают от:
- **Тысяч строк или сотен килобайт обфусцированного кода** с HTML-панелями и лишними протоколами.
- **Устаревшего Wrangler и захардкоженных UUID** вместо современного `cf` CLI и Secrets Store.
- **Зависимости от чужих публичных доменов**, которые могут перестать работать в любой момент.

Этот репозиторий решает одну задачу: **убрать всё лишнее и оставить чистый, современный и проверяемый VLESS Worker, который разворачивается за 5 минут.**

| Параметр | Обычные сборники | `cf-vless` |
| :--- | :--- | :--- |
| Размер | ~2 465 строк (74 KB исходник / 446 KB обфускация) | Один минимальный файл (**~14 KiB / ~5 KiB gzip**) |
| Протоколы | VLESS / Trojan / Socks5 / NAT64 | Только **`VLESS + WS + TLS`** (нативная поддержка FlClash) |
| Подписки | HTML + sing-box + generic + Clash | Только минимальный YAML **`/<uuid>/clash`** |
| Хранение секретов | Хардкод или обычные переменные | **Cloudflare Secrets Store** (шифрование на уровне аккаунта) |
| CLI для деплоя | Устаревший `wrangler` | **`cf` CLI (1.4.0)** + `@cloudflare/vite-plugin` 2.x |
| Читаемость | Тяжёлая обфускация и глобальное состояние | Понятные комментарии, без гонок состояний, разбор ошибок |

---

## Как это работает (3 шага)

```mermaid
flowchart LR
    A["FlClash Client"] -->|"TLS + WebSocket (443)"| B["Cloudflare Worker<br/>(edge.example.com)"]
    B -->|"1. Verify Secrets Store UUID<br/>2. Parse VLESS target"| C{"Destination Type"}
    C -->|"Non-Cloudflare sites<br/>(Google / GitHub / YouTube)"| D["Direct connection"]
    C -->|"Cloudflare-hosted sites<br/>(X / ChatGPT)"| E["ProxyIP fallback"]
```

1. **Зашифрованный канал**: клиент подключается к Worker по стандартному HTTPS (порт 443) с переходом на WebSocket.
2. **Проверка и маршрутизация**: Worker читает `VLESS_UUID` из Secrets Store, проверяет заголовок и извлекает целевой хост и порт.
3. **Пересылка трафика**: обычные сайты открываются напрямую через `cloudflare:sockets`; сайты за Cloudflare (например, X и ChatGPT) при отсутствии ответа автоматически идут через `proxyip`.

---

## Развёртывание за 5 минут

### 1. Требования
- Node.js `>= 22.18`
- **Свой домен** на Cloudflare (рекомендуется поддомен, чтобы обойти блокировки `workers.dev`)
- Глобально установленный официальный `cf` CLI:
  ```bash
  npm install --global cf@latest
  cf --version
  cf auth login
  ```

### 2. Создание `VLESS_UUID` в Secrets Store
1. Сгенерируйте случайный UUID (пример для PowerShell):
   ```powershell
   [guid]::NewGuid().ToString()
   ```
2. В панели Cloudflare → **Secrets Store** создайте секрет с именем `VLESS_UUID` и областью **`workers`**, затем сохраните **Store ID**.

> При создании через `cf` CLI тело запроса API должно быть JSON-массивом: `[{"name":"VLESS_UUID","value":"<your-uuid>","scopes":["workers"]}]`.

### 3. Настройка проекта
```bash
git clone https://github.com/digitalboy/cf-vless.git
cd cf-vless/minimal
npm install
cp cloudflare.config.example.ts cloudflare.config.ts
```

Отредактируйте `minimal/cloudflare.config.ts` (файл уже добавлен в `.gitignore`):
- `domains`: ваш поддомен, например `["edge.your-domain.com"]`
- `VLESS_UUID.storeId`: ID вашего Secrets Store
- `proxyip`: резервный ProxyIP для сайтов за Cloudflare (X, ChatGPT; необязательно)

### 4. Проверка и деплой
```bash
npm run check    # Запуск cf deploy --dry-run
npm run deploy   # Деплой через cf deploy
```

### 5. Импорт в FlClash
Добавьте ссылку подписки в FlClash:
```text
https://<your-domain>/<your-uuid>/clash
```
Или используйте шаблон [minimal/flclash.example.yaml](minimal/flclash.example.yaml) для локального профиля.

---

## Практические грабли (проверено)

1. **Бинарные фреймы WebSocket могут приходить как `Blob` при свежей `compatibilityDate`**: на датах вроде `2026-12-27` у сообщения нет `.byteLength` и `.buffer`. В коде явно задан `server.binaryType = "arraybuffer"` и добавлена функция `toArrayBuffer()`.
2. **Имя поля в `@cloudflare/config 1.0.0`**: используется `env` (а не `bindings`).
3. **`cf 1.4.0` требует Vite-плагин**: без `@cloudflare/vite-plugin` команда `cf deploy --dry-run` завершается ошибкой `No Cloudflare dev server is installed`.
4. **Правила FlClash / Mihomo**: `DOMAIN` работает по точному совпадению и **не** поддерживает `*`. Для поддоменов используйте `DOMAIN-SUFFIX` без `/` в конце.

---

## Честные ограничения и риски

- **Потолок безопасности**: Cloudflare Workers поддерживают только входящий HTTP/WebSocket и не поддерживают Reality, XTLS-Vision или Hysteria 2. Для максимальной устойчивости к блокировкам лучше использовать собственный VPS с `VLESS + Reality`.
- **Риск Error 1101**: исходный код оставлен открытым и читаемым для аудита и обучения; Cloudflare может изменять правила детектирования.
- **Публичные ProxyIP**: сторонние ProxyIP могут перестать работать в любой момент. Если Google открывается, а X/ChatGPT нет — замените `proxyip` в `cloudflare.config.ts` и выполните `cf deploy`.

---

## Лицензия

Проект распространяется под лицензией [MIT License](LICENSE).
