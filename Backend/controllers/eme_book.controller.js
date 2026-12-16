const { z } = require('zod');
const emeBookService = require('../services/eme_book.service');

const bedTypeEnum = z.enum(['GENERAL', 'ICU', 'EMERGENCY', 'OXYGEN']);

const checkAvailabilitySchema = z.object({
  hospitalId: z.coerce.number().int().positive(),
  bedType: z.string().transform((v) => v.toUpperCase()).pipe(bedTypeEnum),
  quantity: z.coerce.number().int().min(1).max(50).optional().default(1),
});

const createBookingSchema = z.object({
  patientId: z.coerce.number().int().positive().nullable().optional(),
  linkSelfPatient: z.boolean().optional(),
  patientName: z.string().trim().min(2).max(200),
  age: z.coerce.number().int().min(0).max(130).nullable().optional(),
  gender: z.string().trim().max(20).nullable().optional(),
  contactPhone: z.string().trim().min(5).max(30),
  emergencyType: z.string().trim().min(2).max(100),
  symptoms: z.string().trim().max(2000).nullable().optional(),
  pickupAddress: z.string().trim().min(3).max(1000),
  pickupLat: z.coerce.number().min(-90).max(90).nullable().optional(),
  pickupLng: z.coerce.number().min(-180).max(180).nullable().optional(),
  hospitalId: z.coerce.number().int().positive(),
  bedType: z.string().transform((v) => v.toUpperCase()).pipe(bedTypeEnum),
  ambulanceType: z.string().trim().max(30).nullable().optional(),
  requestAmbulance: z.boolean().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

const updateStatusSchema = z.object({
  status: z.string().transform((v) => v.toUpperCase()),
  notes: z.string().trim().max(2000).nullable().optional(),
});

const updatePickupLocationSchema = z.object({
  pickupLat: z.coerce.number().min(-90).max(90),
  pickupLng: z.coerce.number().min(-180).max(180),
  pickupAddress: z.string().trim().min(3).max(1000).optional(),
});

const updateBedSchema = z.object({
  total_count: z.coerce.number().int().min(0).optional(),
  available_count: z.coerce.number().int().min(0).optional(),
  occupied_count: z.coerce.number().int().min(0).optional(),
  status: z.enum(['AVAILABLE', 'RESERVED', 'OCCUPIED', 'MAINTENANCE']).optional(),
});

const admitBookingSchema = z.object({
  notes: z.string().trim().max(2000).nullable().optional(),
  attendingDoctorId: z.coerce.number().int().positive().nullable().optional(),
});

const directIpdSchema = z.object({
  patientId: z.coerce.number().int().positive(),
  hospitalId: z.coerce.number().int().positive(),
  bedType: z.string().transform((v) => v.toUpperCase()).pipe(bedTypeEnum),
  attendingDoctorId: z.coerce.number().int().positive().nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

/**
 * GET /api/eme_book/hospitals?lat=&lng=&bedType=&available=true
 */
const getHospitals = async (req, res) => {
  try {
    const lat = req.query.lat != null && req.query.lat !== '' ? Number(req.query.lat) : null;
    const lng = req.query.lng != null && req.query.lng !== '' ? Number(req.query.lng) : null;
    const bedType = req.query.bedType ? String(req.query.bedType).toUpperCase() : null;
    const available = req.query.available;

    const hospitals = await emeBookService.listHospitalsWithBeds({
      lat: Number.isFinite(lat) ? lat : null,
      lng: Number.isFinite(lng) ? lng : null,
      bedType,
      available,
    });

    return res.status(200).json({ hospitals });
  } catch (err) {
    console.error('[EME_BOOK] getHospitals error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * GET /api/eme_book/beds/availability?hospitalId=&bedType=
 */
const getBedsAvailability = async (req, res) => {
  try {
    const hospitalId = req.query.hospitalId ? Number(req.query.hospitalId) : null;
    const bedType = req.query.bedType ? String(req.query.bedType).toUpperCase() : null;

    const beds = await emeBookService.getBedAvailability({ hospitalId, bedType });
    return res.status(200).json({ beds });
  } catch (err) {
    console.error('[EME_BOOK] getBedsAvailability error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * PATCH /api/eme_book/beds/:bedId
 */
const updateBed = async (req, res) => {
  try {
    const parsed = updateBedSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid bed update payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const bed = await emeBookService.updateBedPool(req.params.bedId, parsed.data);
    return res.status(200).json({ message: 'Bed availability updated', bed });
  } catch (err) {
    console.error('[EME_BOOK] updateBed error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * POST /api/eme_book/check-availability
 */
const checkAvailability = async (req, res) => {
  try {
    const parsed = checkAvailabilitySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid bed check payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const result = await emeBookService.checkBedAvailability(parsed.data);
    return res.status(200).json(result);
  } catch (err) {
    console.error('[EME_BOOK] checkAvailability error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * POST /api/eme_book/book
 */
const bookEmergency = async (req, res) => {
  try {
    const parsed = createBookingSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid emergency booking payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const result = await emeBookService.createEmergencyBooking(parsed.data, req.user);
    return res.status(201).json({
      message: 'Emergency booking confirmed and bed reserved',
      ...result,
    });
  } catch (err) {
    console.error('[EME_BOOK] bookEmergency error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * GET /api/eme_book/bookings
 */
const getBookings = async (req, res) => {
  try {
    const data = await emeBookService.listBookingsForUser(req.user, {
      hospitalId: req.query.hospitalId,
      status: req.query.status,
    });
    return res.status(200).json(data);
  } catch (err) {
    console.error('[EME_BOOK] getBookings error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * GET /api/eme_book/bookings/:id
 */
const getBookingDetails = async (req, res) => {
  try {
    const details = await emeBookService.getBookingById(req.params.id, req.user);
    return res.status(200).json(details);
  } catch (err) {
    console.error('[EME_BOOK] getBookingDetails error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * PATCH /api/eme_book/bookings/:id/status
 */
const patchBookingStatus = async (req, res) => {
  try {
    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid booking status payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const details = await emeBookService.updateBookingStatus(
      req.params.id,
      parsed.data.status,
      parsed.data.notes
    );
    return res.status(200).json({
      message: `Booking status updated to ${details.booking.status}`,
      ...details,
    });
  } catch (err) {
    console.error('[EME_BOOK] patchBookingStatus error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * GET /api/eme_book/hospitals/:hospitalId/incoming
 */
const getHospitalIncoming = async (req, res) => {
  try {
    const dashboard = await emeBookService.getHospitalIncomingDashboard(req.params.hospitalId);
    return res.status(200).json(dashboard);
  } catch (err) {
    console.error('[EME_BOOK] getHospitalIncoming error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * POST /api/eme_book/bookings/:id/admit
 */
const admitEmergencyToIpd = async (req, res) => {
  try {
    const parsed = admitBookingSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid admission payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const result = await emeBookService.admitBookingToIpd(req.params.id, parsed.data, req.user);
    return res.status(201).json({
      message: 'Patient admitted to IPD and bed marked OCCUPIED',
      ...result,
    });
  } catch (err) {
    console.error('[EME_BOOK] admitEmergencyToIpd error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * GET /api/eme_book/ipd/admissions
 */
const getIpdAdmissions = async (req, res) => {
  try {
    const admissions = await emeBookService.listIpdAdmissions({
      hospitalId: req.query.hospitalId,
      status: req.query.status,
    });
    return res.status(200).json({ admissions });
  } catch (err) {
    console.error('[EME_BOOK] getIpdAdmissions error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * POST /api/eme_book/ipd/admissions
 */
const createIpdAdmission = async (req, res) => {
  try {
    const parsed = directIpdSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid IPD referral admission payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const admission = await emeBookService.createDirectIpdAdmission(parsed.data);
    return res.status(201).json({ message: 'OPD patient admitted to IPD', admission });
  } catch (err) {
    console.error('[EME_BOOK] createIpdAdmission error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * PATCH /api/eme_book/ipd/admissions/:id/status
 */
const patchIpdAdmissionStatus = async (req, res) => {
  try {
    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid IPD status update',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const admission = await emeBookService.updateIpdAdmissionStatus(
      req.params.id,
      parsed.data.status,
      parsed.data.notes
    );
    return res.status(200).json({ message: 'IPD admission status updated', admission });
  } catch (err) {
    console.error('[EME_BOOK] patchIpdAdmissionStatus error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

/**
 * PATCH /api/eme_book/bookings/:id/pickup-location
 */
const patchPickupLocation = async (req, res) => {
  try {
    const parsed = updatePickupLocationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid pickup location payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const location = await emeBookService.updateBookingPickupLocation(req.params.id, parsed.data, req.user);
    return res.status(200).json({
      message: 'Pickup location synced in real time',
      location,
    });
  } catch (err) {
    console.error('[EME_BOOK] patchPickupLocation error:', err.message);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

module.exports = {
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
};
