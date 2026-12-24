const { z } = require('zod');
const bloodBankService = require('../services/blood_bank.service');

const bloodInventoryItemSchema = z.object({
  blood_group: z.enum(bloodBankService.BLOOD_GROUPS),
  status: z
    .string()
    .transform((v) => v.toUpperCase())
    .pipe(z.enum(bloodBankService.INVENTORY_STATUSES))
    .optional()
    .default('AVAILABLE'),
  units_available: z.coerce.number().int().min(0).max(9999).optional().default(1),
  price_per_litre: z.coerce.number().min(0).max(1000000).optional().default(0),
});

const updateInventorySchema = z.object({
  items: z.array(bloodInventoryItemSchema).min(1, 'At least one blood group item is required'),
});

const updateBloodBankTypeSchema = z.object({
  is_blood_bank: z.boolean(),
});

const updateStatusOnlySchema = z.object({
  status: z
    .string()
    .transform((v) => v.toUpperCase())
    .pipe(z.enum(bloodBankService.INVENTORY_STATUSES)),
});

const createBloodBookingSchema = z.object({
  hospital_id: z.coerce.number().int().positive('Please select a blood donation centre'),
  blood_group: z.enum(bloodBankService.BLOOD_GROUPS),
  confirm_blood_group: z.enum(bloodBankService.BLOOD_GROUPS),
  patient_name: z.string().trim().min(1, 'Patient name is required').max(200),
  contact_person_name: z.string().trim().min(1, 'Contact person name is required').max(150),
  contact_person_phone: z.string().trim().min(5, 'Contact person phone is required').max(30),
  patient_address: z.string().trim().min(3, 'Patient address is required').max(1000),
  prescription_photo: z
    .string()
    .trim()
    .min(5, "Doctor's prescription photo or URL is required")
    .refine(
      (val) => /^https?:\/\//i.test(val) || /^data:(image\/[a-zA-Z0-9.+-]+|application\/pdf);base64,/i.test(val),
      'Prescription must be a valid image/PDF upload or http(s) URL'
    ),
});

const updateBookingStatusSchema = z.object({
  status: z.string().transform((v) => v.toUpperCase()).pipe(z.enum(bloodBankService.BOOKING_STATUSES)),
});

const getBloodCentres = async (_req, res) => {
  try {
    const centres = await bloodBankService.listBloodCentres();
    return res.status(200).json({ centres });
  } catch (err) {
    console.error('[BLOOD_BANK] getBloodCentres error:', err);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const updateHospitalBloodBankType = async (req, res) => {
  try {
    const hospitalId = Number(req.params.hospitalId);
    if (!Number.isInteger(hospitalId) || hospitalId <= 0) {
      return res.status(400).json({ message: 'Invalid hospital ID' });
    }

    const parsed = updateBloodBankTypeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'is_blood_bank boolean is required' });
    }

    const hospital = await bloodBankService.setHospitalBloodBankStatus(hospitalId, parsed.data.is_blood_bank);
    if (!hospital) {
      return res.status(404).json({ message: 'Hospital not found' });
    }

    return res.status(200).json({
      message: hospital.is_blood_bank
        ? `${hospital.hospital_name} enabled as a Blood Donating Hospital`
        : `${hospital.hospital_name} removed from Blood Donating Hospitals`,
      hospital,
    });
  } catch (err) {
    console.error('[BLOOD_BANK] updateHospitalBloodBankType error:', err);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const updateHospitalBloodInventory = async (req, res) => {
  try {
    const hospitalId = Number(req.params.hospitalId);
    if (!Number.isInteger(hospitalId) || hospitalId <= 0) {
      return res.status(400).json({ message: 'Invalid hospital ID' });
    }

    const bodyItems = Array.isArray(req.body?.items)
      ? req.body.items
      : req.body?.blood_group
      ? [req.body]
      : [];

    const parsed = updateInventorySchema.safeParse({ items: bodyItems });
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid blood group inventory payload',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const inventory = await bloodBankService.upsertHospitalBloodInventory(hospitalId, parsed.data.items);
    return res.status(200).json({
      message: 'Blood groups and pricing updated successfully',
      inventory,
    });
  } catch (err) {
    console.error('[BLOOD_BANK] updateHospitalBloodInventory error:', err);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const updateHospitalBloodStatus = async (req, res) => {
  try {
    const hospitalId = Number(req.params.hospitalId);
    const bloodGroup = decodeURIComponent(req.params.bloodGroup || '');
    if (!Number.isInteger(hospitalId) || hospitalId <= 0 || !bloodGroup) {
      return res.status(400).json({ message: 'Invalid hospital ID or blood group' });
    }

    const parsed = updateStatusOnlySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Valid status required (AVAILABLE, LIMITED_STOCK, FEW_STOCK_LEFT, or EMPTY)',
      });
    }

    const updated = await bloodBankService.updateHospitalBloodGroupStatus(
      hospitalId,
      bloodGroup,
      parsed.data.status
    );
    return res.status(200).json({
      message: `${updated.blood_group} status updated to ${updated.status}`,
      item: updated,
    });
  } catch (err) {
    console.error('[BLOOD_BANK] updateHospitalBloodStatus error:', err);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const deleteHospitalBloodGroup = async (req, res) => {
  try {
    const hospitalId = Number(req.params.hospitalId);
    let bloodGroup = '';
    try {
      bloodGroup = decodeURIComponent(req.params.bloodGroup || '').trim();
    } catch {
      bloodGroup = String(req.params.bloodGroup || '').trim();
    }
    if (!Number.isInteger(hospitalId) || hospitalId <= 0 || !bloodGroup) {
      return res.status(400).json({ message: 'Invalid hospital ID or blood group' });
    }

    const removed = await bloodBankService.removeHospitalBloodGroup(hospitalId, bloodGroup);
    if (!removed) {
      return res.status(404).json({ message: 'Blood group entry not found for this hospital' });
    }
    return res.status(200).json({ message: `Removed ${bloodGroup} from hospital blood inventory` });
  } catch (err) {
    console.error('[BLOOD_BANK] deleteHospitalBloodGroup error:', err);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const createBloodBooking = async (req, res) => {
  try {
    const parsed = createBloodBookingSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Please fill in all required blood booking fields, confirm the blood group, and attach a prescription photo.',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    if (parsed.data.blood_group !== parsed.data.confirm_blood_group) {
      return res.status(400).json({
        message: 'Confirmed blood group must match the selected blood group.',
      });
    }

    const booking = await bloodBankService.createBloodBooking(req.user?.id || null, parsed.data);
    return res.status(201).json({
      message: 'Blood request booking submitted successfully',
      booking,
    });
  } catch (err) {
    console.error('[BLOOD_BANK] createBloodBooking error:', err);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const getBloodBookings = async (req, res) => {
  try {
    const role = String(req.user?.role || '').toLowerCase();
    const isAdminOrHospital = ['admin', 'hospital', 'hospital_admin', 'ipd_desk'].includes(role);
    const hospitalId = req.query.hospitalId ? Number(req.query.hospitalId) : null;

    const bookings = await bloodBankService.listBloodBookings({
      hospitalId: isAdminOrHospital ? hospitalId : null,
      userId: isAdminOrHospital ? null : req.user?.id,
    });

    return res.status(200).json({ bookings });
  } catch (err) {
    console.error('[BLOOD_BANK] getBloodBookings error:', err);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const updateBloodBookingStatus = async (req, res) => {
  try {
    const bookingId = Number(req.params.id);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ message: 'Invalid booking ID' });
    }

    const parsed = updateBookingStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid status value' });
    }

    const updated = await bloodBankService.updateBloodBookingStatus(bookingId, parsed.data.status);
    if (!updated) {
      return res.status(404).json({ message: 'Blood booking not found' });
    }
    return res.status(200).json({ message: `Blood booking marked ${updated.status}`, booking: updated });
  } catch (err) {
    console.error('[BLOOD_BANK] updateBloodBookingStatus error:', err);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const deleteBloodBooking = async (req, res) => {
  try {
    const bookingId = Number(req.params.id);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ message: 'Invalid booking ID' });
    }

    const deleted = await bloodBankService.deleteBloodBookingById(bookingId);
    if (!deleted) {
      return res.status(404).json({ message: 'Blood booking not found' });
    }
    return res.status(200).json({ message: 'Blood booking deleted permanently', deleted });
  } catch (err) {
    console.error('[BLOOD_BANK] deleteBloodBooking error:', err);
    return res.status(err.statusCode || 500).json({ message: err.message });
  }
};

const viewBookingPrescription = async (req, res) => {
  try {
    const bookingId = Number(req.params.id);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).send('Invalid booking ID');
    }

    const record = await bloodBankService.getBookingPrescription(bookingId);
    if (!record || !record.prescription_photo) {
      return res.status(404).send('Prescription not found');
    }

    const photo = record.prescription_photo;
    if (/^https?:\/\//i.test(photo)) {
      return res.redirect(photo);
    }

    const match = photo.match(/^data:([^;]+);base64,(.+)$/i);
    if (match) {
      const mimeType = match[1];
      const buffer = Buffer.from(match[2], 'base64');
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      return res.status(200).send(buffer);
    }

    return res.status(400).send('Unsupported prescription format');
  } catch (err) {
    console.error('[BLOOD_BANK] viewBookingPrescription error:', err);
    return res.status(500).send('Failed to load prescription');
  }
};

module.exports = {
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
};
