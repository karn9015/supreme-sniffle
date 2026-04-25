// routes/cod.js — Shiporax v9 (PostgreSQL) — FIXED
// Fixed: switched from MongoDB models to PostgreSQL (Sequelize) models
const express = require('express');
const router  = express.Router();
const { CodReconciliation, Order, User } = require('../models/pg/index');
const { protect, adminOnly, logActivity } = require('../middleware/auth');

// ─── GET /api/cod — list COD records ─────────────────────────────────────────
router.get('/', protect, async (req, res) => {
  try {
    const where = {};
    if (req.user.role !== 'admin') where.userId = req.user.id;
    else if (req.query.userId)     where.userId = req.query.userId;
    if (req.query.status)          where.status = req.query.status;

    const records = await CodReconciliation.findAll({
      where,
      include: [
        { model: Order, as: 'order', attributes: ['id','orderId','awbNumber','status'] },
        { model: User,  as: 'user',  attributes: ['id','name','email'] }
      ],
      order: [['createdAt', 'DESC']]
    });

    const totalExpected = records.reduce((s, r) => s + parseFloat(r.expectedAmount || 0), 0);
    const totalReceived = records.reduce((s, r) => s + parseFloat(r.receivedAmount || 0), 0);
    const pending = records.filter(r => r.status === 'pending').length;

    res.json({
      success: true,
      records,
      summary: { totalExpected, totalReceived, pending, balance: totalExpected - totalReceived }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/cod — create COD record ───────────────────────────────────────
router.post('/', protect, adminOnly, async (req, res) => {
  try {
    const { orderId, expectedAmount } = req.body;
    const order = await Order.findOne({ where: { orderId } });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    if (order.paymentMode !== 'cod') return res.status(400).json({ success: false, message: 'Not a COD order' });

    const existing = await CodReconciliation.findOne({ where: { orderId: order.id } });
    if (existing) return res.status(400).json({ success: false, message: 'COD record already exists' });

    const record = await CodReconciliation.create({
      orderId: order.id,
      userId:  order.userId,
      awbNumber:      order.awbNumber,
      expectedAmount: expectedAmount || order.codAmount
    });

    res.status(201).json({ success: true, record });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── PATCH /api/cod/:id — admin updates reconciliation ───────────────────────
router.patch('/:id', protect, adminOnly, async (req, res) => {
  try {
    const { receivedAmount, status, remarks } = req.body;
    const record = await CodReconciliation.findByPk(req.params.id);
    if (!record) return res.status(404).json({ success: false, message: 'Record not found' });

    const history = [...(record.history || []), {
      action:      `Updated: received=₹${receivedAmount}, status=${status}`,
      amount:      receivedAmount,
      performedBy: req.user.id,
      at:          new Date()
    }];

    const updates = { history };
    if (receivedAmount !== undefined) updates.receivedAmount = receivedAmount;
    if (status)   updates.status  = status;
    if (remarks)  updates.remarks = remarks;
    if (status === 'settled') updates.settlementDate = new Date();
    await record.update(updates);

    await logActivity(req.user.id, 'admin', 'COD_UPDATE', 'CodReconciliation', record.id,
      { receivedAmount, status }, req.ip);

    res.json({ success: true, record });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
