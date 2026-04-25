// models/pg/index.js — Shiporax v9 (PostgreSQL) — FIXED
const { DataTypes, Model, Op } = require('sequelize');
const { sequelize } = require('../../config/database');

// ─── USER ─────────────────────────────────────────────────────────────────────
class User extends Model {}
User.init({
  id:               { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  name:             { type: DataTypes.STRING, allowNull: false },
  email:            { type: DataTypes.STRING, unique: true, allowNull: false },
  phone:            { type: DataTypes.STRING },
  password:         { type: DataTypes.STRING, allowNull: false },
  role:             { type: DataTypes.ENUM('admin','client'), defaultValue: 'client' },
  companyName:      { type: DataTypes.STRING },
  gstNumber:        { type: DataTypes.STRING },
  isActive:         { type: DataTypes.BOOLEAN, defaultValue: true },
  isBlocked:        { type: DataTypes.BOOLEAN, defaultValue: false },
  isFlagged:        { type: DataTypes.BOOLEAN, defaultValue: false },
  walletBalance:    { type: DataTypes.DECIMAL(12,2), defaultValue: 0 },
  orderPrefix:      { type: DataTypes.STRING(10) },
  // KYC fields (flattened — no nested object)
  kycStatus:        { type: DataTypes.ENUM('not_submitted','pending','approved','rejected'), defaultValue: 'not_submitted' },
  kycDocs:          { type: DataTypes.JSONB, defaultValue: {} },
  kycData:          { type: DataTypes.JSONB, defaultValue: {} },   // panNumber, aadhaar, bank etc.
  kycSubmittedAt:   { type: DataTypes.DATE },
  kycReviewedAt:    { type: DataTypes.DATE },
  kycReviewedBy:    { type: DataTypes.UUID },
  kycRejectionReason: { type: DataTypes.TEXT },
  // Limits
  maxOrdersPerDay:  { type: DataTypes.INTEGER, defaultValue: 100 },
  codLimit:         { type: DataTypes.DECIMAL(12,2), defaultValue: 50000 },
  // Notifications
  whatsappNotifications: { type: DataTypes.BOOLEAN, defaultValue: false },
  apiKey:           { type: DataTypes.STRING },
  apiSecret:        { type: DataTypes.STRING },
  meta:             { type: DataTypes.JSONB, defaultValue: {} }
}, { sequelize, modelName: 'User', tableName: 'users' });

// ─── COURIER ──────────────────────────────────────────────────────────────────
class Courier extends Model {}
Courier.init({
  id:          { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  name:        { type: DataTypes.STRING, allowNull: false },
  code:        { type: DataTypes.STRING, unique: true },
  isActive:    { type: DataTypes.BOOLEAN, defaultValue: true },
  logoUrl:     { type: DataTypes.STRING },
  supportsCOD: { type: DataTypes.BOOLEAN, defaultValue: true },
  apiConfig:   { type: DataTypes.JSONB, defaultValue: {} }
}, { sequelize, modelName: 'Courier', tableName: 'couriers' });

// ─── SELLOSHIP ACCOUNT ────────────────────────────────────────────────────────
class SelloshipAccount extends Model {}
SelloshipAccount.init({
  id:        { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  label:     { type: DataTypes.STRING, allowNull: false },
  username:  { type: DataTypes.STRING, allowNull: false },
  password:  { type: DataTypes.STRING, allowNull: false },
  isActive:  { type: DataTypes.BOOLEAN, defaultValue: true },
  notes:     { type: DataTypes.TEXT, defaultValue: '' },
  priority:  { type: DataTypes.INTEGER, defaultValue: 1 },
  updatedBy: { type: DataTypes.UUID }
}, { sequelize, modelName: 'SelloshipAccount', tableName: 'selloship_accounts' });

// ─── COURIER → SELLOSHIP MAPPING ──────────────────────────────────────────────
class SelloshipMapping extends Model {}
SelloshipMapping.init({
  id:                   { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  courierId:            { type: DataTypes.UUID, allowNull: false, references: { model: 'couriers', key: 'id' } },
  accountId:            { type: DataTypes.UUID, allowNull: false, references: { model: 'selloship_accounts', key: 'id' } },
  selloshipCourierId:   { type: DataTypes.STRING, defaultValue: '' },
  selloshipCourierName: { type: DataTypes.STRING, defaultValue: '' },
  isAutoRoute:          { type: DataTypes.BOOLEAN, defaultValue: false },
  isActive:             { type: DataTypes.BOOLEAN, defaultValue: true },
  notes:                { type: DataTypes.TEXT, defaultValue: '' },
  updatedBy:            { type: DataTypes.UUID }
}, { sequelize, modelName: 'SelloshipMapping', tableName: 'selloship_mappings' });

// ─── WAREHOUSE ────────────────────────────────────────────────────────────────
class Warehouse extends Model {}
Warehouse.init({
  id:            { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  userId:        { type: DataTypes.UUID, allowNull: false, references: { model: 'users', key: 'id' } },
  name:          { type: DataTypes.STRING, allowNull: false },
  warehouseCode: { type: DataTypes.STRING },
  contactName:   { type: DataTypes.STRING },
  phone:         { type: DataTypes.STRING },
  email:         { type: DataTypes.STRING },
  address:       { type: DataTypes.TEXT },
  landmark:      { type: DataTypes.STRING },
  city:          { type: DataTypes.STRING },
  state:         { type: DataTypes.STRING },
  pincode:       { type: DataTypes.STRING },
  gstNumber:     { type: DataTypes.STRING },
  isDefault:     { type: DataTypes.BOOLEAN, defaultValue: false }
}, { sequelize, modelName: 'Warehouse', tableName: 'warehouses' });

// ─── ORDER ────────────────────────────────────────────────────────────────────
class Order extends Model {}
Order.init({
  id:             { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  orderId:        { type: DataTypes.STRING, unique: true },
  userId:         { type: DataTypes.UUID, allowNull: false, references: { model: 'users', key: 'id' } },
  courierId:      { type: DataTypes.UUID, references: { model: 'couriers', key: 'id' } },
  warehouseId:    { type: DataTypes.UUID, references: { model: 'warehouses', key: 'id' } },
  source:         { type: DataTypes.ENUM('manual','shopify','woocommerce','bulk_upload','api'), defaultValue: 'manual' },
  recipient:      { type: DataTypes.JSONB, allowNull: false },
  packageInfo:    { type: DataTypes.JSONB, defaultValue: {} },
  paymentMode:    { type: DataTypes.ENUM('prepaid','cod'), defaultValue: 'prepaid' },
  codAmount:      { type: DataTypes.DECIMAL(10,2), defaultValue: 0 },
  status: {
    type: DataTypes.ENUM('draft','processing','shipped','pickup_scheduled','picked_up','in_transit','out_for_delivery','delivered','rto','cancelled','ndr'),
    defaultValue: 'draft'
  },
  awbNumber:      { type: DataTypes.STRING },
  trackingUrl:    { type: DataTypes.STRING },
  shippingCharge: { type: DataTypes.DECIMAL(10,2), defaultValue: 0 },
  walletDeducted: { type: DataTypes.BOOLEAN, defaultValue: false },
  invoiceCode:    { type: DataTypes.STRING },
  serviceType:    { type: DataTypes.ENUM('Surface','Air'), defaultValue: 'Surface' },
  selloship:      { type: DataTypes.JSONB, defaultValue: {} },
  ndrInfo:        { type: DataTypes.JSONB, defaultValue: {} },
  shopifyMeta:    { type: DataTypes.JSONB, defaultValue: {} },
  cancelledAt:    { type: DataTypes.DATE },
  cancellationReason: { type: DataTypes.TEXT },
  lastTrackedAt:       { type: DataTypes.DATE },
  nextPollAt:          { type: DataTypes.DATE },
  pollIntervalMinutes: { type: DataTypes.INTEGER, defaultValue: 30 },
  trackingHistory:     { type: DataTypes.JSONB, defaultValue: [] }
}, { sequelize, modelName: 'Order', tableName: 'orders' });

// ─── WALLET TRANSACTION ───────────────────────────────────────────────────────
class WalletTransaction extends Model {}
WalletTransaction.init({
  id:          { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  userId:      { type: DataTypes.UUID, allowNull: false, references: { model: 'users', key: 'id' } },
  type:        { type: DataTypes.ENUM('credit','debit'), allowNull: false },
  amount:      { type: DataTypes.DECIMAL(12,2), allowNull: false },
  balance:     { type: DataTypes.DECIMAL(12,2) },
  description: { type: DataTypes.STRING },
  reference:   { type: DataTypes.STRING },
  performedBy: { type: DataTypes.UUID }
}, { sequelize, modelName: 'WalletTransaction', tableName: 'wallet_transactions' });

// ─── WALLET RECHARGE ──────────────────────────────────────────────────────────
class WalletRecharge extends Model {}
WalletRecharge.init({
  id:             { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  userId:         { type: DataTypes.UUID, allowNull: false, references: { model: 'users', key: 'id' } },
  amount:         { type: DataTypes.DECIMAL(12,2), allowNull: false },
  status:         { type: DataTypes.ENUM('pending','completed','failed'), defaultValue: 'pending' },
  paymentGateway: { type: DataTypes.STRING, defaultValue: 'manual' },
  transactionId:  { type: DataTypes.STRING }
}, { sequelize, modelName: 'WalletRecharge', tableName: 'wallet_recharges' });

// ─── SHIPPING RATE ────────────────────────────────────────────────────────────
class ShippingRate extends Model {}
ShippingRate.init({
  id:                   { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  courierId:            { type: DataTypes.UUID, allowNull: false, references: { model: 'couriers', key: 'id' } },
  userId:               { type: DataTypes.UUID, references: { model: 'users', key: 'id' } },
  slabName:             { type: DataTypes.STRING, defaultValue: 'Standard' },
  zones:                { type: DataTypes.JSONB, defaultValue: { a:0,b:0,c:0,d:0,e:0 } },
  minWeight:            { type: DataTypes.DECIMAL(8,3), defaultValue: 0 },
  maxWeight:            { type: DataTypes.DECIMAL(8,3), defaultValue: 0.5 },
  additionalWeightRate: { type: DataTypes.DECIMAL(8,2), defaultValue: 0 },
  codConfig:            { type: DataTypes.JSONB, defaultValue: { type:'flat',flat:30,percent:1.5,thresholdAmount:1500,mode:'threshold' } },
  fuelSurcharge:        { type: DataTypes.DECIMAL(8,2), defaultValue: 0 },
  isActive:             { type: DataTypes.BOOLEAN, defaultValue: true }
}, { sequelize, modelName: 'ShippingRate', tableName: 'shipping_rates' });

// ─── SUPPORT TICKET ───────────────────────────────────────────────────────────
class SupportTicket extends Model {}
SupportTicket.init({
  id:       { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  ticketId: { type: DataTypes.STRING, unique: true },
  userId:   { type: DataTypes.UUID, allowNull: false, references: { model: 'users', key: 'id' } },
  orderId:  { type: DataTypes.UUID, references: { model: 'orders', key: 'id' } },
  subject:  { type: DataTypes.STRING, allowNull: false },
  category: { type: DataTypes.ENUM('billing','shipment','technical','other'), defaultValue: 'other' },
  priority: { type: DataTypes.ENUM('low','medium','high'), defaultValue: 'medium' },
  status:   { type: DataTypes.ENUM('open','in_progress','resolved','closed'), defaultValue: 'open' },
  replies:  { type: DataTypes.JSONB, defaultValue: [] },
  initialMessage: { type: DataTypes.TEXT }
}, { sequelize, modelName: 'SupportTicket', tableName: 'support_tickets' });

// ─── NDR ──────────────────────────────────────────────────────────────────────
class NDR extends Model {}
NDR.init({
  id:        { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  orderId:   { type: DataTypes.UUID, allowNull: false, references: { model: 'orders', key: 'id' } },
  userId:    { type: DataTypes.UUID, allowNull: false, references: { model: 'users', key: 'id' } },
  awbNumber: { type: DataTypes.STRING },
  reason:    { type: DataTypes.TEXT },
  attempts:  { type: DataTypes.INTEGER, defaultValue: 1 },
  status:    { type: DataTypes.ENUM('pending','reattempt_requested','reattempt_scheduled','rto_initiated','resolved'), defaultValue: 'pending' },
  clientNote:{ type: DataTypes.TEXT },
  adminNote: { type: DataTypes.TEXT }
}, { sequelize, modelName: 'NDR', tableName: 'ndrs' });

// ─── COD RECONCILIATION ───────────────────────────────────────────────────────
class CodReconciliation extends Model {}
CodReconciliation.init({
  id:             { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  orderId:        { type: DataTypes.UUID, allowNull: false, references: { model: 'orders', key: 'id' } },
  userId:         { type: DataTypes.UUID, allowNull: false, references: { model: 'users', key: 'id' } },
  awbNumber:      { type: DataTypes.STRING },
  expectedAmount: { type: DataTypes.DECIMAL(10,2) },
  receivedAmount: { type: DataTypes.DECIMAL(10,2), defaultValue: 0 },
  status:         { type: DataTypes.ENUM('pending','partial','settled','disputed'), defaultValue: 'pending' },
  settlementDate: { type: DataTypes.DATE },
  remarks:        { type: DataTypes.TEXT },
  history:        { type: DataTypes.JSONB, defaultValue: [] }
}, { sequelize, modelName: 'CodReconciliation', tableName: 'cod_reconciliations' });

// ─── NOTIFICATION ─────────────────────────────────────────────────────────────
class Notification extends Model {}
Notification.init({
  id:        { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  userId:    { type: DataTypes.UUID, references: { model: 'users', key: 'id' } },
  type:      { type: DataTypes.STRING },
  channel:   { type: DataTypes.ENUM('whatsapp','email','in_app'), defaultValue: 'in_app' },
  title:     { type: DataTypes.STRING },
  message:   { type: DataTypes.TEXT },
  reference: { type: DataTypes.STRING },
  isRead:    { type: DataTypes.BOOLEAN, defaultValue: false },
  isSent:    { type: DataTypes.BOOLEAN, defaultValue: false }
}, { sequelize, modelName: 'Notification', tableName: 'notifications' });

// ─── ACTIVITY LOG ─────────────────────────────────────────────────────────────
class ActivityLog extends Model {}
ActivityLog.init({
  id:        { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  actorId:   { type: DataTypes.UUID },
  actorRole: { type: DataTypes.STRING },
  action:    { type: DataTypes.STRING },
  entity:    { type: DataTypes.STRING },
  entityId:  { type: DataTypes.STRING },
  details:   { type: DataTypes.JSONB, defaultValue: {} },
  ip:        { type: DataTypes.STRING }
}, { sequelize, modelName: 'ActivityLog', tableName: 'activity_logs' });

// ─── SETTINGS ─────────────────────────────────────────────────────────────────
class Settings extends Model {}
Settings.init({
  id:        { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  key:       { type: DataTypes.STRING, unique: true, allowNull: false },
  value:     { type: DataTypes.JSONB },
  category:  { type: DataTypes.ENUM('payment_gateway','courier_api','general','notifications'), defaultValue: 'general' },
  label:     { type: DataTypes.STRING },
  updatedBy: { type: DataTypes.UUID }
}, { sequelize, modelName: 'Settings', tableName: 'settings' });

// ─── BULK UPLOAD ──────────────────────────────────────────────────────────────
class BulkUpload extends Model {}
BulkUpload.init({
  id:          { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  userId:      { type: DataTypes.UUID, allowNull: false, references: { model: 'users', key: 'id' } },
  fileName:    { type: DataTypes.STRING },
  totalRows:   { type: DataTypes.INTEGER, defaultValue: 0 },
  successRows: { type: DataTypes.INTEGER, defaultValue: 0 },
  failedRows:  { type: DataTypes.INTEGER, defaultValue: 0 },
  status:      { type: DataTypes.ENUM('processing','completed','failed'), defaultValue: 'processing' },
  errors:      { type: DataTypes.JSONB, defaultValue: [] }
}, { sequelize, modelName: 'BulkUpload', tableName: 'bulk_uploads' });

// ─── SHOPIFY STORE ────────────────────────────────────────────────────────────
class ShopifyStore extends Model {}
ShopifyStore.init({
  id:          { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  userId:      { type: DataTypes.UUID, allowNull: false, references: { model: 'users', key: 'id' } },
  shop:        { type: DataTypes.STRING, allowNull: false },
  accessToken: { type: DataTypes.STRING },
  isActive:    { type: DataTypes.BOOLEAN, defaultValue: true },
  webhooks:    { type: DataTypes.JSONB, defaultValue: [] }
}, { sequelize, modelName: 'ShopifyStore', tableName: 'shopify_stores' });

// ─── ASSOCIATIONS ─────────────────────────────────────────────────────────────
User.hasMany(Order,             { foreignKey: 'userId', as: 'orders' });
User.hasMany(Warehouse,         { foreignKey: 'userId', as: 'warehouses' });
User.hasMany(WalletTransaction, { foreignKey: 'userId', as: 'walletTransactions' });
User.hasMany(SupportTicket,     { foreignKey: 'userId', as: 'tickets' });
User.hasMany(ShopifyStore,      { foreignKey: 'userId', as: 'shopifyStores' });
User.hasMany(NDR,               { foreignKey: 'userId', as: 'ndrs' });

Order.belongsTo(User,      { foreignKey: 'userId', as: 'user' });
Order.belongsTo(Courier,   { foreignKey: 'courierId', as: 'courier' });
Order.belongsTo(Warehouse, { foreignKey: 'warehouseId', as: 'warehouse' });
Order.hasMany(NDR,         { foreignKey: 'orderId', as: 'ndrs' });
Order.hasOne(CodReconciliation, { foreignKey: 'orderId', as: 'codRecord' });

Warehouse.belongsTo(User, { foreignKey: 'userId', as: 'user' });

Courier.hasMany(SelloshipMapping, { foreignKey: 'courierId', as: 'selloshipMappings' });
SelloshipMapping.belongsTo(Courier,          { foreignKey: 'courierId', as: 'courier' });
SelloshipMapping.belongsTo(SelloshipAccount, { foreignKey: 'accountId', as: 'account' });
SelloshipAccount.hasMany(SelloshipMapping,   { foreignKey: 'accountId', as: 'mappings' });

ShippingRate.belongsTo(Courier, { foreignKey: 'courierId', as: 'courier' });
ShippingRate.belongsTo(User,    { foreignKey: 'userId',    as: 'user' });

SupportTicket.belongsTo(User,  { foreignKey: 'userId',  as: 'user' });
SupportTicket.belongsTo(Order, { foreignKey: 'orderId', as: 'order' });

NDR.belongsTo(Order, { foreignKey: 'orderId', as: 'order' });
NDR.belongsTo(User,  { foreignKey: 'userId',  as: 'user' });

CodReconciliation.belongsTo(Order, { foreignKey: 'orderId', as: 'order' });
CodReconciliation.belongsTo(User,  { foreignKey: 'userId',  as: 'user' });

Notification.belongsTo(User,      { foreignKey: 'userId', as: 'user' });
WalletTransaction.belongsTo(User, { foreignKey: 'userId', as: 'user' });
WalletRecharge.belongsTo(User,    { foreignKey: 'userId', as: 'user' });
BulkUpload.belongsTo(User,        { foreignKey: 'userId', as: 'user' });
ShopifyStore.belongsTo(User,      { foreignKey: 'userId', as: 'user' });
ActivityLog.belongsTo(User,       { foreignKey: 'actorId', as: 'actor' });

// ─── SYNC ─────────────────────────────────────────────────────────────────────
async function syncDatabase(force = false) {
  await sequelize.sync({ alter: !force, force });
  console.log('✅ PostgreSQL schema synced');
}

module.exports = {
  sequelize,
  syncDatabase,
  Op,
  User, Courier, SelloshipAccount, SelloshipMapping,
  Warehouse, Order, WalletTransaction, WalletRecharge,
  ShippingRate, SupportTicket, NDR, CodReconciliation,
  Notification, ActivityLog, Settings, BulkUpload,
  ShopifyStore
};
