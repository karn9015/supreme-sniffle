// utils/notifications.js — Shiporax v9 (PostgreSQL) — FIXED
const { Notification, Settings } = require('../models/pg/index');

/**
 * Create an in-app notification and optionally send WhatsApp.
 * Uses PostgreSQL models (Notification, Settings).
 */
exports.createNotification = async (userId, type, title, message, reference, whatsappEnabled = false) => {
  try {
    // Always create in-app notification
    await Notification.create({
      userId,          // PG uses userId, not user
      type,
      channel: 'in_app',
      title,
      message,
      reference: reference ? String(reference) : null,
      isSent: true
    });

    // WhatsApp — only if enabled and configured
    if (whatsappEnabled) {
      const [urlSetting, keySetting] = await Promise.all([
        Settings.findOne({ where: { key: 'whatsapp_url' } }),
        Settings.findOne({ where: { key: 'whatsapp_key' } })
      ]);
      const apiUrl = urlSetting?.value;
      const apiKey = keySetting?.value;

      if (apiUrl && apiKey) {
        try {
          const axios = require('axios');
          await axios.post(apiUrl, { userId, title, message }, {
            headers: { 'Authorization': `Bearer ${apiKey}` },
            timeout: 5000
          });
          await Notification.create({
            userId, type, channel: 'whatsapp', title, message,
            reference: reference ? String(reference) : null, isSent: true
          });
        } catch (e) {
          console.error('[WhatsApp send error]', e.message);
        }
      } else {
        console.log(`[WhatsApp UNCONFIGURED] skipping for user ${userId}: ${title}`);
      }
    }
  } catch (e) {
    console.error('Notification error:', e.message);
  }
};
