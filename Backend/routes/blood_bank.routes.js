const express = require('express');
const router = express.Router();
const { auth, requireRoles } = require('../middlewares/auth');
const {
  getBloodCentres,
  updateHospitalBloodInventory,
  deleteHospitalBloodGroup,
  createBloodBooking,
  getBloodBookings,
  updateBloodBookingStatus,
  deleteBloodBooking,
  viewBookingPrescription,
} = require('../controllers/blood_bank.controller');

// Public/user blood donation centre directory
router.get('/centres', getBloodCentres);

// Blood group stock management (Admin & Hospital staff)
router.put(
  '/hospitals/:hospitalId/inventory',
  auth,
  requireRoles('admin', 'hospital', 'hospital_admin', 'ipd_desk'),
  updateHospitalBloodInventory
);
router.delete(
  '/hospitals/:hospitalId/inventory/:bloodGroup',
  auth,
  requireRoles('admin', 'hospital', 'hospital_admin', 'ipd_desk'),
  deleteHospitalBloodGroup
);

// Blood request bookings
router.post('/bookings', auth, createBloodBooking);
router.get('/bookings', auth, getBloodBookings);
router.get('/bookings/:id/prescription', viewBookingPrescription);
router.patch(
  '/bookings/:id/status',
  auth,
  requireRoles('admin', 'hospital', 'hospital_admin', 'ipd_desk'),
  updateBloodBookingStatus
);
router.delete('/bookings/:id', auth, requireRoles('admin'), deleteBloodBooking);

module.exports = router;
