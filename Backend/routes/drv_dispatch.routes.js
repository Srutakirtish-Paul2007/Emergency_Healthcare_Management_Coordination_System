const express = require('express');
const router = express.Router();

const { auth, requireRoles } = require('../middlewares/auth');
const {
  registerDriver,
  attachDocument,
  getMe,
  patchMe,
  getAdminPending,
  verifyDriver,
  getAdminOverview,
  updateAvailability,
  heartbeat,
  getOffers,
  getOfferById,
  acceptOffer,
  declineOffer,
  cancelTrip,
  getMyTrips,
  startTripGps,
  stopTripGps,
  arrivedPickup,
  arrivedHospital,
} = require('../controllers/drv_dispatch.controller');

const driverOnly = [auth, requireRoles('driver', 'ambulance_driver')];
const adminOnly = [auth, requireRoles('admin')];

// Driver onboarding
router.post('/register', ...driverOnly, registerDriver);
router.post('/documents', ...driverOnly, attachDocument);
router.get('/me', ...driverOnly, getMe);
router.patch('/me', ...driverOnly, patchMe);

// Admin verification & live overview
router.get('/admin/pending', ...adminOnly, getAdminPending);
router.patch('/admin/:id/verify', ...adminOnly, verifyDriver);
router.get('/admin/overview', ...adminOnly, getAdminOverview);

// Availability & heartbeat
router.patch('/availability', ...driverOnly, updateAvailability);
router.post('/heartbeat', ...driverOnly, heartbeat);

// Dispatch offers (accept/decline/cancel)
router.get('/offers', ...driverOnly, getOffers);
router.get('/offers/:id', ...driverOnly, getOfferById);
router.post('/offers/:id/accept', ...driverOnly, acceptOffer);
router.post('/offers/:id/decline', ...driverOnly, declineOffer);
router.post('/bookings/:bookingId/cancel-trip', ...driverOnly, cancelTrip);

// Driver trip lifecycle
router.get('/my-trips', ...driverOnly, getMyTrips);
router.post('/trips/:bookingId/start-gps', ...driverOnly, startTripGps);
router.post('/trips/:bookingId/stop-gps', ...driverOnly, stopTripGps);
router.post('/trips/:bookingId/arrived-pickup', ...driverOnly, arrivedPickup);
router.post('/trips/:bookingId/arrived-hospital', ...driverOnly, arrivedHospital);

module.exports = router;
