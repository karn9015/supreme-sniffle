// routes/tickets.js — Shiporax v9 (PostgreSQL) — FIXED
// Fixed: switched from MongoDB models to PostgreSQL (Sequelize) models
// Fixed: req.user._id → req.user.id, User.findById → User.findByPk
// Fixed: uses JSONB replies array on SupportTicket instead of populated sub-documents
const express = require('express');
const router  = express.Router();
const { SupportTicket, User, Order } = require('../models/pg/index');
const { protect, adminOnly, logActivity } = require('../middleware/auth');
const { createNotification } = require('../utils/notifications');
const crypto = require('crypto');

// ─── POST /api/tickets — client creates ticket ────────────────────────────────
router.post('/', protect, async (req, res) => {
  try {
    const { subject, category, priority, message, relatedOrder, initialMessage } = req.body;
    const msgText = message || initialMessage || '';
    if (!subject) return res.status(400).json({ success: false, message: 'subject is required' });

    const ticketId = 'TKT-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const replies  = msgText ? [{ author: req.user.id, authorName: req.user.name, authorRole: req.user.role, message: msgText, createdAt: new Date() }] : [];

    const ticket = await SupportTicket.create({
      ticketId,
      userId: req.user.id,
      orderId: relatedOrder || null,
      subject, category, priority,
      initialMessage: msgText,
      replies
    });

    res.status(201).json({ success: true, ticket });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── GET /api/tickets — list (client = own, admin = all) ─────────────────────
router.get('/', protect, async (req, res) => {
  try {
    const where = {};
    if (req.user.role !== 'admin') where.userId = req.user.id;
    else if (req.query.userId)     where.userId = req.query.userId;
    if (req.query.status)          where.status = req.query.status;

    const tickets = await SupportTicket.findAll({
      where,
      include: [
        { model: User,  as: 'user',  attributes: ['id','name','email'] },
        { model: Order, as: 'order', attributes: ['id','orderId'], required: false }
      ],
      order: [['updatedAt', 'DESC']]
    });

    res.json({ success: true, tickets });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── GET /api/tickets/:id ─────────────────────────────────────────────────────
router.get('/:id', protect, async (req, res) => {
  try {
    const ticket = await SupportTicket.findByPk(req.params.id, {
      include: [{ model: User, as: 'user', attributes: ['id','name','email'] }]
    });
    if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found' });
    if (req.user.role !== 'admin' && ticket.userId !== req.user.id)
      return res.status(403).json({ success: false, message: 'Forbidden' });
    res.json({ success: true, ticket });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/tickets/:id/reply ─────────────────────────────────────────────
router.post('/:id/reply', protect, async (req, res) => {
  try {
    const ticket = await SupportTicket.findByPk(req.params.id);
    if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found' });
    if (req.user.role !== 'admin' && ticket.userId !== req.user.id)
      return res.status(403).json({ success: false, message: 'Forbidden' });

    const replies = [...(ticket.replies || []), {
      author:     req.user.id,
      authorName: req.user.name,
      authorRole: req.user.role,
      message:    req.body.message || '',
      createdAt:  new Date()
    }];

    const updates = { replies };
    if (req.user.role === 'admin') updates.status = 'in_progress';
    await ticket.update(updates);

    // Notify client on admin reply
    if (req.user.role === 'admin') {
      const owner = await User.findByPk(ticket.userId);
      if (owner) {
        await createNotification(
          ticket.userId, 'ticket_reply',
          `Reply on Ticket ${ticket.ticketId}`,
          'Admin replied to your support ticket.',
          ticket.id,
          owner.whatsappNotifications
        );
      }
    }

    res.json({ success: true, ticket });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── PATCH /api/tickets/:id/status — admin changes status ────────────────────
router.patch('/:id/status', protect, adminOnly, async (req, res) => {
  try {
    const { status } = req.body;
    const valid = ['open', 'in_progress', 'resolved', 'closed'];
    if (!valid.includes(status)) return res.status(400).json({ success: false, message: 'Invalid status' });

    const ticket = await SupportTicket.findByPk(req.params.id);
    if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found' });
    await ticket.update({ status });

    await logActivity(req.user.id, 'admin', 'TICKET_STATUS', 'SupportTicket', ticket.id, { status }, req.ip);
    res.json({ success: true, ticket });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
