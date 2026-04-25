// routes/analytics.js — Shiporax v9 (PostgreSQL) — FIXED
// Fixed: admin panel calls /api/analytics/admin/dashboard (not /dashboard)
// Fixed: response shape matches what admin panel expects: { stats, recentRecharges }
// Fixed: added all stats fields: pendingKYC, openTickets, codPending, totalRecharge etc.
const express = require('express');
const router  = express.Router();
const { sequelize } = require('../config/database');
const { Order, User, WalletTransaction, WalletRecharge, SupportTicket, NDR, CodReconciliation, Op } = require('../models/pg/index');
const { protect, adminOnly } = require('../middleware/auth');

// ─── GET /api/analytics/admin/dashboard — admin dashboard stats ───────────────
router.get('/admin/dashboard', protect, adminOnly, async (req, res) => {
  try {
    const today = new Date(); today.setHours(0, 0, 0, 0);

    const [
      totalOrders,
      todayOrders,
      totalUsers,
      deliveredCount,
      rtoCount,
      ndrCount,
      pendingKYC,
      openTickets,
      codPendingResult,
      totalRechargeResult,
      recentRecharges,
      statusCounts
    ] = await Promise.all([
      Order.count(),
      Order.count({ where: { createdAt: { [Op.gte]: today } } }),
      User.count({ where: { role: 'client' } }),
      Order.count({ where: { status: 'delivered' } }),
      Order.count({ where: { status: 'rto' } }),
      Order.count({ where: { status: 'ndr' } }),
      User.count({ where: { kycStatus: 'pending' } }),
      SupportTicket.count({ where: { status: ['open','in_progress'] } }),
      CodReconciliation.sum('expectedAmount', { where: { status: 'pending' } }),
      WalletRecharge.sum('amount', { where: { status: 'completed' } }),
      WalletRecharge.findAll({
        include: [{ model: User, as: 'user', attributes: ['id','name','email'] }],
        order: [['createdAt','DESC']],
        limit: 5
      }),
      Order.findAll({
        attributes: ['status', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
        group: ['status'],
        raw: true
      })
    ]);

    const byStatus = {};
    statusCounts.forEach(s => { byStatus[s.status] = parseInt(s.count); });

    res.json({
      success: true,
      stats: {
        totalOrders,
        todayOrders,
        totalUsers,
        deliveredCount,
        rtoCount,
        ndrCount,
        pendingKYC,
        openTickets,
        codPending:    codPendingResult    || 0,
        totalRecharge: totalRechargeResult || 0,
        byStatus
      },
      recentRecharges
    });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── GET /api/analytics/dashboard — legacy alias (same as admin/dashboard) ────
router.get('/dashboard', protect, adminOnly, async (req, res) => {
  // Forward to same logic
  req.url = '/admin/dashboard';
  router.handle(req, res, () => {});
});

// ─── GET /api/analytics/client — client dashboard stats ───────────────────────
router.get('/client', protect, async (req, res) => {
  try {
    const userId = req.user.id;
    const [total, byStatusRaw, recentOrders] = await Promise.all([
      Order.count({ where: { userId } }),
      Order.findAll({
        attributes: ['status', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
        where: { userId },
        group: ['status'],
        raw: true
      }),
      Order.findAll({ where: { userId }, order: [['createdAt','DESC']], limit: 5 })
    ]);
    const statusMap = {};
    byStatusRaw.forEach(s => { statusMap[s.status] = parseInt(s.count); });
    res.json({ success: true, total, byStatus: statusMap, recentOrders });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

module.exports = router;
