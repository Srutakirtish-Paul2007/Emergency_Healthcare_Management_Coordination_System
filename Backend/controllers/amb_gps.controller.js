const { z } = require('zod');
const ambGpsService = require('../services/amb_gps.service');

const locationPayloadSchema = z.object({
  ambulanceId: z.coerce.number().int().positive(),
  bookingId: z.coerce.number().int().positive().nullable().optional(),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  speed: z.coerce.number().min(0).max(300).nullable().optional(),
  heading: z.coerce.number().min(0).max(360).nullable().optional(),
});

/**
 * POST /api/amb_gps/location
 * Ingest ambulance GPS telemetry, persist to PostgreSQL, and emit to Socket.IO room booking:${bookingId}.
 */
const updateLocation = async (req, res) => {
  try {
    const parsed = locationPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid GPS location payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const result = await ambGpsService.recordLocationUpdate(parsed.data, req.user);
    return res.status(201).json({
      message: 'GPS location recorded',
      location: result,
    });
  } catch (err) {
    console.error('[AMB_GPS] updateLocation error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * GET /api/amb_gps/location/:ambulanceId
 * Return latest known location for an ambulance.
 */
const getLocationByAmbulance = async (req, res) => {
  try {
    const ambulanceId = Number(req.params.ambulanceId);
    if (!Number.isInteger(ambulanceId) || ambulanceId <= 0) {
      return res.status(400).json({ message: 'Valid ambulanceId parameter is required' });
    }

    const location = await ambGpsService.getLatestAmbulanceLocation(ambulanceId);
    return res.status(200).json({ location });
  } catch (err) {
    console.error('[AMB_GPS] getLocationByAmbulance error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * GET /api/amb_gps/history/:bookingId
 * Return GPS location history for a booking.
 */
const getHistoryByBooking = async (req, res) => {
  try {
    const bookingId = Number(req.params.bookingId);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ message: 'Valid bookingId parameter is required' });
    }

    const history = await ambGpsService.getBookingGpsHistory(bookingId);
    return res.status(200).json({ bookingId, history });
  } catch (err) {
    console.error('[AMB_GPS] getHistoryByBooking error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * GET /api/amb_gps/eta/:bookingId
 * Compute live ETA and distance to pickup or destination hospital.
 */
const getEtaByBooking = async (req, res) => {
  try {
    const bookingId = Number(req.params.bookingId);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ message: 'Valid bookingId parameter is required' });
    }

    const eta = await ambGpsService.calculateBookingEta(bookingId);
    return res.status(200).json(eta);
  } catch (err) {
    console.error('[AMB_GPS] getEtaByBooking error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * GET /api/amb_gps/stream/:bookingId
 * Server-Sent Events (SSE) live stream for booking GPS updates.
 */
const streamBookingLocation = async (req, res) => {
  const bookingId = Number(req.params.bookingId);
  if (!Number.isInteger(bookingId) || bookingId <= 0) {
    return res.status(400).json({ message: 'Valid bookingId parameter is required' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const unregister = ambGpsService.registerSseClient(bookingId, res);

  // Send initial ETA + latest location snapshot immediately
  try {
    const snapshot = await ambGpsService.calculateBookingEta(bookingId);
    res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
  } catch (err) {
    res.write(`event: error\ndata: ${JSON.stringify({ message: err.message })}\n\n`);
  }

  const heartbeat = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unregister();
  });
};

module.exports = {
  updateLocation,
  getLocationByAmbulance,
  getHistoryByBooking,
  getEtaByBooking,
  streamBookingLocation,
};
