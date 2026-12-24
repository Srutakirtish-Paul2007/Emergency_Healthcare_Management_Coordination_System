const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

function normalizeGender(val) {
  const lower = String(val || '').trim().toLowerCase();
  if (lower === 'male' || lower === 'female') return lower;
  return 'others';
}

function normalizeBloodGroup(val) {
  const cleaned = String(val || '').trim().toUpperCase();
  return BLOOD_GROUPS.includes(cleaned) ? cleaned : null;
}

/**
 * Links an existing patient or creates a self / other-person patient record
 * when booking an OPD doctor consultation.
 */
async function resolveBookingPatient(db, {
  doctor,
  hospitalId,
  patientId,
  userId,
  bookingFor = 'self',
  patientDetails = {},
}) {
  if (patientId && !Number.isNaN(Number(patientId))) {
    await db('patients')
      .where({ id: Number(patientId) })
      .update({
        doctor_id: doctor.id,
        hospital_id: Number(hospitalId),
        doctor_name: doctor.doctors_name,
        queue_status: 'waiting',
        called_at: null,
        consultation_started_at: null,
        consultation_ended_at: null,
      });
    return db('patients').where({ id: Number(patientId) }).first();
  }

  if (!userId || Number.isNaN(Number(userId))) {
    return null;
  }

  const numericUserId = Number(userId);
  const mode = String(bookingFor || 'self').toLowerCase() === 'other' ? 'other' : 'self';
  const userAcc = await db('users').where({ id: numericUserId }).first();

  if (mode === 'other') {
    const patientName = String(patientDetails.patient_name || '').trim();
    if (!patientName) {
      const err = new Error('Patient name is required when booking for someone else');
      err.statusCode = 400;
      throw err;
    }

    const [createdOther] = await db('patients')
      .insert({
        patient_name: patientName,
        user_id: null,
        created_by: numericUserId,
        date_of_birth: patientDetails.date_of_birth || new Date('2000-01-01'),
        gender: normalizeGender(patientDetails.gender),
        blood_group: normalizeBloodGroup(patientDetails.blood_group),
        allergies: patientDetails.allergies || null,
        medical_conditions: patientDetails.medical_conditions || null,
        emergency_contact_name:
          String(patientDetails.emergency_contact_name || '').trim() || userAcc?.name || 'Family Contact',
        emergency_contact_phone:
          String(patientDetails.emergency_contact_phone || '').trim() || userAcc?.phone_number || '0000000000',
        address: String(patientDetails.address || '').trim() || 'Provided during appointment booking',
        doctor_id: doctor.id,
        hospital_id: Number(hospitalId),
        doctor_name: doctor.doctors_name,
        queue_status: 'waiting',
      })
      .returning('*');

    return createdOther;
  }

  // Self booking: match strictly on user_id so other-person records (user_id: null) are not overwritten
  const existingSelf = await db('patients')
    .where({ user_id: numericUserId })
    .orderBy('id', 'desc')
    .first();

  if (existingSelf) {
    const updates = {
      doctor_id: doctor.id,
      hospital_id: Number(hospitalId),
      doctor_name: doctor.doctors_name,
      queue_status: 'waiting',
      called_at: null,
      consultation_started_at: null,
      consultation_ended_at: null,
    };
    if (patientDetails.patient_name) updates.patient_name = String(patientDetails.patient_name).trim();
    if (patientDetails.date_of_birth) updates.date_of_birth = patientDetails.date_of_birth;
    if (patientDetails.gender) updates.gender = normalizeGender(patientDetails.gender);
    if (patientDetails.blood_group) updates.blood_group = normalizeBloodGroup(patientDetails.blood_group);
    if (patientDetails.allergies !== undefined && patientDetails.allergies !== null) {
      updates.allergies = patientDetails.allergies || null;
    }
    if (patientDetails.medical_conditions !== undefined && patientDetails.medical_conditions !== null) {
      updates.medical_conditions = patientDetails.medical_conditions || null;
    }
    if (patientDetails.emergency_contact_name) {
      updates.emergency_contact_name = String(patientDetails.emergency_contact_name).trim();
    }
    if (patientDetails.emergency_contact_phone) {
      updates.emergency_contact_phone = String(patientDetails.emergency_contact_phone).trim();
    }
    if (patientDetails.address) updates.address = String(patientDetails.address).trim();

    await db('patients').where({ id: existingSelf.id }).update(updates);
    return db('patients').where({ id: existingSelf.id }).first();
  }

  const [newSelf] = await db('patients')
    .insert({
      patient_name: String(patientDetails.patient_name || '').trim() || userAcc?.name || 'Registered Patient',
      user_id: numericUserId,
      created_by: numericUserId,
      date_of_birth: patientDetails.date_of_birth || new Date('2000-01-01'),
      gender: normalizeGender(patientDetails.gender),
      blood_group: normalizeBloodGroup(patientDetails.blood_group),
      allergies: patientDetails.allergies || null,
      medical_conditions: patientDetails.medical_conditions || null,
      emergency_contact_name:
        String(patientDetails.emergency_contact_name || '').trim() || userAcc?.name || 'Self',
      emergency_contact_phone:
        String(patientDetails.emergency_contact_phone || '').trim() || userAcc?.phone_number || '0000000000',
      address:
        String(patientDetails.address || '').trim() ||
        (userAcc?.email ? `Account: ${userAcc.email}` : 'Self Registered'),
      doctor_id: doctor.id,
      hospital_id: Number(hospitalId),
      doctor_name: doctor.doctors_name,
      queue_status: 'waiting',
    })
    .returning('*');

  return newSelf;
}

module.exports = { resolveBookingPatient };
