// routes/auth.js — Shiporax v9 (PostgreSQL)
const express  = require('express');
const router   = express.Router();
const jwt      = require('jsonwebtoken');
const bcrypt   = require('bcryptjs');
const crypto   = require('crypto');
const { User } = require('../models/pg/index');
const { protect, adminOnly, logActivity } = require('../middleware/auth');

const signToken = (id) =>
  jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });

router.post('/register', async (req, res) => {
  try {
    const { name, email, password, phone, companyName } = req.body;
    if (!name || !email || !password)
      return res.status(400).json({ success: false, message: 'name, email and password required' });
    const existing = await User.findOne({ where: { email } });
    if (existing) return res.status(400).json({ success: false, message: 'Email already registered' });
    const hashed = await bcrypt.hash(password, 12);
    const user = await User.create({ name, email, password: hashed, phone, companyName, role: 'client' });
    const token = signToken(user.id);
    res.status(201).json({ success: true, token, user: { id: user.id, name, email, role: user.role } });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password)
      return res.status(400).json({ success: false, message: 'email and password required' });
    const user = await User.findOne({ where: { email } });
    if (!user) return res.status(401).json({ success: false, message: 'Invalid credentials' });
    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(401).json({ success: false, message: 'Invalid credentials' });
    if (user.isBlocked) return res.status(403).json({ success: false, message: 'Account is blocked' });
    const token = signToken(user.id);
    await logActivity(user.id, user.role, 'LOGIN', 'User', user.id, {}, req.ip);
    res.json({
      success: true, token,
      user: { id: user.id, name: user.name, email: user.email, role: user.role, walletBalance: user.walletBalance }
    });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.post('/impersonate/:userId', protect, adminOnly, async (req, res) => {
  try {
    const target = await User.findByPk(req.params.userId);
    if (!target) return res.status(404).json({ success: false, message: 'User not found' });
    const token = signToken(target.id);
    await logActivity(req.user.id, 'admin', 'IMPERSONATE', 'User', target.id, { targetEmail: target.email }, req.ip);
    res.json({ success: true, token, user: { id: target.id, name: target.name, email: target.email, role: target.role } });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.get('/me', protect, (req, res) => {
  res.json({ success: true, user: req.user });
});

module.exports = router;
