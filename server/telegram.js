import { timingSafeEqual } from "node:crypto";

export function registerTelegramWebhook(app) {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const webAppUrl = process.env.TELEGRAM_WEB_APP_URL?.trim();
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();

  if (!token || !webAppUrl || !webhookSecret) {
    console.warn("Telegram bot is disabled: set TELEGRAM_BOT_TOKEN, TELEGRAM_WEB_APP_URL and TELEGRAM_WEBHOOK_SECRET.");
    return;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(webAppUrl);
    if (parsedUrl.protocol !== "https:") throw new Error("HTTPS required");
  } catch {
    throw new Error("TELEGRAM_WEB_APP_URL must be a valid HTTPS URL.");
  }

  const webhookUrl = new URL("/api/telegram/webhook", parsedUrl).toString();

  async function configureWebhook() {
    try {
      const response = await fetch('https://api.telegram.org/bot' + token + '/setWebhook', {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: webhookUrl,
          secret_token: webhookSecret,
          allowed_updates: ["message"]
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) {
        console.error("Telegram webhook registration failed:", result.description || response.status);
        return;
      }
      console.log("Telegram webhook registered successfully.");
    } catch (error) {
      console.error("Telegram webhook registration failed:", error?.message || "network error");
    }
  }

  async function sendStart(chatId) {
    const response = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: "Добро пожаловать в Sk VPN! Открой приложение, чтобы посмотреть доступные локации и статус сервиса.\n\nПодключение появится после запуска и проверки прокси-серверов.",
        reply_markup: {
          inline_keyboard: [[{ text: "Открыть Sk VPN", web_app: { url: parsedUrl.toString() } }]]
        }
      })
    });
    if (!response.ok) {
      const details = await response.text();
      console.error("Telegram sendMessage failed:", response.status, details.slice(0, 300));
    }
  }

  app.post("/api/telegram/webhook", async (req, res) => {
    const supplied = String(req.get("x-telegram-bot-api-secret-token") || "");
    const expected = Buffer.from(webhookSecret);
    const actual = Buffer.from(supplied);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return res.sendStatus(401);
    }

    res.sendStatus(200);
    const message = req.body?.message;
    const text = String(message?.text || "");
    const chatId = message?.chat?.id;
    if (chatId && /^\/start(?:\s|$)/.test(text)) {
      try {
        await sendStart(chatId);
      } catch (error) {
        console.error("Telegram webhook handler failed:", error);
      }
    }
  });

  void configureWebhook();
}
