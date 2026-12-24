const express = require('express');
const router = express.Router();

const {
    add,
    add_doctors,
    add_ambulance,
    get_users,
    get_hospitals,
    get_doctors,
    get_ambulances,
    get_patients,
    delete_hospital,
    delete_doctor,
    delete_ambulance,
    delete_user,
} = require('../controllers/admin');

const { booking } = require('../controllers/booking');
const { auth, requireRoles } = require('../middlewares/auth');
const {
    getDoctorQueue,
    callPatient,
    callNextPatient,
    startCall,
    stopCall,
    holdQueue,
    resumeQueue,
    stopQueue,
    toggleAvailability,
} = require('../controllers/doctor_handle');

// Doctor Dashboard & Patient Queue Calling Controls
router.get('/doctor/queue', auth, getDoctorQueue);
router.post('/doctor/queue/call', auth, callPatient);
router.post('/doctor/queue/next', auth, callNextPatient);
router.post('/doctor/queue/start-call', auth, startCall);
router.post('/doctor/queue/stop-call', auth, stopCall);
router.post('/doctor/queue/hold', auth, holdQueue);
router.post('/doctor/queue/resume', auth, resumeQueue);
router.post('/doctor/queue/stop', auth, stopQueue);
router.post('/doctor/queue/availability', auth, toggleAvailability);

// POST routes
router.post('/admin/hospital_update', add);
router.post('/admin/doctors_update', add_doctors);
router.post('/admin/ambulance_update', add_ambulance);

// GET routes to fetch real data from SQL
router.get('/admin/users', get_users);
router.get('/admin/hospitals', get_hospitals);
router.get('/admin/doctors', get_doctors);
router.get('/admin/ambulances', get_ambulances);
router.get('/admin/patients', get_patients);

// DELETE routes (admin only) for permanent removal of entered records
router.delete('/admin/hospitals/:id', auth, requireRoles('admin'), delete_hospital);
router.delete('/admin/doctors/:id', auth, requireRoles('admin'), delete_doctor);
router.delete('/admin/ambulances/:id', auth, requireRoles('admin'), delete_ambulance);
router.delete('/admin/users/:id', auth, requireRoles('admin'), delete_user);


//User Booking OPD Doctor
router.post('/users/booking/:hospital_id/:doctors_id', booking);
router.post('/users/booking', booking);
router.get('/users/booking/:hospital_id/:doctors_id', booking);

module.exports = router;