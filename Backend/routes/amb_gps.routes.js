const express = require('express');
const router = express.Router();

const { auth, requireRoles } = require('../middlewares/auth');
const { createRateLimiter } = require('../middlewares/rateLimit');
const {
  updateLocation,
  getLocationByAmbulance,
  getHistoryByBooking,
  getEtaByBooking,
  streamBookingLocation,
} = require('../controllers/amb_gps.controller');

const gpsWriteLimiter = createRateLimiter({ windowMs: 1000, maxRequests: 2 });

router.post('/location', auth, requireRoles('driver', 'ambulance_driver', 'admin', 'hospital'), gpsWriteLimiter, updateLocation);
router.get('/location/:ambulanceId', auth, getLocationByAmbulance);
router.get('/history/:bookingId', auth, getHistoryByBooking);
router.get('/eta/:bookingId', auth, getEtaByBooking);
router.get('/stream/:bookingId', streamBookingLocation);

module.exports = router;
