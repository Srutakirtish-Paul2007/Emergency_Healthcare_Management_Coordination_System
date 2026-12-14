const { z } = require('zod');
const drvDispatchService = require('../services/drv_dispatch.service');

const registerDriverSchema = z.object({
  license_number: z.string().trim().min(3).max(80),
  license_expiry: z.string().trim().min(4),
  vehicle_type: z.string().transform((v) => v.toUpperCase()).pipe(z.enum(['BASIC', 'ADVANCED', 'ICU'])),
  vehicle_reg_number: z.string().trim().min(3).max(40),
  photo_url: z.string().trim().optional().nullable(),
  documents: z
    .array(
      z.object({
        doc_type: z.string().transform((v) => v.toUpperCase()).pipe(z.enum(['LICENSE', 'RC', 'INSURANCE', 'ID_PROOF'])),
        file_url: z.string().trim().min(1),
      })
    )
    .optional(),
});

const attachDocSchema = z.object({
  doc_type: z.string().transform((v) => v.toUpperCase()).pipe(z.enum(['LICENSE', 'RC', 'INSURANCE', 'ID_PROOF'])),
  file_url: z.string().trim().min(1),
});

const updateDriverSchema = z.object({
  license_number: z.string().trim().min(3).max(80).optional(),
  license_expiry: z.string().trim().min(4).optional(),
  vehicle_type: z.string().transform((v) => v.toUpperCase()).pipe(z.enum(['BASIC', 'ADVANCED', 'ICU'])).optional(),
  vehicle_reg_number: z.string().trim().min(3).max(40).optional(),
  photo_url: z.string().trim().optional().nullable(),
});

const verifyDriverSchema = z.object({
  status: z.string().transform((v) => v.toUpperCase()).pipe(z.enum(['VERIFIED', 'REJECTED', 'PENDING'])),
  note: z.string().trim().max(1000).optional().nullable(),
  hospital_id: z.coerce.number().int().positive().optional(),
});

const availabilitySchema = z.object({
  isOnline: z.boolean(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});

const heartbeatSchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});

const declineSchema = z.object({
  reason: z.string().trim().max(500).optional().nullable(),
});

const registerDriver = async (req, res) => {
  try {
    const parsed = registerDriverSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid driver registration payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const result = await drvDispatchService.registerDriver(req.user.id, parsed.data);
    return res.status(201).json({
      message: 'Driver profile submitted for verification',
      ...result,
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const attachDocument = async (req, res) => {
  try {
    const parsed = attachDocSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid document payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const document = await drvDispatchService.attachDriverDocument(req.user.id, parsed.data);
    return res.status(201).json({ message: 'Document attached', document });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const getMe = async (req, res) => {
  try {
    const data = await drvDispatchService.getDriverMe(req.user.id);
    return res.status(200).json(data);
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const patchMe = async (req, res) => {
  try {
    const parsed = updateDriverSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid driver update payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const data = await drvDispatchService.updateDriverProfile(req.user.id, parsed.data);
    return res.status(200).json({ message: 'Driver profile updated', ...data });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const getAdminPending = async (req, res) => {
  try {
    const status = req.query.status ? String(req.query.status).toUpperCase() : 'PENDING';
    const drivers = await drvDispatchService.listPendingDrivers(status);
    return res.status(200).json({ drivers });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const verifyDriver = async (req, res) => {
  try {
    const parsed = verifyDriverSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid verification payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const profile = await drvDispatchService.verifyDriverProfile(req.params.id, req.user.id, {
      status: parsed.data.status,
      note: parsed.data.note,
      hospitalId: parsed.data.hospital_id,
    });
    return res.status(200).json({ message: `Driver profile ${profile.verification_status}`, profile });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const getAdminOverview = async (_req, res) => {
  try {
    const overview = await drvDispatchService.getAdminDispatchOverview();
    return res.status(200).json(overview);
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const updateAvailability = async (req, res) => {
  try {
    const parsed = availabilitySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid availability payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const availability = await drvDispatchService.setDriverAvailability(req.user.id, parsed.data);
    return res.status(200).json({
      message: availability.is_online ? 'Driver is now ONLINE' : 'Driver is now OFFLINE',
      availability,
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const heartbeat = async (req, res) => {
  try {
    const parsed = heartbeatSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid heartbeat payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const availability = await drvDispatchService.recordDriverHeartbeat(req.user.id, parsed.data);
    return res.status(200).json({ availability });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const getOffers = async (req, res) => {
  try {
    const offers = await drvDispatchService.getPendingOffersForDriver(req.user.id);
    return res.status(200).json({ offers });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const getOfferById = async (req, res) => {
  try {
    const offer = await drvDispatchService.getOfferDetailForDriver(req.user.id, req.params.id);
    return res.status(200).json({ offer });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const acceptOffer = async (req, res) => {
  try {
    const result = await drvDispatchService.acceptOffer(req.user.id, req.params.id);
    return res.status(200).json({
      message: 'Emergency dispatch accepted',
      ...result,
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
  }
};

const declineOffer = async (req, res) => {
  try {
    const parsed = declineSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid decline payload' });
    }

    const result = await drvDispatchService.declineOffer(req.user.id, req.params.id, parsed.data.reason);
    return res.status(200).json(result);
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const cancelTrip = async (req, res) => {
  try {
    const parsed = declineSchema.safeParse(req.body || {});
    const result = await drvDispatchService.driverCancelTrip(
      req.user.id,
      req.params.bookingId,
      parsed.success ? parsed.data.reason : null
    );
    return res.status(200).json(result);
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const getMyTrips = async (req, res) => {
  try {
    const status = req.query.status ? String(req.query.status) : 'active';
    const trips = await drvDispatchService.getDriverTrips(req.user.id, status);
    return res.status(200).json({ trips });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const startTripGps = async (req, res) => {
  try {
    const result = await drvDispatchService.startTripGps(req.user.id, req.params.bookingId);
    return res.status(200).json({ message: 'Trip GPS session started', ...result });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const stopTripGps = async (req, res) => {
  try {
    const result = await drvDispatchService.stopTripGps(req.user.id, req.params.bookingId);
    return res.status(200).json({ message: 'Trip GPS session stopped', ...result });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const arrivedPickup = async (req, res) => {
  try {
    const nextStatus = req.body?.enRouteHospital ? 'EN_ROUTE_HOSPITAL' : 'ARRIVED_PICKUP';
    const result = await drvDispatchService.transitionDriverTripStatus(req.user.id, req.params.bookingId, nextStatus);
    return res.status(200).json({ message: `Trip updated to ${nextStatus}`, ...result });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const arrivedHospital = async (req, res) => {
  try {
    const nextStatus = req.body?.complete ? 'COMPLETED' : 'ARRIVED_HOSPITAL';
    const result = await drvDispatchService.transitionDriverTripStatus(req.user.id, req.params.bookingId, nextStatus);
    return res.status(200).json({ message: `Trip updated to ${nextStatus}`, ...result });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

module.exports = {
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
};
