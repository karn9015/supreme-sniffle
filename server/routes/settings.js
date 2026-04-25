// routes/settings.js — Shiporax v9 (PostgreSQL)
const express = require('express');
const router  = express.Router();
const { Settings } = require('../models/pg/index');
const { protect, adminOnly, logActivity } = require('../middleware/auth');

router.get('/', protect, adminOnly, async (req, res) => {
  try {
    const where = {};
    if (req.query.category) where.category = req.query.category;
    const settings = await Settings.findAll({ where });
    res.json({ success: true, settings });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.post('/', protect, adminOnly, async (req, res) => {
  try {
    const { key, value, category, label } = req.body;
    const [setting] = await Settings.upsert(
      { key, value, category, label, updatedBy: req.user.id, updatedAt: new Date() },
      { conflictFields: ['key'], returning: true }
    );
    await logActivity(req.user.id, 'admin', 'SETTING_UPDATE', 'Settings', key, { value }, req.ip);
    res.json({ success: true, setting });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.post('/bulk', protect, adminOnly, async (req, res) => {
  try {
    const { settings } = req.body;
    await Promise.all(settings.map(s =>
      Settings.upsert({ ...s, updatedBy: req.user.id, updatedAt: new Date() }, { conflictFields: ['key'] })
    ));
    res.json({ success: true, message: 'Settings saved' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

module.exports = router;
