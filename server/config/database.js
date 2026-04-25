// config/database.js — PostgreSQL via Sequelize + Redis via ioredis
require('dotenv').config();
const { Sequelize } = require('sequelize');
const Redis = require('ioredis');

// ─── PostgreSQL ───────────────────────────────────────────────────────────────
const sequelize = new Sequelize(process.env.DATABASE_URL || process.env.PG_URI, {
  dialect: 'postgres',
  logging: process.env.NODE_ENV === 'development' ? console.log : false,
  pool: {
    max: 20,
    min: 2,
    acquire: 30000,
    idle: 10000
  },
  dialectOptions: {
    ssl: process.env.PG_SSL === 'true' ? {
      require: true,
      rejectUnauthorized: false
    } : false,
    statement_timeout: 30000,
    query_timeout: 30000
  },
  define: {
    underscored: false,
    timestamps: true,
    paranoid: false
  }
});

// ─── Redis ────────────────────────────────────────────────────────────────────
const redisConfig = process.env.REDIS_URL
  ? { lazyConnect: true, maxRetriesPerRequest: 3, enableReadyCheck: false }
  : {
      host: process.env.REDIS_HOST || '127.0.0.1',
      port: parseInt(process.env.REDIS_PORT || '6379'),
      password: process.env.REDIS_PASSWORD || undefined,
      db: parseInt(process.env.REDIS_DB || '0'),
      lazyConnect: true,
      maxRetriesPerRequest: 3,
      enableReadyCheck: false,
      retryStrategy: (times) => Math.min(times * 100, 3000)
    };

const redis = process.env.REDIS_URL
  ? new Redis(process.env.REDIS_URL, redisConfig)
  : new Redis(redisConfig);

redis.on('connect', () => console.log('✅ Redis connected'));
redis.on('error', (e) => console.warn('⚠️  Redis error:', e.message));

// ─── Cache helpers ────────────────────────────────────────────────────────────
const cache = {
  async get(key) {
    try {
      const v = await redis.get(key);
      return v ? JSON.parse(v) : null;
    } catch { return null; }
  },
  async set(key, value, ttlSeconds = 300) {
    try {
      await redis.setex(key, ttlSeconds, JSON.stringify(value));
    } catch { /* silent */ }
  },
  async del(key) {
    try { await redis.del(key); } catch { /* silent */ }
  },
  async delPattern(pattern) {
    try {
      const keys = await redis.keys(pattern);
      if (keys.length) await redis.del(...keys);
    } catch { /* silent */ }
  }
};

module.exports = { sequelize, redis, cache };
