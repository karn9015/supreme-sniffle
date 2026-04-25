// utils/selloship.js — Shiporax v9
// Multi-account support, adaptive status progression, Redis token cache
const axios  = require('axios');
const crypto = require('crypto');

const BASE = 'https://selloship.com/api/lock_actvs/channels';
const TIMEOUT_AUTH=15000,TIMEOUT_SHIP=30000,TIMEOUT_TRACK=15000,TIMEOUT_CANCEL=15000,TIMEOUT_MANIFEST=30000;

async function getToken(username, password) {
  if (!username || !password) throw new Error('Shipping partner credentials not configured. Contact admin.');
  let cacheLib; try { cacheLib = require('../config/database').cache; } catch(_){}
  const cacheKey = `sello_token:${username}`;
  if (cacheLib) { const cached = await cacheLib.get(cacheKey); if (cached) return cached; }
  const res = await axios.post(`${BASE}/authToken`, {username,password}, {headers:{'Content-Type':'application/json'},timeout:TIMEOUT_AUTH});
  if (res.data.status !== 'SUCCESS') throw new Error(`Auth failed: ${JSON.stringify(res.data)}`);
  const token = res.data.token;
  if (cacheLib) await cacheLib.set(cacheKey, token, 55*60);
  return token;
}

async function clearTokenCache(username) {
  try { const {cache} = require('../config/database'); if(username) await cache.del(`sello_token:${username}`); } catch(_){}
}

async function getTokenForAccount(account) { return getToken(account.username, account.password); }

async function getTokenForCourier(courierId) {
  try {
    const {SelloshipMapping,SelloshipAccount} = require('../models/pg/index');
    const mapping = await SelloshipMapping.findOne({
      where:{courierId,isActive:true},
      include:[{model:SelloshipAccount,as:'account',where:{isActive:true}}],
      order:[['account','priority','ASC']]
    });
    if (mapping && mapping.account) { const token = await getTokenForAccount(mapping.account); return {token,account:mapping.account,mapping}; }
  } catch(_){}
  return getDefaultSelloToken();
}

async function getDefaultSelloToken() {
  const {SelloshipAccount} = require('../models/pg/index');
  const account = await SelloshipAccount.findOne({where:{isActive:true},order:[['priority','ASC']]});
  if (!account) throw new Error('No shipping partner accounts configured. Go to Admin → Settings → Courier APIs.');
  const token = await getTokenForAccount(account);
  return {token,account,mapping:null};
}

function cleanPhone(phone) {
  if (!phone) return '';
  const c = String(phone).replace(/\D/g,'');
  return c.startsWith('91') && c.length===12 ? c.slice(2) : c.slice(-10);
}

function _buildAddress(addr) {
  return {
    name:(addr.name||'Sender').substring(0,100), email:addr.email||'',
    phone:cleanPhone(addr.phone),
    address1:(addr.address1||addr.address||'').substring(0,200), address2:addr.address2||addr.landmark||'',
    pincode:String(addr.pincode||''), city:addr.city||'', state:addr.state||'', country:'India'
  };
}

function buildForwardPayload(params) {
  const {shipment,deliveryAddress,pickupAddress,paymentMode,totalAmount,collectableAmount,courierID,courierName,currencyCode='INR'} = params;
  const w = shipment.weight;
  const weightStr = typeof w==='number' ? w.toFixed(4) : String(parseFloat(w||500))+'.0000';
  const payload = {
    currencyCode,
    Shipment:{
      orderCode:shipment.orderCode, invoiceCode:shipment.invoiceCode||shipment.orderCode,
      weight:weightStr, length:String(shipment.length||15), height:String(shipment.height||10), breadth:String(shipment.breadth||15),
      items:shipment.items||[{name:(shipment.description||'Shipment').substring(0,100),quantity:1,skuCode:String(shipment.orderCode),itemPrice:parseFloat(totalAmount)||0,category:''}]
    },
    DeliveryAddress:{
      name:(deliveryAddress.name||'Customer').substring(0,100), email:deliveryAddress.email||'',
      phone:cleanPhone(deliveryAddress.phone), alternatePhone:'',
      address1:(deliveryAddress.address1||deliveryAddress.address||'').substring(0,200), address2:deliveryAddress.address2||deliveryAddress.landmark||'',
      pincode:String(deliveryAddress.pincode||''), city:deliveryAddress.city||'', state:deliveryAddress.state||'', country:'India'
    },
    PickupAddress:_buildAddress(pickupAddress), ReturnAddress:_buildAddress(pickupAddress),
    paymentMode:(paymentMode||'PREPAID').toUpperCase(),
    totalAmount:String(parseFloat(totalAmount||0).toFixed(2)),
    collectableAmount:String(parseFloat(collectableAmount||0).toFixed(2))
  };
  if (courierID)   payload.courierID   = String(courierID);
  if (courierName) payload.courierName = String(courierName);
  return payload;
}

function buildRVPPayload(params) { return {...buildForwardPayload(params),serviceType:params.serviceType||'Surface'}; }

function orderToPayloadParams(order, warehouse) {
  const rec = order.recipient||order.deliveryAddress||{};
  const pkg = order.packageInfo||order.package||{};
  const isCOD = order.paymentMode==='cod';
  const codAmt = isCOD ? (parseFloat(order.codAmount)||0) : 0;
  const itemValue = parseFloat(pkg.value)||1;
  const weightGrams = Math.round((parseFloat(pkg.weight)||0.5)*1000);
  const wAddr = {name:warehouse.contactName||warehouse.name,email:warehouse.email||'',phone:warehouse.phone||'',address1:warehouse.address||'',address2:warehouse.landmark||'',pincode:warehouse.pincode,city:warehouse.city,state:warehouse.state,country:'India'};
  return {
    shipment:{orderCode:order.orderId,invoiceCode:order.invoiceCode||order.orderId,weight:weightGrams,length:String(pkg.length||15),height:String(pkg.height||10),breadth:String(pkg.breadth||15),description:pkg.description||'Shipment',items:[{name:(pkg.description||'Shipment').substring(0,100),quantity:1,skuCode:String(order.orderId),itemPrice:itemValue,category:''}]},
    deliveryAddress:{name:rec.name||'Customer',email:rec.email||'',phone:rec.phone||'',address1:rec.address||rec.address1||'',address2:rec.landmark||'',pincode:rec.pincode,city:rec.city,state:rec.state},
    pickupAddress:wAddr,returnAddress:wAddr,
    paymentMode:isCOD?'COD':'PREPAID',serviceType:order.serviceType||'Surface',
    totalAmount:itemValue.toFixed(2),collectableAmount:codAmt.toFixed(2),courierID:'',courierName:''
  };
}

async function safeCall(fn) {
  try { return await fn(); }
  catch(err) { const msg=err.response?.data?.message||err.response?.data?.msg||err.message; throw new Error(msg||'Shipping partner API error'); }
}
function authHeaders(token) { return {'Content-Type':'application/json','Authorization':token}; }

async function createWaybill(token, params) {
  const payload = buildForwardPayload(params);
  return safeCall(async()=>{
    const res = await axios.post(`${BASE}/waybill`, payload, {headers:authHeaders(token),timeout:TIMEOUT_SHIP});
    if (res.data.status!=='SUCCESS') { const msg=res.data.message||res.data.msg||JSON.stringify(res.data); const reason=res.data.reason||res.data.errorMessage||''; throw new Error(`Waybill failed: ${msg}${reason?' ('+reason+')':''}`); }
    const raw=res.data;
    const labelUrl=raw.shippingLabel||raw.label_url||raw.labelUrl||raw.LabelUrl||raw.ShippingLabel||raw.label||raw.pdf||raw.pdfUrl||'';
    return {waybill:raw.waybill,shippingLabel:labelUrl,courierName:raw.courierName||raw.courier_name||'',routingCode:raw.routingCode||raw.routing_code||''};
  });
}

async function createReverseWaybill(token, params) {
  const payload = buildRVPPayload(params);
  return safeCall(async()=>{
    const res = await axios.post(`${BASE}/waybillRVP`, payload, {headers:authHeaders(token),timeout:TIMEOUT_SHIP});
    if (res.data.status!=='SUCCESS') throw new Error(`RVP failed: ${res.data.message||JSON.stringify(res.data)}`);
    const raw=res.data; const labelUrl=raw.shippingLabel||raw.label_url||raw.labelUrl||'';
    return {waybill:raw.waybill,shippingLabel:labelUrl,courierName:raw.courierName||''};
  });
}

async function getWaybillStatus(token, awbNumbers) {
  if (!Array.isArray(awbNumbers)||!awbNumbers.length) throw new Error('awbNumbers must be non-empty array');
  if (awbNumbers.length>50) throw new Error('Max 50 AWBs per call');
  return safeCall(async()=>{
    const res = await axios.get(`${BASE}/waybillDetails`, {headers:authHeaders(token),params:{waybills:awbNumbers.join(',')},timeout:TIMEOUT_TRACK});
    const status=res.data.Status||res.data.status;
    if (status!=='SUCCESS') throw new Error(`Track failed: ${JSON.stringify(res.data)}`);
    return res.data.waybillDetails;
  });
}

async function cancelWaybill(token, awb) {
  if (!awb) throw new Error('AWB number is required');
  return safeCall(async()=>{
    const res = await axios.post(`${BASE}/cancel`, {waybill:String(awb)}, {headers:authHeaders(token),timeout:TIMEOUT_CANCEL});
    if (res.data.status!=='SUCCESS') throw new Error(`Cancel failed: ${res.data.message||JSON.stringify(res.data)}`);
    return res.data;
  });
}

async function generateManifest(token, awbNumbers) {
  if (!Array.isArray(awbNumbers)||!awbNumbers.length) throw new Error('awbNumbers must be non-empty array');
  return safeCall(async()=>{
    const res = await axios.post(`${BASE}/manifest`, {awbNumbers}, {headers:authHeaders(token),timeout:TIMEOUT_MANIFEST});
    if (res.data.status!=='SUCCESS') throw new Error(`Manifest failed: ${res.data.message||JSON.stringify(res.data)}`);
    return res.data;
  });
}

async function fetchLabelUrl(token, awb) {
  if (!awb) return null;
  const endpoints=[`${BASE}/label?waybill=${awb}`,`${BASE}/getLabel?waybill=${awb}`,`${BASE}/waybillLabel?waybill=${awb}`];
  for (const url of endpoints) {
    try { const res = await axios.get(url,{headers:authHeaders(token),timeout:15000}); const d=res.data; const label=d.shippingLabel||d.label_url||d.labelUrl||d.LabelUrl||d.label||d.pdf||d.pdfUrl; if (label) return label; } catch(_){}
  }
  return null;
}

function verifyWebhookSignature(rawBody, signatureHeader) {
  const secret = process.env.SELLOSHIP_WEBHOOK_SECRET;
  if (!secret) { console.warn('[Selloship Webhook] SELLOSHIP_WEBHOOK_SECRET not set'); return true; }
  if (!signatureHeader) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  try { return crypto.timingSafeEqual(Buffer.from(signatureHeader), Buffer.from(expected)); } catch(_) { return false; }
}

const SELLOSHIP_STATUS_MAP = {
  'READY_TO_SHIP':'pickup_scheduled','MANIFESTED':'pickup_scheduled','PICKUP_SCHEDULED':'pickup_scheduled','PICKUP_PENDING':'pickup_scheduled',
  'PICKED_UP':'picked_up','PICKUP_DONE':'picked_up',
  'IN_TRANSIT':'in_transit','INTRANSIT':'in_transit','ARRIVED_AT_HUB':'in_transit','DEPARTED_FROM_HUB':'in_transit',
  'OUT_FOR_DELIVERY':'out_for_delivery','OFD':'out_for_delivery',
  'DELIVERED':'delivered','NDR':'ndr','RTO':'rto','RTO_INITIATED':'rto','RETURN_RECEIVED':'rto',
  'CANCELLED':'cancelled','LOST':'cancelled'
};

function getNextPollInterval(currentStatus) {
  return ['shipped','pickup_scheduled','picked_up'].includes(currentStatus) ? 30 : 360;
}

const TERMINAL_STATUSES = new Set(['delivered','cancelled','rto']);
function isTerminalStatus(status) { return TERMINAL_STATUSES.has(status); }

module.exports = {
  BASE,getToken,getTokenForAccount,getTokenForCourier,getDefaultSelloToken,clearTokenCache,
  buildForwardPayload,buildRVPPayload,orderToPayloadParams,
  createWaybill,createReverseWaybill,getWaybillStatus,cancelWaybill,generateManifest,fetchLabelUrl,
  verifyWebhookSignature,SELLOSHIP_STATUS_MAP,getNextPollInterval,isTerminalStatus
};
