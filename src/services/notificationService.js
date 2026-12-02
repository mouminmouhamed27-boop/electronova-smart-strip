/**
 * External Safety & Offline Alert Notifier (Telegram Bot + Custom Email/Webhook)
 * Opt-in via server environment variables (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `ALERT_WEBHOOK_URL`).
 */
class NotificationService {
  constructor() {
    this.lastSentAt = new Map();
    this.cooldownMs = 60000;
  }

  getStatus() {
    const telegramEnabled = Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
    const webhookEnabled = Boolean(process.env.ALERT_WEBHOOK_URL);
    return { telegramEnabled, webhookEnabled, anyEnabled: telegramEnabled || webhookEnabled };
  }

  async notify(eventKey, title, details = '') {
    if (process.env.NODE_ENV === 'test') return false;
    const { telegramEnabled, webhookEnabled } = this.getStatus();
    if (!telegramEnabled && !webhookEnabled) return false;

    const now = Date.now();
    const prev = this.lastSentAt.get(eventKey) || 0;
    if (now - prev < this.cooldownMs) return false;
    this.lastSentAt.set(eventKey, now);

    const text = `⚡ ElectroNova Alert\n${title}${details ? `\n${details}` : ''}`;
    const jobs = [];

    if (telegramEnabled) {
      const botToken = process.env.TELEGRAM_BOT_TOKEN.trim();
      const chatId = process.env.TELEGRAM_CHAT_ID.trim();
      jobs.push(
        fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text }),
          signal: AbortSignal.timeout(4000)
        }).catch(() => {})
      );
    }

    if (webhookEnabled) {
      const url = process.env.ALERT_WEBHOOK_URL.trim();
      jobs.push(
        fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event: eventKey, title, details, timestamp: new Date().toISOString() }),
          signal: AbortSignal.timeout(4000)
        }).catch(() => {})
      );
    }

    Promise.allSettled(jobs).catch(() => {});
    return true;
  }
}

module.exports = new NotificationService();
