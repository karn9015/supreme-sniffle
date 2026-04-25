// routes/couriers.js — Shiporax v9 (PostgreSQL)
const express = require('express');
const router  = express.Router();
const { Courier, ShippingRate } = require('../models/pg/index');
const { protect, adminOnly, logActivity } = require('../middleware/auth');

router.get('/', protect, async (req, res) => {
  try {
    const where = {};
    if (req.user.role !== 'admin') where.isActive = true;
    if (req.query.active === 'true') where.isActive = true;
    const couriers = await Courier.findAll({ where, order: [['name','ASC']] });
    res.json({ success: true, couriers });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.post('/', protect, adminOnly, async (req, res) => {
  try {
    const { name, code, logoUrl, supportsCOD, apiConfig } = req.body;
    if (!name) return res.status(400).json({ success: false, message: 'name required' });
    const courier = await Courier.create({ name, code, logoUrl, supportsCOD, apiConfig: apiConfig||{} });
    await logActivity(req.user.id,'admin','COURIER_CREATE','Courier',courier.id,{name},req.ip);
    res.status(201).json({ success: true, courier });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.patch('/:id', protect, adminOnly, async (req, res) => {
  try {
    const courier = await Courier.findByPk(req.params.id);
    if (!courier) return res.status(404).json({ success: false, message: 'Courier not found' });
    await courier.update(req.body);
    res.json({ success: true, courier });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.delete('/:id', protect, adminOnly, async (req, res) => {
  try {
    const courier = await Courier.findByPk(req.params.id);
    if (!courier) return res.status(404).json({ success: false, message: 'Courier not found' });
    await courier.destroy();
    res.json({ success: true, message: 'Courier deleted' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// Shipping rates
router.get('/:id/rates', protect, async (req, res) => {
  try {
    const userId = req.user.role === 'admin' && req.query.userId ? req.query.userId : null;
    const { Op } = require('../models/pg/index');
    const where = { courierId: req.params.id, isActive: true };
    if (userId) { where.userId = { [Op.or]: [userId, null] }; }
    else { where.userId = null; }
    const rates = await ShippingRate.findAll({ where });
    res.json({ success: true, rates });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.post('/:id/rates', protect, adminOnly, async (req, res) => {
  try {
    const { userId, slabName, zones, minWeight, maxWeight, additionalWeightRate, codConfig, fuelSurcharge } = req.body;
    const rate = await ShippingRate.create({
      courierId: req.params.id, userId: userId||null,
      slabName: slabName||'Standard', zones: zones||{a:0,b:0,c:0,d:0,e:0},
      minWeight: minWeight||0, maxWeight: maxWeight||0.5,
      additionalWeightRate: additionalWeightRate||0,
      codConfig: codConfig||{type:'flat',flat:30,percent:1.5,thresholdAmount:1500,mode:'threshold'},
      fuelSurcharge: fuelSurcharge||0
    });
    res.status(201).json({ success: true, rate });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

module.exports = router;
