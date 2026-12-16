const express = require('express');
const router = express.Router();

const { auth, requireRoles } = require('../middlewares/auth');
const {
  getHospitals,
  getBedsAvailability,
  updateBed,
  checkAvailability,
  bookEmergency,
  getBookings,
  getBookingDetails,
  patchBookingStatus,
  patchPickupLocation,
  getHospitalIncoming,
  admitEmergencyToIpd,
  getIpdAdmissions,
  createIpdAdmission,
  patchIpdAdmissionStatus,
} = require('../controllers/eme_book.controller');

// Hospital & live bed availability endpoints
router.get('/hospitals', getHospitals);
router.get('/beds/availability', getBedsAvailability);
router.patch('/beds/:bedId', auth, requireRoles('hospital', 'hospital_admin', 'ipd_desk', 'admin'), updateBed);
router.post('/check-availability', checkAvailability);

// Emergency booking lifecycle
router.post('/book', auth, requireRoles('user', 'patient', 'admin', 'hospital', 'doctor'), bookEmergency);
router.get('/bookings', auth, getBookings);
router.get('/bookings/:id', auth, getBookingDetails);
router.patch(
  '/bookings/:id/status',
  auth,
  requireRoles('driver', 'hospital', 'hospital_admin', 'ipd_desk', 'admin', 'user', 'patient'),
  patchBookingStatus
);
router.patch(
  '/bookings/:id/pickup-location',
  auth,
  requireRoles('user', 'patient', 'admin', 'hospital', 'hospital_admin'),
  patchPickupLocation
);

// Hospital IPD & Emergency Desk + IPD conversion
router.get(
  '/hospitals/:hospitalId/incoming',
  auth,
  requireRoles('hospital', 'hospital_admin', 'ipd_desk', 'admin', 'doctor'),
  getHospitalIncoming
);
router.post(
  '/bookings/:id/admit',
  auth,
  requireRoles('hospital', 'hospital_admin', 'ipd_desk', 'admin', 'doctor'),
  admitEmergencyToIpd
);

// IPD Admissions (emergency conversions + OPD referrals)
router.get(
  '/ipd/admissions',
  auth,
  requireRoles('hospital', 'hospital_admin', 'ipd_desk', 'admin', 'doctor'),
  getIpdAdmissions
);
router.post(
  '/ipd/admissions',
  auth,
  requireRoles('hospital', 'hospital_admin', 'ipd_desk', 'admin', 'doctor'),
  createIpdAdmission
);
router.patch(
  '/ipd/admissions/:id/status',
  auth,
  requireRoles('hospital', 'hospital_admin', 'ipd_desk', 'admin', 'doctor'),
  patchIpdAdmissionStatus
);

module.exports = router;
