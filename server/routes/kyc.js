// routes/kyc.js — Shiporax v9 (PostgreSQL) — FIXED
// Fixed: switched from MongoDB User model to PostgreSQL User model
// Fixed: kyc fields are flat on User (kycStatus, kycDocs, kycData, etc.) not nested
const express = require('express');
const router  = express.Router();
const multer  = require('multer');
const path    = require('path');
const { User } = require('../models/pg/index');
const { protect, adminOnly, logActivity } = require('../middleware/auth');
const { createNotification }              = require('../utils/notifications');

// ─── MULTER ───────────────────────────────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, 'uploads/kyc/'),
  filename:    (req, file, cb) => cb(null,
    `${req.user.id}-${file.fieldname}-${Date.now()}${path.extname(file.originalname)}`)
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = /^(image\/(jpeg|png|gif|webp)|application\/pdf)$/.test(file.mimetype);
    cb(ok ? null : new Error('Only images (JPG/PNG/WEBP) and PDF allowed'), ok);
  }
});
const kycFields = upload.fields([
  { name: 'panDocument',     maxCount: 1 },
  { name: 'aadhaarDocument', maxCount: 1 },
  { name: 'bankDocument',    maxCount: 1 }
]);

// ─── POST /api/kyc/submit — client submits KYC ───────────────────────────────
router.post('/submit', protect, kycFields, async (req, res) => {
  try {
    const user = await User.findByPk(req.user.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    if (['pending', 'approved'].includes(user.kycStatus)) {
      return res.status(400).json({
        success: false,
        message: user.kycStatus === 'approved'
          ? 'Your KYC is already approved.'
          : 'Your KYC is already under review. Please wait.'
      });
    }

    const { panNumber, aadhaarNumber, bankAccountName, bankAccountNumber, bankIFSC, bankName, gstNumber } = req.body;

    if (!panNumber) return res.status(400).json({ success: false, message: 'PAN number is required' });
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(panNumber.toUpperCase()))
      return res.status(400).json({ success: false, message: 'Invalid PAN format (e.g. ABCDE1234F)' });
    if (!aadhaarNumber) return res.status(400).json({ success: false, message: 'Aadhaar number is required' });
    if (!/^\d{12}$/.test(aadhaarNumber.replace(/\s/g, '')))
      return res.status(400).json({ success: false, message: 'Aadhaar must be 12 digits' });
    if (!bankAccountName)   return res.status(400).json({ success: false, message: 'Bank account name is required' });
    if (!bankAccountNumber) return res.status(400).json({ success: false, message: 'Bank account number is required' });
    if (!bankIFSC) return res.status(400).json({ success: false, message: 'IFSC code is required' });
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(bankIFSC.toUpperCase()))
      return res.status(400).json({ success: false, message: 'Invalid IFSC format (e.g. SBIN0001234)' });
    if (gstNumber && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[A-Z0-9]{3}$/.test(gstNumber.toUpperCase()))
      return res.status(400).json({ success: false, message: 'Invalid GST number format' });

    // File uploads
    const f = req.files || {};
    const docs = {};
    if (f.panDocument?.[0])     docs.panDocument     = f.panDocument[0].path;
    if (f.aadhaarDocument?.[0]) docs.aadhaarDocument = f.aadhaarDocument[0].path;
    if (f.bankDocument?.[0])    docs.bankDocument    = f.bankDocument[0].path;

    await user.update({
      kycStatus: 'pending',
      kycSubmittedAt: new Date(),
      kycRejectionReason: null,
      kycDocs: docs,
      kycData: {
        panNumber:         panNumber.toUpperCase(),
        aadhaarNumber:     aadhaarNumber.replace(/\s/g, ''),
        bankAccountName,
        bankAccountNumber,
        bankIFSC:          bankIFSC.toUpperCase(),
        bankName:          bankName || '',
        gstNumber:         gstNumber ? gstNumber.toUpperCase() : ''
      }
    });

    await logActivity(req.user.id, 'client', 'KYC_SUBMIT', 'User', user.id, {}, req.ip);
    res.json({ success: true, message: 'KYC submitted successfully. Under review.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── GET /api/kyc/status — client gets own KYC status ────────────────────────
router.get('/status', protect, async (req, res) => {
  try {
    const user = await User.findByPk(req.user.id, {
      attributes: ['id', 'kycStatus', 'kycDocs', 'kycData', 'kycSubmittedAt', 'kycReviewedAt', 'kycRejectionReason']
    });
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    // Return in a shape compatible with what the client panel expects
    // Flatten kycData fields into kyc object for client panel compatibility
    const kycData = user.kycData || {};
    res.json({
      success: true,
      kyc: {
        status:           user.kycStatus,
        docs:             user.kycDocs,
        submittedAt:      user.kycSubmittedAt,
        reviewedAt:       user.kycReviewedAt,
        rejectionReason:  user.kycRejectionReason,
        // Flatten kycData fields directly (client panel expects these at top level)
        panNumber:        kycData.panNumber,
        aadhaarNumber:    kycData.aadhaarNumber,
        bankAccountName:  kycData.bankAccountName,
        bankAccountNumber:kycData.bankAccountNumber,
        bankIFSC:         kycData.bankIFSC,
        bankName:         kycData.bankName,
        gstNumber:        kycData.gstNumber
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── GET /api/kyc/admin/list — admin lists all KYC submissions ────────────────
router.get('/admin/list', protect, adminOnly, async (req, res) => {
  try {
    const where = {};
    if (req.query.status) where.kycStatus = req.query.status;
    else where.kycStatus = ['pending','approved','rejected'];  // exclude not_submitted by default

    const { Op } = require('../models/pg/index');
    const users = await User.findAll({
      where: req.query.status ? { kycStatus: req.query.status } : { kycStatus: { [Op.ne]: 'not_submitted' } },
      attributes: ['id','name','email','phone','kycStatus','kycDocs','kycData','kycSubmittedAt','kycReviewedAt','kycRejectionReason','createdAt'],
      order: [['kycSubmittedAt', 'DESC']]
    });
    res.json({ success: true, users });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── GET /api/kyc/admin/:userId — admin gets one user's KYC ──────────────────
router.get('/admin/:userId', protect, adminOnly, async (req, res) => {
  try {
    const user = await User.findByPk(req.params.userId, {
      attributes: ['id','name','email','phone','kycStatus','kycDocs','kycData','kycSubmittedAt','kycReviewedAt','kycRejectionReason']
    });
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    res.json({ success: true, user });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── POST /api/kyc/admin/review/:userId — admin approve/reject ────────────────
router.post('/admin/review/:userId', protect, adminOnly, async (req, res) => {
  try {
    const { status, reason } = req.body;
    if (!['approved', 'rejected'].includes(status))
      return res.status(400).json({ success: false, message: 'Status must be approved or rejected' });

    const user = await User.findByPk(req.params.userId);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    await user.update({
      kycStatus:          status,
      kycReviewedAt:      new Date(),
      kycReviewedBy:      req.user.id,
      kycRejectionReason: status === 'rejected' ? (reason || 'No reason given') : null
    });

    await logActivity(req.user.id, 'admin', `KYC_${status.toUpperCase()}`, 'User', user.id, { reason }, req.ip);
    await createNotification(
      user.id, 'kyc_update',
      `KYC ${status}`,
      status === 'approved' ? 'Your KYC has been approved!' : `KYC rejected: ${reason || 'Please resubmit.'}`,
      user.id,
      user.whatsappNotifications
    );

    res.json({ success: true, message: `KYC ${status}` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
