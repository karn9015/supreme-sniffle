// routes/warehouses.js — Shiporax v9 (PostgreSQL)
const express    = require('express');
const router     = express.Router();
const { Warehouse } = require('../models/pg/index');
const { protect, logActivity } = require('../middleware/auth');

router.get('/', protect, async (req, res) => {
  try {
    const where = req.user.role === 'admin' && req.query.userId
      ? { userId: req.query.userId }
      : { userId: req.user.id };
    const warehouses = await Warehouse.findAll({ where, order: [['createdAt','DESC']] });
    res.json({ success: true, warehouses });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.post('/', protect, async (req, res) => {
  try {
    const { name, warehouseCode, contactName, phone, email, address, landmark, city, state, pincode, gstNumber, isDefault } = req.body;
    if (!name || !pincode) return res.status(400).json({ success: false, message: 'name and pincode required' });
    if (isDefault) await Warehouse.update({ isDefault: false }, { where: { userId: req.user.id } });
    const warehouse = await Warehouse.create({
      userId: req.user.id, name, warehouseCode, contactName, phone, email,
      address, landmark, city, state, pincode, gstNumber, isDefault: isDefault || false
    });
    res.status(201).json({ success: true, warehouse });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.patch('/:id', protect, async (req, res) => {
  try {
    const warehouse = await Warehouse.findOne({ where: { id: req.params.id, userId: req.user.id } });
    if (!warehouse) return res.status(404).json({ success: false, message: 'Warehouse not found' });
    if (req.body.isDefault) await Warehouse.update({ isDefault: false }, { where: { userId: req.user.id } });
    await warehouse.update(req.body);
    res.json({ success: true, warehouse });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.delete('/:id', protect, async (req, res) => {
  try {
    const warehouse = await Warehouse.findOne({ where: { id: req.params.id, userId: req.user.id } });
    if (!warehouse) return res.status(404).json({ success: false, message: 'Warehouse not found' });
    await warehouse.destroy();
    res.json({ success: true, message: 'Warehouse deleted' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

module.exports = router;
