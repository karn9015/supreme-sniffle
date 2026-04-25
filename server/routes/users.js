// routes/users.js — Shiporax v9 (PostgreSQL) — FIXED
// Fixed: /me/* routes MUST come BEFORE /:id to avoid 'me' being treated as a UUID
// Fixed: Added missing admin endpoints: /block, /flag, /limits, /set-password
// Fixed: Added /logs/activity and /export/csv
// Fixed: Added kycStatus filter support in GET /
// Fixed: Added isFlagged, limits (maxOrdersPerDay, codLimit) to PATCH /:id
const express = require('express');
const router  = express.Router();
const bcrypt  = require('bcryptjs');
const { User, ShippingRate, Courier, ActivityLog, Op } = require('../models/pg/index');
const { protect, adminOnly, logActivity } = require('../middleware/auth');

// ─── /me routes MUST be before /:id ──────────────────────────────────────────

// GET /api/users/me/profile — client gets own profile
router.get('/me/profile', protect, async (req, res) => {
  try {
    const user = await User.findByPk(req.user.id, { attributes: { exclude: ['password'] } });
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    res.json({ success: true, user });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// PATCH /api/users/me/profile — client updates own profile
router.patch('/me/profile', protect, async (req, res) => {
  try {
    const user = await User.findByPk(req.user.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    const { name, phone, companyName, gstNumber } = req.body;
    const updates = {};
    if (name        !== undefined) updates.name        = name;
    if (phone       !== undefined) updates.phone       = phone;
    if (companyName !== undefined) updates.companyName = companyName;
    if (gstNumber   !== undefined) updates.gstNumber   = gstNumber;
    if (req.body.password) {
      if (!req.body.currentPassword)
        return res.status(400).json({ success: false, message: 'currentPassword required' });
      const valid = await bcrypt.compare(req.body.currentPassword, user.password);
      if (!valid) return res.status(400).json({ success: false, message: 'Current password incorrect' });
      updates.password = await bcrypt.hash(req.body.password, 12);
    }
    await user.update(updates);
    const safe = { ...user.toJSON(), password: undefined };
    res.json({ success: true, user: safe });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── ADMIN: Activity logs ──────────────────────────────────────────────────────
// GET /api/users/logs/activity
router.get('/logs/activity', protect, adminOnly, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const logs  = await ActivityLog.findAll({
      include: [{ model: User, as: 'actor', attributes: ['id','name','email'], required: false }],
      order: [['createdAt', 'DESC']],
      limit
    });
    res.json({ success: true, logs });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── ADMIN: Export CSV ────────────────────────────────────────────────────────
// GET /api/users/export/csv
router.get('/export/csv', protect, adminOnly, async (req, res) => {
  try {
    const where = {};
    if (req.query.search) {
      where[Op.or] = [
        { name:  { [Op.iLike]: `%${req.query.search}%` } },
        { email: { [Op.iLike]: `%${req.query.search}%` } }
      ];
    }
    const users = await User.findAll({ where, attributes: { exclude: ['password'] }, order: [['createdAt','DESC']], limit: 10000 });
    const rows  = users.map(u => [u.id, u.name, u.email, u.phone||'', u.companyName||'', u.role, u.kycStatus, u.walletBalance, u.isBlocked, u.createdAt].join(','));
    const csv   = ['ID,Name,Email,Phone,Company,Role,KYC Status,Wallet,Blocked,Created', ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="users.csv"');
    res.send(csv);
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── ADMIN: List all users ─────────────────────────────────────────────────────
// GET /api/users
router.get('/', protect, adminOnly, async (req, res) => {
  try {
    const page  = parseInt(req.query.page)  || 1;
    const limit = parseInt(req.query.limit) || 20;
    const where = {};
    if (req.query.search) {
      where[Op.or] = [
        { name:  { [Op.iLike]: `%${req.query.search}%` } },
        { email: { [Op.iLike]: `%${req.query.search}%` } }
      ];
    }
    if (req.query.role)      where.role      = req.query.role;
    if (req.query.isBlocked) where.isBlocked = req.query.isBlocked === 'true';
    if (req.query.kycStatus) where.kycStatus = req.query.kycStatus;

    const { count, rows: users } = await User.findAndCountAll({
      where,
      attributes: { exclude: ['password'] },
      order: [['createdAt', 'DESC']],
      limit, offset: (page - 1) * limit
    });
    res.json({ success: true, users, total: count, page, pages: Math.ceil(count / limit) });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── ADMIN: Get single user ────────────────────────────────────────────────────
// GET /api/users/:id
router.get('/:id', protect, adminOnly, async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id, { attributes: { exclude: ['password'] } });
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    res.json({ success: true, user });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── ADMIN: Block / Unblock ────────────────────────────────────────────────────
// PATCH /api/users/:id/block
router.patch('/:id/block', protect, adminOnly, async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    if (user.role === 'admin') return res.status(400).json({ success: false, message: 'Cannot block admin' });
    await user.update({ isBlocked: !user.isBlocked });
    await logActivity(req.user.id, 'admin', user.isBlocked ? 'USER_BLOCK' : 'USER_UNBLOCK', 'User', user.id, {}, req.ip);
    res.json({ success: true, isBlocked: user.isBlocked, message: `User ${user.isBlocked ? 'blocked' : 'unblocked'}` });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── ADMIN: Flag / Unflag ──────────────────────────────────────────────────────
// PATCH /api/users/:id/flag
router.patch('/:id/flag', protect, adminOnly, async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    await user.update({ isFlagged: !user.isFlagged });
    await logActivity(req.user.id, 'admin', user.isFlagged ? 'USER_FLAG' : 'USER_UNFLAG', 'User', user.id, {}, req.ip);
    res.json({ success: true, isFlagged: user.isFlagged, message: `User ${user.isFlagged ? 'flagged' : 'unflagged'}` });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── ADMIN: Set per-user limits ────────────────────────────────────────────────
// PATCH /api/users/:id/limits
router.patch('/:id/limits', protect, adminOnly, async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    const updates = {};
    if (req.body.maxOrdersPerDay !== undefined) updates.maxOrdersPerDay = req.body.maxOrdersPerDay;
    if (req.body.codLimit        !== undefined) updates.codLimit        = req.body.codLimit;
    await user.update(updates);
    await logActivity(req.user.id, 'admin', 'USER_LIMITS', 'User', user.id, updates, req.ip);
    res.json({ success: true, message: 'Limits updated', user: { maxOrdersPerDay: user.maxOrdersPerDay, codLimit: user.codLimit } });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── ADMIN: Set password for a client ─────────────────────────────────────────
// PATCH /api/users/:id/set-password
router.patch('/:id/set-password', protect, adminOnly, async (req, res) => {
  try {
    const { password } = req.body;
    if (!password || password.length < 6)
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    await user.update({ password: await bcrypt.hash(password, 12) });
    await logActivity(req.user.id, 'admin', 'USER_SET_PASSWORD', 'User', user.id, {}, req.ip);
    res.json({ success: true, message: 'Password updated successfully' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── ADMIN: Update user (general) ─────────────────────────────────────────────
// PATCH /api/users/:id
router.patch('/:id', protect, adminOnly, async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    const { name, email, phone, companyName, gstNumber, role, isBlocked, isActive, walletBalance } = req.body;
    const updates = {};
    if (name          !== undefined) updates.name          = name;
    if (email         !== undefined) updates.email         = email;
    if (phone         !== undefined) updates.phone         = phone;
    if (companyName   !== undefined) updates.companyName   = companyName;
    if (gstNumber     !== undefined) updates.gstNumber     = gstNumber;
    if (role          !== undefined) updates.role          = role;
    if (isBlocked     !== undefined) updates.isBlocked     = isBlocked;
    if (isActive      !== undefined) updates.isActive      = isActive;
    if (walletBalance !== undefined) updates.walletBalance = walletBalance;
    if (req.body.password) updates.password = await bcrypt.hash(req.body.password, 12);
    await user.update(updates);
    await logActivity(req.user.id, 'admin', 'USER_UPDATE', 'User', user.id, updates, req.ip);
    const safe = { ...user.toJSON(), password: undefined };
    res.json({ success: true, user: safe });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── ADMIN: Delete user ────────────────────────────────────────────────────────
// DELETE /api/users/:id
router.delete('/:id', protect, adminOnly, async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    if (user.role === 'admin') return res.status(400).json({ success: false, message: 'Cannot delete admin' });
    await user.destroy();
    res.json({ success: true, message: 'User deleted' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── ADMIN: Shipping rates for a user ─────────────────────────────────────────
// GET /api/users/:id/rates
router.get('/:id/rates', protect, adminOnly, async (req, res) => {
  try {
    const rates = await ShippingRate.findAll({
      where: { userId: req.params.id },
      include: [{ model: Courier, as: 'courier', attributes: ['id','name','code'] }]
    });
    res.json({ success: true, rates });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

module.exports = router;
