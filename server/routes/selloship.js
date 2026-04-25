// routes/selloship.js — Shiporax v9
// FIXES: /mappings no longer blocked by token middleware
// Multi-account: each courier has its own Selloship account
// Status after shipping = pickup_scheduled (not in_transit)
// Client errors never mention "Selloship"

const express = require('express');
const router  = express.Router();
const {
  Order, Courier, Warehouse, SelloshipAccount, SelloshipMapping
} = require('../models/pg/index');
const { Op } = require('../models/pg/index');
const { protect, adminOnly, logActivity } = require('../middleware/auth');
const {
  getDefaultSelloToken, getTokenForCourier, getTokenForAccount,
  buildForwardPayload, createWaybill, createReverseWaybill,
  getWaybillStatus, cancelWaybill, generateManifest,
  orderToPayloadParams, verifyWebhookSignature,
  SELLOSHIP_STATUS_MAP, getNextPollInterval, isTerminalStatus
} = require('../utils/selloship');
const { startTracking, stopTracking } = require('../utils/trackingPoller');

// ─── Paths that skip the Selloship token middleware ───────────────────────────
const NO_TOKEN_PATHS = ['/webhook','/mappings','/accounts','/unmapped-couriers','/ping'];

router.use(async (req, res, next) => {
  const skip = NO_TOKEN_PATHS.some(p => req.path === p || req.path.startsWith(p+'/') || req.path.startsWith(p+'?'));
  if (skip) return next();
  try {
    const { token, account } = await getDefaultSelloToken();
    req.selloToken = token; req.selloAccount = account;
    next();
  } catch (err) {
    return res.status(503).json({
      success: false,
      message: 'Shipping partner not configured. Go to Admin → Settings → Courier APIs.',
      detail: req.user?.role === 'admin' ? err.message : undefined
    });
  }
});

// ─── PING ─────────────────────────────────────────────────────────────────────
router.get('/ping', protect, adminOnly, (req, res) =>
  res.json({ success: true, message: 'Shipping credentials valid ✅' })
);

// ══════════════════════════════════════════════════════════════════════════════
// ACCOUNTS (multi-account management)
// ══════════════════════════════════════════════════════════════════════════════

router.get('/accounts', protect, adminOnly, async (req, res) => {
  try {
    const accounts = await SelloshipAccount.findAll({
      attributes: ['id','label','username','isActive','notes','priority','createdAt','updatedAt'],
      order: [['priority','ASC']]
    });
    res.json({ success: true, accounts });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.post('/accounts', protect, adminOnly, async (req, res) => {
  try {
    const { label, username, password, notes, priority, isActive } = req.body;
    if (!label || !username || !password)
      return res.status(400).json({ success: false, message: 'label, username and password required' });

    // Test credentials before saving
    const { getToken } = require('../utils/selloship');
    try { await getToken(username, password); }
    catch (authErr) { return res.status(400).json({ success: false, message: `Credential check failed: ${authErr.message}` }); }

    const account = await SelloshipAccount.create({
      label, username, password, notes: notes||'',
      priority: priority||1, isActive: isActive??true, updatedBy: req.user.id
    });
    await logActivity(req.user.id,'admin','SELLOSHIP_ACCOUNT_CREATE','SelloshipAccount',account.id,{label,username},req.ip);
    res.status(201).json({ success: true, account: { ...account.toJSON(), password: '***' } });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.patch('/accounts/:id', protect, adminOnly, async (req, res) => {
  try {
    const account = await SelloshipAccount.findByPk(req.params.id);
    if (!account) return res.status(404).json({ success: false, message: 'Account not found' });
    const { label, username, password, notes, priority, isActive } = req.body;
    if (label    !== undefined) account.label    = label;
    if (username !== undefined) account.username = username;
    if (password && password !== '***') account.password = password;
    if (notes    !== undefined) account.notes    = notes;
    if (priority !== undefined) account.priority = priority;
    if (isActive !== undefined) account.isActive = isActive;
    account.updatedBy = req.user.id;
    await account.save();
    await logActivity(req.user.id,'admin','SELLOSHIP_ACCOUNT_UPDATE','SelloshipAccount',account.id,{},req.ip);
    res.json({ success: true, account: { ...account.toJSON(), password: '***' } });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.delete('/accounts/:id', protect, adminOnly, async (req, res) => {
  try {
    const account = await SelloshipAccount.findByPk(req.params.id);
    if (!account) return res.status(404).json({ success: false, message: 'Account not found' });
    const mappingCount = await SelloshipMapping.count({ where: { accountId: req.params.id, isActive: true } });
    if (mappingCount > 0)
      return res.status(400).json({ success: false, message: `Cannot delete: ${mappingCount} active courier mapping(s) use this account.` });
    await account.destroy();
    res.json({ success: true, message: 'Account deleted' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.post('/accounts/:id/test', protect, adminOnly, async (req, res) => {
  try {
    const account = await SelloshipAccount.findByPk(req.params.id);
    if (!account) return res.status(404).json({ success: false, message: 'Account not found' });
    const { getToken, clearTokenCache } = require('../utils/selloship');
    await clearTokenCache(account.username);
    await getToken(account.username, account.password);
    res.json({ success: true, message: `"${account.label}" credentials valid ✅` });
  } catch (err) {
    res.status(400).json({ success: false, message: `Test failed: ${err.message}` });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// MAPPINGS
// ══════════════════════════════════════════════════════════════════════════════

router.get('/mappings', protect, adminOnly, async (req, res) => {
  try {
    const mappings = await SelloshipMapping.findAll({
      include: [
        { model: Courier, as: 'courier', attributes: ['id','name','code','isActive'] },
        { model: SelloshipAccount, as: 'account', attributes: ['id','label','username','isActive'] }
      ],
      order: [['createdAt','DESC']]
    });
    res.json({ success: true, mappings });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.post('/mappings', protect, adminOnly, async (req, res) => {
  try {
    const { courierId, accountId, selloshipCourierId, selloshipCourierName, isAutoRoute, isActive, notes } = req.body;
    if (!courierId || !accountId)
      return res.status(400).json({ success: false, message: 'courierId and accountId required' });
    const [courier, account] = await Promise.all([Courier.findByPk(courierId), SelloshipAccount.findByPk(accountId)]);
    if (!courier) return res.status(404).json({ success: false, message: 'Courier not found' });
    if (!account) return res.status(404).json({ success: false, message: 'Account not found' });
    const [mapping] = await SelloshipMapping.upsert({
      courierId, accountId,
      selloshipCourierId:   selloshipCourierId||'',
      selloshipCourierName: selloshipCourierName||'',
      isAutoRoute: isAutoRoute??false, isActive: isActive??true,
      notes: notes||'', updatedBy: req.user.id
    }, { returning: true, conflictFields: ['courierId'] });
    const full = await SelloshipMapping.findByPk(mapping.id, {
      include: [
        { model: Courier, as: 'courier', attributes: ['id','name','code'] },
        { model: SelloshipAccount, as: 'account', attributes: ['id','label','username'] }
      ]
    });
    await logActivity(req.user.id,'admin','SELLOSHIP_MAPPING_UPSERT','SelloshipMapping',full.id,{courierId,accountId},req.ip);
    res.status(201).json({ success: true, mapping: full });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.patch('/mappings/:id', protect, adminOnly, async (req, res) => {
  try {
    const mapping = await SelloshipMapping.findByPk(req.params.id);
    if (!mapping) return res.status(404).json({ success: false, message: 'Mapping not found' });
    const fields = ['accountId','selloshipCourierId','selloshipCourierName','isAutoRoute','isActive','notes'];
    fields.forEach(f => { if (req.body[f] !== undefined) mapping[f] = req.body[f]; });
    mapping.updatedBy = req.user.id;
    await mapping.save();
    const full = await SelloshipMapping.findByPk(mapping.id, {
      include: [
        { model: Courier, as: 'courier', attributes: ['id','name','code'] },
        { model: SelloshipAccount, as: 'account', attributes: ['id','label','username'] }
      ]
    });
    res.json({ success: true, mapping: full });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.delete('/mappings/:id', protect, adminOnly, async (req, res) => {
  try {
    const mapping = await SelloshipMapping.findByPk(req.params.id);
    if (!mapping) return res.status(404).json({ success: false, message: 'Mapping not found' });
    await mapping.destroy();
    res.json({ success: true, message: 'Mapping deleted. Courier will use auto-routing.' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.get('/unmapped-couriers', protect, adminOnly, async (req, res) => {
  try {
    const mapped = await SelloshipMapping.findAll({ attributes: ['courierId'] });
    const mappedIds = mapped.map(m => m.courierId);
    const where = { isActive: true };
    if (mappedIds.length) where.id = { [Op.notIn]: mappedIds };
    const unmapped = await Courier.findAll({ where, attributes: ['id','name','code'] });
    res.json({ success: true, unmapped });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ══════════════════════════════════════════════════════════════════════════════
// SHIPPING OPERATIONS
// ══════════════════════════════════════════════════════════════════════════════

router.post('/ship/:orderId', protect, async (req, res) => {
  try {
    const query = req.user.role==='admin' ? {id:req.params.orderId} : {id:req.params.orderId,userId:req.user.id};
    const order = await Order.findOne({ where: query, include: [{model:Warehouse,as:'warehouse'}] });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    if (!['draft','processing'].includes(order.status))
      return res.status(400).json({ success: false, message: `Cannot ship order with status: ${order.status}` });
    if (order.awbNumber?.trim())
      return res.status(400).json({ success: false, message: 'Order already shipped' });

    let warehouse = order.warehouse;
    if (!warehouse) warehouse = await Warehouse.findOne({ where: { userId: order.userId, isDefault: true } });
    if (!warehouse) return res.status(400).json({ success: false, message: 'No pickup warehouse found' });

    const params = orderToPayloadParams(order, warehouse);
    const courierId = req.body.courierId || order.courierId;
    let token = req.selloToken;
    let selloMapping = null;
    if (courierId) {
      try {
        const result = await getTokenForCourier(courierId);
        token = result.token; selloMapping = result.mapping;
        if (selloMapping?.selloshipCourierId)   params.courierID   = selloMapping.selloshipCourierId;
        if (selloMapping?.selloshipCourierName) params.courierName = selloMapping.selloshipCourierName;
      } catch(_) {}
    }
    if (req.body.courierID)    params.courierID   = String(req.body.courierID);
    if (req.body.courierName)  params.courierName = String(req.body.courierName);
    if (req.body.serviceType)  params.serviceType = req.body.serviceType;

    const result = await createWaybill(token, params);

    await order.update({
      awbNumber: result.waybill,
      status: 'pickup_scheduled',
      courierId: courierId || order.courierId,
      selloship: {
        waybill: result.waybill,
        courierName: result.courierName || req.body.courierName || '',
        routingCode: result.routingCode,
        labelUrl: result.shippingLabel,
        shippedAt: new Date()
      },
      pollIntervalMinutes: 30,
      nextPollAt: new Date(Date.now() + 30*60*1000)
    });

    await startTracking(order.id, result.waybill, courierId || order.courierId);
    await logActivity(req.user.id,req.user.role,'SHIP','Order',order.id,{awb:result.waybill,courier:result.courierName},req.ip);

    res.json({
      success: true, waybill: result.waybill, courierName: result.courierName,
      labelUrl: result.shippingLabel, routingCode: result.routingCode,
      status: 'pickup_scheduled', order: await order.reload()
    });
  } catch (err) {
    console.error('[Ship] Error:', err.message);
    const msg = req.user?.role==='admin' ? err.message : 'Shipment booking failed. Please try again or contact support.';
    res.status(400).json({ success: false, message: msg });
  }
});

router.post('/reverse/:orderId', protect, async (req, res) => {
  try {
    const order = await Order.findOne({ where: {id:req.params.orderId,userId:req.user.id}, include:[{model:Warehouse,as:'warehouse'}] });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    let warehouse = order.warehouse;
    if (!warehouse) warehouse = await Warehouse.findOne({ where: {userId:order.userId,isDefault:true} });
    if (!warehouse) return res.status(400).json({ success: false, message: 'No warehouse found' });
    const result = await createReverseWaybill(req.selloToken, orderToPayloadParams(order, warehouse));
    await order.update({ selloship: {...(order.selloship||{}),reverseWaybill:result.waybill,reverseLabelUrl:result.shippingLabel,reversedAt:new Date()} });
    res.json({ success: true, waybill: result.waybill, labelUrl: result.shippingLabel });
  } catch (err) {
    const msg = req.user?.role==='admin' ? err.message : 'Reverse pickup failed. Contact support.';
    res.status(400).json({ success: false, message: msg });
  }
});

router.get('/track', protect, async (req, res) => {
  try {
    const awbs = req.query.awbs?.split(',').map(a=>a.trim()).filter(Boolean);
    if (!awbs?.length) return res.status(400).json({ success: false, message: 'awbs query param required' });
    const result = await getWaybillStatus(req.selloToken, awbs);
    res.json({ success: true, tracking: result });
  } catch (err) { res.status(400).json({ success: false, message: err.message }); }
});

router.post('/cancel/:orderId', protect, async (req, res) => {
  try {
    const query = req.user.role==='admin' ? {id:req.params.orderId} : {id:req.params.orderId,userId:req.user.id};
    const order = await Order.findOne({ where: query });
    if (!order)           return res.status(404).json({ success: false, message: 'Order not found' });
    if (!order.awbNumber) return res.status(400).json({ success: false, message: 'No AWB to cancel' });
    await cancelWaybill(req.selloToken, order.awbNumber);
    await order.update({ status:'cancelled', cancelledAt:new Date(), cancellationReason:req.body.reason||'Cancelled by user' });
    await stopTracking(order.id);
    await logActivity(req.user.id,req.user.role,'CANCEL','Order',order.id,{awb:order.awbNumber},req.ip);
    res.json({ success: true, message: 'Cancelled successfully' });
  } catch (err) {
    const msg = req.user?.role==='admin' ? err.message : 'Cancellation failed. Please contact support.';
    res.status(400).json({ success: false, message: msg });
  }
});

router.post('/manifest', protect, async (req, res) => {
  try {
    const { orderIds } = req.body;
    if (!orderIds?.length) return res.status(400).json({ success: false, message: 'orderIds required' });
    const query = req.user.role==='admin' ? {id:{[Op.in]:orderIds}} : {id:{[Op.in]:orderIds},userId:req.user.id};
    const orders = await Order.findAll({ where: query });
    const awbs = orders.map(o=>o.awbNumber).filter(Boolean);
    if (!awbs.length) return res.status(400).json({ success: false, message: 'No AWB numbers found' });
    const result = await generateManifest(req.selloToken, awbs);
    res.json({ success: true, manifestNumber: result.manifestNumber, manifestUrl: result.manifestDownloadUrl });
  } catch (err) { res.status(400).json({ success: false, message: err.message }); }
});

// ─── WEBHOOK ──────────────────────────────────────────────────────────────────
router.post('/webhook', async (req, res) => {
  try {
    let rawBody = req.body;
    if (!Buffer.isBuffer(rawBody)) rawBody = Buffer.from(JSON.stringify(rawBody));
    const sig = req.headers['x-selloship-signature']||req.headers['x-signature'];
    if (!verifyWebhookSignature(rawBody, sig)) { console.warn('[Webhook] Invalid signature'); return res.status(401).json({error:'Invalid signature'}); }
    let body; try { body = JSON.parse(rawBody.toString()); } catch(e) { return res.status(400).json({error:'Invalid JSON'}); }
    const { waybillDetails, Status } = body;
    if (Status!=='SUCCESS'||!waybillDetails?.waybill) return res.status(400).json({error:'Invalid payload'});
    const { waybill, currentStatus } = waybillDetails;
    const mappedStatus = SELLOSHIP_STATUS_MAP[currentStatus?.toUpperCase()];
    if (mappedStatus) {
      const order = await Order.findOne({ where: { awbNumber: waybill } });
      if (order) {
        const statusOrder = ['draft','processing','shipped','pickup_scheduled','picked_up','in_transit','out_for_delivery','delivered','ndr','rto','cancelled'];
        const currentIdx = statusOrder.indexOf(order.status);
        const newIdx     = statusOrder.indexOf(mappedStatus);
        if (newIdx > currentIdx || ['ndr','rto','cancelled'].includes(mappedStatus)) {
          await order.update({
            status: mappedStatus,
            trackingHistory: [...(order.trackingHistory||[]), {rawStatus:currentStatus,mappedStatus,source:'webhook',timestamp:new Date().toISOString()}],
            selloship: {...(order.selloship||{}),lastWebhookStatus:currentStatus,lastWebhookAt:new Date()},
            pollIntervalMinutes: getNextPollInterval(mappedStatus),
            nextPollAt: new Date(Date.now()+getNextPollInterval(mappedStatus)*60*1000)
          });
          if (isTerminalStatus(mappedStatus)) await stopTracking(order.id);
        }
      }
    }
    res.json({ received: true });
  } catch (err) { console.error('[Webhook Error]', err.message); res.status(500).json({error:'Internal error'}); }
});

module.exports = router;
