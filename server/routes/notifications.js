// routes/notifications.js — Shiporax v9 (PostgreSQL)
const express = require('express');
const router  = express.Router();
const { Notification } = require('../models/pg/index');
const { protect } = require('../middleware/auth');

router.get('/', protect, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 20;
    const page  = parseInt(req.query.page)  || 1;
    const { count, rows: notifications } = await Notification.findAndCountAll({
      where: { userId: req.user.id },
      order: [['createdAt','DESC']],
      limit, offset: (page-1)*limit
    });
    const unread = await Notification.count({ where: { userId: req.user.id, isRead: false } });
    res.json({ success: true, notifications, total: count, unread, page, pages: Math.ceil(count/limit) });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.post('/read-all', protect, async (req, res) => {
  try {
    await Notification.update({ isRead: true }, { where: { userId: req.user.id, isRead: false } });
    res.json({ success: true, message: 'All notifications marked as read' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.patch('/:id/read', protect, async (req, res) => {
  try {
    const n = await Notification.findOne({ where: { id: req.params.id, userId: req.user.id } });
    if (!n) return res.status(404).json({ success: false, message: 'Not found' });
    await n.update({ isRead: true });
    res.json({ success: true });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

module.exports = router;
