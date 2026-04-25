// utils/trackingPoller.js — Shiporax v9
// Bull queue for adaptive tracking polling:
//   - Every 30 min while status is: shipped, pickup_scheduled, picked_up
//   - Every 6 hours once in_transit or later
//   - Stops polling when terminal status reached (delivered, cancelled, rto)
// Uses Redis via Bull for persistent job scheduling across restarts

const Bull  = require('bull');
const { redis } = require('../config/database');

const {
  getTokenForCourier, getWaybillStatus,
  SELLOSHIP_STATUS_MAP, getNextPollInterval, isTerminalStatus
} = require('./selloship');

// ─── BULL QUEUE ───────────────────────────────────────────────────────────────
const trackingQueue = new Bull('tracking', {
  redis: {
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: parseInt(process.env.REDIS_PORT || '6379'),
    password: process.env.REDIS_PASSWORD || undefined
  },
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail:     200,
    attempts:         3,
    backoff: { type: 'exponential', delay: 5000 }
  }
});

// ─── PROCESS TRACKING JOB ─────────────────────────────────────────────────────
trackingQueue.process('poll', 5, async (job) => {
  const { orderId, awbNumber, courierId } = job.data;
  const { Order } = require('../models/pg/index');

  const order = await Order.findByPk(orderId);
  if (!order) { console.log(`[Tracker] Order ${orderId} not found, skipping`); return; }

  // Don't poll terminal orders
  if (isTerminalStatus(order.status)) {
    console.log(`[Tracker] Order ${orderId} is terminal (${order.status}), removing from queue`);
    return;
  }

  try {
    const { token } = await getTokenForCourier(courierId || order.courierId);
    const trackingData = await getWaybillStatus(token, [awbNumber]);

    if (!trackingData || !trackingData.length) {
      console.log(`[Tracker] No tracking data for AWB ${awbNumber}`);
      return scheduleNextPoll(orderId, awbNumber, courierId, order.status);
    }

    const detail = trackingData[0];
    const rawStatus = detail?.currentStatus || detail?.status || '';
    const mappedStatus = SELLOSHIP_STATUS_MAP[rawStatus?.toUpperCase()] || null;

    // Build tracking history entry
    const historyEntry = {
      rawStatus,
      mappedStatus: mappedStatus || order.status,
      location:   detail?.location || detail?.city || '',
      remark:     detail?.remark || detail?.remarks || detail?.statusDesc || '',
      timestamp:  new Date().toISOString(),
      polledAt:   new Date().toISOString()
    };

    const updates = {
      lastTrackedAt: new Date(),
      trackingHistory: [...(order.trackingHistory || []), historyEntry]
    };

    // Only update status if it's a valid progression (no going backwards)
    if (mappedStatus && mappedStatus !== order.status) {
      const statusOrder = [
        'draft','processing','shipped','pickup_scheduled','picked_up',
        'in_transit','out_for_delivery','delivered','ndr','rto','cancelled'
      ];
      const currentIdx = statusOrder.indexOf(order.status);
      const newIdx     = statusOrder.indexOf(mappedStatus);
      if (newIdx > currentIdx || ['ndr','rto','cancelled'].includes(mappedStatus)) {
        updates.status = mappedStatus;
        console.log(`[Tracker] Order ${orderId} AWB ${awbNumber}: ${order.status} → ${mappedStatus}`);
      }
    }

    // Update poll interval based on NEW status
    const nextStatus    = updates.status || order.status;
    const intervalMins  = getNextPollInterval(nextStatus);
    updates.pollIntervalMinutes = intervalMins;
    updates.nextPollAt  = new Date(Date.now() + intervalMins * 60 * 1000);

    await order.update(updates);

    // Schedule next poll unless terminal
    if (!isTerminalStatus(nextStatus)) {
      await scheduleNextPoll(orderId, awbNumber, courierId, nextStatus, intervalMins);
    } else {
      console.log(`[Tracker] Order ${orderId} reached terminal status ${nextStatus}. Polling stopped.`);
    }

  } catch (err) {
    console.error(`[Tracker] Error polling AWB ${awbNumber}:`, err.message);
    // Retry later anyway
    await scheduleNextPoll(orderId, awbNumber, courierId, order.status);
  }
});

// ─── SCHEDULE NEXT POLL ───────────────────────────────────────────────────────
async function scheduleNextPoll(orderId, awbNumber, courierId, currentStatus, overrideIntervalMins) {
  const intervalMins = overrideIntervalMins ?? getNextPollInterval(currentStatus);
  const delayMs = intervalMins * 60 * 1000;

  const jobId = `track_${orderId}`;

  // Remove existing job for this order (avoid duplicates)
  try {
    const existing = await trackingQueue.getJob(jobId);
    if (existing) await existing.remove();
  } catch (_) {}

  await trackingQueue.add('poll', { orderId, awbNumber, courierId }, {
    delay: delayMs,
    jobId,
    attempts: 3,
    backoff: { type: 'exponential', delay: 10000 }
  });

  console.log(`[Tracker] Next poll for ${awbNumber} in ${intervalMins}min (status: ${currentStatus})`);
}

// ─── START POLLING FOR A NEW SHIPMENT ─────────────────────────────────────────
async function startTracking(orderId, awbNumber, courierId) {
  // First poll in 30 minutes (initial status: pickup_scheduled)
  await scheduleNextPoll(orderId, awbNumber, courierId, 'pickup_scheduled', 30);
  console.log(`[Tracker] Started tracking for order ${orderId} AWB ${awbNumber}`);
}

// ─── STOP POLLING ────────────────────────────────────────────────────────────
async function stopTracking(orderId) {
  try {
    const jobId = `track_${orderId}`;
    const existing = await trackingQueue.getJob(jobId);
    if (existing) await existing.remove();
    console.log(`[Tracker] Stopped tracking for order ${orderId}`);
  } catch (_) {}
}

// ─── RESUME TRACKING ON SERVER START ─────────────────────────────────────────
// Re-enqueue all active shipments that need polling (handles server restarts)
async function resumeAllTracking() {
  try {
    const { Order } = require('../models/pg/index');
    const { Op }    = require('../models/pg/index');
    const activeOrders = await Order.findAll({
      where: {
        awbNumber: { [Op.ne]: null },
        status:    { [Op.notIn]: ['draft','processing','delivered','cancelled','rto'] }
      }
    });

    console.log(`[Tracker] Resuming tracking for ${activeOrders.length} active shipments`);

    for (const order of activeOrders) {
      if (!order.awbNumber) continue;
      // Check if job already exists
      const jobId = `track_${order.id}`;
      const existing = await trackingQueue.getJob(jobId).catch(() => null);
      if (!existing) {
        // Re-schedule — poll soon (5 min) to catch up
        await scheduleNextPoll(order.id, order.awbNumber, order.courierId, order.status, 5);
      }
    }
  } catch (err) {
    console.error('[Tracker] resumeAllTracking error:', err.message);
  }
}

// ─── QUEUE EVENT HANDLERS ─────────────────────────────────────────────────────
trackingQueue.on('failed', (job, err) => {
  console.error(`[Tracker] Job ${job.id} failed:`, err.message);
});

trackingQueue.on('error', (err) => {
  console.error('[Tracker] Queue error:', err.message);
});

module.exports = { trackingQueue, startTracking, stopTracking, resumeAllTracking };
