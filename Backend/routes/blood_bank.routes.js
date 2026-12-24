const express = require('express');
const router = express.Router();
const { auth, requireRoles } = require('../middlewares/auth');
const {
  getBloodCentres,
  updateHospitalBloodBankType,
  updateHospitalBloodInventory,
  updateHospitalBloodStatus,
  deleteHospitalBloodGroup,
  createBloodBooking,
  getBloodBookings,
  updateBloodBookingStatus,
  deleteBloodBooking,
  viewBookingPrescription,
} = require('../controllers/blood_bank.controller');

// Public/user blood donation centre directory (only is_blood_bank = true hospitals)
router.get('/centres', getBloodCentres);

// Admin only: configure whether hospital is a blood donation centre, and add/remove blood groups + price/L
router.patch(
  '/hospitals/:hospitalId/blood-bank-type',
  auth,
  requireRoles('admin'),
  updateHospitalBloodBankType
);
router.put(
  '/hospitals/:hospitalId/inventory',
  auth,
  requireRoles('admin'),
  updateHospitalBloodInventory
);
router.delete(
  '/hospitals/:hospitalId/inventory/:bloodGroup',
  auth,
  requireRoles('admin'),
  deleteHospitalBloodGroup
);

// Hospital staff (and admin): change stock status of configured blood groups (AVAILABLE, LIMITED_STOCK, FEW_STOCK_LEFT, EMPTY)
router.patch(
  '/hospitals/:hospitalId/inventory/:bloodGroup/status',
  auth,
  requireRoles('admin', 'hospital', 'hospital_admin', 'ipd_desk'),
  updateHospitalBloodStatus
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
