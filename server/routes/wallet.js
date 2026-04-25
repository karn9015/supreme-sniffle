// routes/wallet.js — Shiporax v9 (PostgreSQL)
const express = require('express');
const router  = express.Router();
const { sequelize } = require('../config/database');
const { User, WalletTransaction, WalletRecharge } = require('../models/pg/index');
const { protect, adminOnly, logActivity } = require('../middleware/auth');

// GET /api/wallet — get balance + transactions
router.get('/', protect, async (req, res) => {
  try {
    const userId = req.user.role === 'admin' && req.query.userId ? req.query.userId : req.user.id;
    const user   = await User.findByPk(userId, { attributes: ['id','name','walletBalance'] });
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    const page  = parseInt(req.query.page)  || 1;
    const limit = parseInt(req.query.limit) || 20;
    const { count, rows: transactions } = await WalletTransaction.findAndCountAll({
      where: { userId },
      order: [['createdAt','DESC']],
      limit, offset: (page-1)*limit
    });
    res.json({ success: true, balance: parseFloat(user.walletBalance), transactions, total: count, page, pages: Math.ceil(count/limit) });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// POST /api/wallet/credit — admin credits wallet
router.post('/credit', protect, adminOnly, async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const { userId, amount, description, reference } = req.body;
    if (!userId || !amount || amount <= 0)
      return res.status(400).json({ success: false, message: 'userId and positive amount required' });
    const user = await User.findByPk(userId, { transaction: t, lock: true });
    if (!user) { await t.rollback(); return res.status(404).json({ success: false, message: 'User not found' }); }
    const newBalance = parseFloat(user.walletBalance) + parseFloat(amount);
    await user.update({ walletBalance: newBalance }, { transaction: t });
    await WalletTransaction.create({
      userId, type: 'credit', amount: parseFloat(amount), balance: newBalance,
      description: description || 'Admin credit', reference, performedBy: req.user.id
    }, { transaction: t });
    await t.commit();
    await logActivity(req.user.id,'admin','WALLET_CREDIT','User',userId,{amount,newBalance},req.ip);
    res.json({ success: true, newBalance, message: `₹${amount} credited successfully` });
  } catch (err) { await t.rollback(); res.status(500).json({ success: false, message: err.message }); }
});

// POST /api/wallet/debit — admin debits wallet
router.post('/debit', protect, adminOnly, async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const { userId, amount, description, reference } = req.body;
    if (!userId || !amount || amount <= 0)
      return res.status(400).json({ success: false, message: 'userId and positive amount required' });
    const user = await User.findByPk(userId, { transaction: t, lock: true });
    if (!user) { await t.rollback(); return res.status(404).json({ success: false, message: 'User not found' }); }
    if (parseFloat(user.walletBalance) < parseFloat(amount)) {
      await t.rollback();
      return res.status(400).json({ success: false, message: 'Insufficient wallet balance' });
    }
    const newBalance = parseFloat(user.walletBalance) - parseFloat(amount);
    await user.update({ walletBalance: newBalance }, { transaction: t });
    await WalletTransaction.create({
      userId, type: 'debit', amount: parseFloat(amount), balance: newBalance,
      description: description || 'Admin debit', reference, performedBy: req.user.id
    }, { transaction: t });
    await t.commit();
    res.json({ success: true, newBalance, message: `₹${amount} debited successfully` });
  } catch (err) { await t.rollback(); res.status(500).json({ success: false, message: err.message }); }
});

// POST /api/wallet/recharge-request — client requests recharge
router.post('/recharge-request', protect, async (req, res) => {
  try {
    const { amount, paymentGateway, transactionId } = req.body;
    if (!amount || amount <= 0) return res.status(400).json({ success: false, message: 'positive amount required' });
    const recharge = await WalletRecharge.create({
      userId: req.user.id, amount, paymentGateway: paymentGateway||'manual', transactionId, status: 'pending'
    });
    res.status(201).json({ success: true, recharge });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// GET /api/wallet/recharges — admin sees all pending recharges
router.get('/recharges', protect, adminOnly, async (req, res) => {
  try {
    const where = {};
    if (req.query.status) where.status = req.query.status;
    const { count, rows: recharges } = await WalletRecharge.findAndCountAll({
      where, include: [{ model: User, as: 'user', attributes: ['id','name','email'] }],
      order: [['createdAt','DESC']],
      limit: parseInt(req.query.limit)||20, offset: ((parseInt(req.query.page)||1)-1)*(parseInt(req.query.limit)||20)
    });
    res.json({ success: true, recharges, total: count });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// POST /api/wallet/recharges/:id/approve
router.post('/recharges/:id/approve', protect, adminOnly, async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const recharge = await WalletRecharge.findByPk(req.params.id, { transaction: t, lock: true });
    if (!recharge) { await t.rollback(); return res.status(404).json({ success: false, message: 'Recharge not found' }); }
    if (recharge.status !== 'pending') { await t.rollback(); return res.status(400).json({ success: false, message: 'Already processed' }); }
    const user = await User.findByPk(recharge.userId, { transaction: t, lock: true });
    const newBalance = parseFloat(user.walletBalance) + parseFloat(recharge.amount);
    await user.update({ walletBalance: newBalance }, { transaction: t });
    await recharge.update({ status: 'completed' }, { transaction: t });
    await WalletTransaction.create({
      userId: recharge.userId, type: 'credit', amount: parseFloat(recharge.amount), balance: newBalance,
      description: 'Wallet recharge approved', reference: recharge.id, performedBy: req.user.id
    }, { transaction: t });
    await t.commit();
    await logActivity(req.user.id,'admin','RECHARGE_APPROVE','WalletRecharge',recharge.id,{amount:recharge.amount},req.ip);
    res.json({ success: true, newBalance, message: 'Recharge approved' });
  } catch (err) { await t.rollback(); res.status(500).json({ success: false, message: err.message }); }
});

module.exports = router;
