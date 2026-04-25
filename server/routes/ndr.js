// routes/ndr.js — Shiporax v9 (PostgreSQL) — FIXED
// Fixed: switched from MongoDB models to PostgreSQL (Sequelize) models
const express = require('express');
const router  = express.Router();
const { NDR, Order, User, Op } = require('../models/pg/index');
const { protect, adminOnly, logActivity } = require('../middleware/auth');

// ─── GET /api/ndr — list NDRs ─────────────────────────────────────────────────
router.get('/', protect, async (req, res) => {
  try {
    const where = {};
    if (req.user.role !== 'admin') where.userId = req.user.id;
    else if (req.query.userId)     where.userId = req.query.userId;
    if (req.query.status)          where.status = req.query.status;

    const ndrs = await NDR.findAll({
      where,
      include: [
        { model: Order, as: 'order', attributes: ['id','orderId','awbNumber','status','recipient'] },
        { model: User,  as: 'user',  attributes: ['id','name','email'] }
      ],
      order: [['createdAt', 'DESC']]
    });
    res.json({ success: true, ndrs });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── GET /api/ndr/:id — single NDR ───────────────────────────────────────────
router.get('/:id', protect, async (req, res) => {
  try {
    const ndr = await NDR.findByPk(req.params.id, {
      include: [
        { model: Order, as: 'order' },
        { model: User,  as: 'user', attributes: ['id','name','email'] }
      ]
    });
    if (!ndr) return res.status(404).json({ success: false, message: 'NDR not found' });
    if (req.user.role !== 'admin' && ndr.userId !== req.user.id)
      return res.status(403).json({ success: false, message: 'Forbidden' });
    res.json({ success: true, ndr });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/ndr/:id/reattempt — client requests reattempt ─────────────────
router.post('/:id/reattempt', protect, async (req, res) => {
  try {
    const ndr = await NDR.findOne({ where: { id: req.params.id, userId: req.user.id } });
    if (!ndr) return res.status(404).json({ success: false, message: 'NDR not found' });

    await ndr.update({ status: 'reattempt_requested', clientNote: req.body.note || '' });

    // Update order ndrInfo
    const order = await Order.findByPk(ndr.orderId);
    if (order) {
      const ndrInfo = { ...(order.ndrInfo || {}), reattemptRequested: true, reattemptNote: req.body.note || '' };
      await order.update({ ndrInfo });
    }

    res.json({ success: true, message: 'Reattempt requested', ndr });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── PATCH /api/ndr/:id — admin updates NDR ──────────────────────────────────
router.patch('/:id', protect, adminOnly, async (req, res) => {
  try {
    const { status, adminNote } = req.body;
    const validStatuses = ['pending','reattempt_requested','reattempt_scheduled','rto_initiated','resolved'];
    if (!validStatuses.includes(status))
      return res.status(400).json({ success: false, message: 'Invalid status' });

    const ndr = await NDR.findByPk(req.params.id);
    if (!ndr) return res.status(404).json({ success: false, message: 'NDR not found' });

    const updates = { status };
    if (adminNote) updates.adminNote = adminNote;
    await ndr.update(updates);

    // Update order if RTO initiated
    const order = await Order.findByPk(ndr.orderId);
    if (order) {
      const ndrInfo = { ...(order.ndrInfo || {}), adminStatus: status };
      const orderUpdate = { ndrInfo };
      if (status === 'rto_initiated') orderUpdate.status = 'rto';
      await order.update(orderUpdate);
    }

    await logActivity(req.user.id, 'admin', 'NDR_UPDATE', 'NDR', ndr.id, { status, adminNote }, req.ip);
    res.json({ success: true, ndr });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
