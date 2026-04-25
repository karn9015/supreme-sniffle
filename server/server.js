// server.js — Shiporax v9 — FIXED
// Fixed: MODE=both catch-all no longer redirects to non-existent /login (redirects to /admin/login)
// Fixed: Added express.static for public/* assets (CSS, JS, images loaded by HTML)
// Fixed: /client/* and /admin/* catch-all routes to always serve the SPA index.html
// Fixed: serveHTML uses absolute path from __dirname so it works regardless of cwd
require('dotenv').config();
const express     = require('express');
const cors        = require('cors');
const helmet      = require('helmet');
const morgan      = require('morgan');
const compression = require('compression');
const path        = require('path');
const fs          = require('fs');
const https       = require('https');
const http        = require('http');

const app  = express();
const MODE = (process.env.MODE || 'both').toLowerCase();
const API_URL = process.env.API_URL || '';

// ─── MIDDLEWARE ───────────────────────────────────────────────────────────────
app.use(compression());

const allowedOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean);
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true
}));
app.use(helmet({ crossOriginResourcePolicy: false, contentSecurityPolicy: false }));
app.use(morgan('dev'));

// Raw body parsers must be before express.json (for webhooks)
app.use('/api/selloship/webhook', express.raw({ type: '*/*' }));
app.use('/api/shopify/webhook',   express.raw({ type: '*/*' }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// ─── UPLOADS ─────────────────────────────────────────────────────────────────
['uploads/kyc', 'uploads/bulk'].forEach(d => {
  const fullPath = path.join(__dirname, d);
  if (!fs.existsSync(fullPath)) fs.mkdirSync(fullPath, { recursive: true });
});
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ─── STATIC ASSETS (CSS/JS/images inside public/) ────────────────────────────
// Serve static assets from public/ BEFORE the HTML routes
// This ensures files like /admin/styles.css, /client/app.js etc. are found
const PUB = path.join(__dirname, 'public');
app.use(express.static(PUB));

// ─── HTML HELPER ─────────────────────────────────────────────────────────────
function serveHTML(res, filePath) {
  try {
    let html = fs.readFileSync(filePath, 'utf8');
    if (API_URL) {
      html = html.replace('</head>', `<script>window.__API_URL="${API_URL}";</script>\n</head>`);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(html);
  } catch (err) {
    console.error('serveHTML error:', filePath, err.message);
    res.status(500).send('<h2>Page load error. Please contact support.</h2>');
  }
}

// ─── HTML PAGE ROUTES ─────────────────────────────────────────────────────────
// Admin panel
app.get('/admin/login',    (q, r) => serveHTML(r, `${PUB}/admin/login.html`));
app.get('/admin',          (q, r) => serveHTML(r, `${PUB}/admin/index.html`));
// Catch-all for /admin/* (handles any sub-path, so panel deep links work)
app.get('/admin/*',        (q, r) => serveHTML(r, `${PUB}/admin/index.html`));

// Client panel
app.get('/client/login',    (q, r) => serveHTML(r, `${PUB}/client/login.html`));
app.get('/client/register', (q, r) => serveHTML(r, `${PUB}/client/register.html`));
app.get('/client',          (q, r) => serveHTML(r, `${PUB}/client/index.html`));
// Catch-all for /client/* (handles any sub-path)
app.get('/client/*',        (q, r) => serveHTML(r, `${PUB}/client/index.html`));

// Root redirect based on MODE
if (MODE === 'admin') {
  app.get('/',      (q, r) => r.redirect('/admin/login'));
  app.get('/login', (q, r) => r.redirect('/admin/login'));
} else if (MODE === 'client') {
  app.get('/',      (q, r) => r.redirect('/client/login'));
  app.get('/login', (q, r) => r.redirect('/client/login'));
} else {
  // both — default root goes to admin login (change if you prefer client)
  app.get('/',      (q, r) => r.redirect('/admin/login'));
  app.get('/login', (q, r) => r.redirect('/admin/login'));
}

// ─── API ROUTES ───────────────────────────────────────────────────────────────
app.use('/api/auth',          require('./routes/auth'));
app.use('/api/wallet',        require('./routes/wallet'));
app.use('/api/kyc',           require('./routes/kyc'));
app.use('/api/orders',        require('./routes/orders'));
app.use('/api/ndr',           require('./routes/ndr'));
app.use('/api/cod',           require('./routes/cod'));
app.use('/api/couriers',      require('./routes/couriers'));
app.use('/api/tickets',       require('./routes/tickets'));
app.use('/api/warehouses',    require('./routes/warehouses'));
app.use('/api/users',         require('./routes/users'));
app.use('/api/settings',      require('./routes/settings'));
app.use('/api/analytics',     require('./routes/analytics'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/selloship',     require('./routes/selloship'));
app.use('/api/shopify',       require('./routes/shopify'));

// ─── HEALTH CHECK ─────────────────────────────────────────────────────────────
app.get('/health', async (req, res) => {
  let dbOk = false, redisOk = false;
  try { const { sequelize } = require('./config/database'); await sequelize.authenticate(); dbOk = true; } catch (_) {}
  try { const { redis } = require('./config/database'); await redis.ping(); redisOk = true; } catch (_) {}
  res.json({
    ok: dbOk && redisOk, mode: MODE, api: API_URL,
    time: new Date(), db: dbOk ? 'ok' : 'error',
    redis: redisOk ? 'ok' : 'error',
    uptime: Math.floor(process.uptime()) + 's',
    mem: Math.round(process.memoryUsage().rss / 1024 / 1024) + 'MB'
  });
});

// ─── 404 HANDLER ──────────────────────────────────────────────────────────────
app.use((req, res) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ success: false, message: `Route not found: ${req.originalUrl}` });
  }
  // Unknown non-API paths — redirect to appropriate login
  if (MODE === 'admin')  return res.redirect('/admin/login');
  if (MODE === 'client') return res.redirect('/client/login');
  return res.redirect('/admin/login');
});

// ─── GLOBAL ERROR HANDLER ─────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('[Server Error]', err.message);
  if (res.headersSent) return next(err);
  res.status(500).json({ success: false, message: 'Internal server error' });
});

// ─── STARTUP ──────────────────────────────────────────────────────────────────
async function startServer() {
  // PostgreSQL
  try {
    const { syncDatabase } = require('./models/pg/index');
    await syncDatabase();
    console.log('✅ PostgreSQL connected & schema synced');
  } catch (e) {
    console.error('❌ PostgreSQL connection failed:', e.message);
    process.exit(1);
  }

  // Redis (optional — warn but don't crash)
  try {
    const { redis } = require('./config/database');
    await redis.connect();
    console.log('✅ Redis connected');
  } catch (e) {
    console.warn('⚠️  Redis unavailable (non-fatal):', e.message);
  }

  // Auto-seed
  try { await require('./config/autoSeed')(); } catch (e) { console.warn('Seed warning:', e.message); }

  // Tracking poller
  try {
    const { resumeAllTracking } = require('./utils/trackingPoller');
    setTimeout(resumeAllTracking, 5000);
    console.log('📡 Tracking poller scheduled');
  } catch (e) { console.warn('Tracking poller warning:', e.message); }

  // Keep-alive ping (for free-tier hosts)
  if (API_URL && !API_URL.includes('localhost')) {
    setInterval(() => {
      try {
        const u = new URL(API_URL + '/health');
        (u.protocol === 'https:' ? https : http)
          .get(u.href, r => console.log(`[ping] ${new Date().toISOString()} ${r.statusCode}`))
          .on('error', e => console.warn('[ping fail]', e.message));
      } catch (_) {}
    }, 7 * 60 * 1000);
    console.log('🔔 Keep-alive →', API_URL + '/health');
  }

  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => {
    console.log(`\n🚀 SHIPORAX v9  PORT=${PORT}  MODE=${MODE.toUpperCase()}`);
    console.log(`🗄️  PostgreSQL + ⚡ Redis + 📦 Bull Queue\n`);
    console.log(`Admin:  http://localhost:${PORT}/admin/login`);
    console.log(`Client: http://localhost:${PORT}/client/login\n`);
  });
}

startServer().catch(e => { console.error('Fatal startup error:', e.message); process.exit(1); });
module.exports = app;
