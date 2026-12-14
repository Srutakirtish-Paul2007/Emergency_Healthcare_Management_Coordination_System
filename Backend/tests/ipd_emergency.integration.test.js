const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const db = require('../connection');
const { initSocket } = require('../socket');
const { generatetoken } = require('../services/auth');
const ambGpsRoutes = require('../routes/amb_gps.routes');
const emeBookRoutes = require('../routes/eme_book.routes');

/**
 * Integration tests for IPD & Emergency module:
 * 1. Bed reservation concurrency (no double-booking via SELECT ... FOR UPDATE)
 * 2. amb_gps location ingestion + Socket.IO emit to booking:${bookingId}
 * 3. Emergency booking -> ARRIVED_HOSPITAL -> IPD admission linked to existing Patient
 */
async function runIntegrationTests() {
  // Build isolated Express + Socket.IO test server
  const app = express();
  app.use(express.json());
  const server = http.createServer(app);
  const io = initSocket(server);
  app.use((req, _res, next) => {
    req.io = io;
    next();
  });
  app.use('/api/amb_gps', ambGpsRoutes);
  app.use('/api/eme_book', emeBookRoutes);

  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Look up existing test accounts from DB
  const patientUser = await db('users').where({ role: 'user' }).first();
  const hospitalUser = await db('users').whereIn('role', ['hospital', 'admin']).first();
  const existingPatient = await db('patients').first();
  const hospital = await db('hospitals').where({ is_active: true }).first();
  const ambulance = await db('ambulances').whereNotNull('driver_id').first() || await db('ambulances').first();
  const driverUser = ambulance?.driver_id
    ? await db('users').where({ id: ambulance.driver_id }).first()
    : await db('users').where({ role: 'driver' }).first();

  assert.ok(patientUser && hospital && ambulance, 'Expected existing seed users, hospital, and ambulance in DB');

  const patientToken = generatetoken({ id: patientUser.id, role: patientUser.role });
  const driverToken = generatetoken({ id: driverUser?.id || hospitalUser.id, role: 'driver' });
  const hospitalToken = generatetoken({ id: hospitalUser?.id || patientUser.id, role: 'hospital' });

  // Snapshot original bed & ambulance state to restore cleanly at end
  const originalIcuBed = await db('beds').where({ hospital_id: hospital.id, bed_type: 'ICU' }).first();
  const originalAmbStatus = ambulance.status;
  const createdBookingIds = [];
  const createdAdmissionIds = [];
  const createdGpsIds = [];

  try {
    // =========================================================================
    // TEST 1: Bed Reservation Concurrency (Strictly 1 succeeds for 1 available bed)
    // =========================================================================
    console.log('\n[TEST 1] Running Bed Reservation Concurrency Test...');
    await db('beds').where({ id: originalIcuBed.id }).update({
      available_count: 1,
      reserved_count: 0,
      status: 'AVAILABLE',
    });

    const concurrentRequests = Array.from({ length: 4 }, (_, idx) =>
      fetch(`${baseUrl}/api/eme_book/book`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${patientToken}`,
        },
        body: JSON.stringify({
          patientId: existingPatient?.id || null,
          patientName: `Concurrency Patient ${idx + 1}`,
          age: 42,
          gender: 'male',
          contactPhone: '9876543210',
          emergencyType: 'Cardiac Emergency',
          symptoms: 'Chest pain',
          pickupAddress: 'Sector 5 Main Rd',
          pickupLat: 23.525,
          pickupLng: 87.318,
          hospitalId: hospital.id,
          bedType: 'ICU',
          ambulanceType: 'ICU',
          requestAmbulance: false,
        }),
      }).then(async (res) => ({ status: res.status, body: await res.json() }))
    );

    const results = await Promise.all(concurrentRequests);
    const successes = results.filter((r) => r.status === 201);
    const conflicts = results.filter((r) => r.status === 409);

    assert.equal(successes.length, 1, `Expected strictly 1 booking to succeed, got ${successes.length}`);
    assert.equal(conflicts.length, 3, `Expected 3 concurrent requests to fail with 409, got ${conflicts.length}`);

    const booking1Id = successes[0].body.booking.id;
    createdBookingIds.push(booking1Id);

    const lockedBedAfter = await db('beds').where({ id: originalIcuBed.id }).first();
    assert.equal(lockedBedAfter.available_count, 0, 'Available count should be 0 after 1 reservation');
    assert.equal(lockedBedAfter.reserved_count, 1, 'Reserved count should be 1');
    console.log('✓ Concurrency test passed: 1 succeeded (201), 3 rejected (409), no double-booking.');

    // =========================================================================
    // TEST 2: amb_gps Location Ingestion + Socket.IO Room Emit + ETA
    // =========================================================================
    console.log('\n[TEST 2] Running amb_gps Ingestion + Socket.IO Emit Test...');
    const { io: Client } = require('../../Frontend/node_modules/socket.io-client');
    const client = Client(baseUrl);

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Socket connect timeout')), 5000);
      client.on('connect', () => {
        clearTimeout(timer);
        client.emit('join_booking', booking1Id);
        setTimeout(resolve, 100);
      });
    });

    // Attach ambulance to booking1 for GPS test
    await db('emergency_bookings').where({ id: booking1Id }).update({ ambulance_id: ambulance.id });

    const socketEventPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Did not receive ambulance_location_updated')), 5000);
      client.on('ambulance_location_updated', (payload) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });

    const gpsRes = await fetch(`${baseUrl}/api/amb_gps/location`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${driverToken}`,
      },
      body: JSON.stringify({
        ambulanceId: ambulance.id,
        bookingId: booking1Id,
        lat: 23.5222,
        lng: 87.3144,
        speed: 45,
        heading: 120,
      }),
    });

    assert.equal(gpsRes.status, 201, 'GPS location post should return 201');
    const gpsJson = await gpsRes.json();
    createdGpsIds.push(gpsJson.location.id);

    const socketPayload = await socketEventPromise;
    assert.equal(socketPayload.bookingId, booking1Id);
    assert.equal(socketPayload.ambulanceId, ambulance.id);
    assert.equal(Number(socketPayload.lat), 23.5222);

    const etaRes = await fetch(`${baseUrl}/api/amb_gps/eta/${booking1Id}`, {
      headers: { Authorization: `Bearer ${patientToken}` },
    });
    assert.equal(etaRes.status, 200);
    const etaJson = await etaRes.json();
    assert.ok(etaJson.etaMinutes >= 1, 'ETA minutes should be computed');

    client.disconnect();
    console.log('✓ amb_gps ingestion, Socket.IO room emit, and ETA calculation passed.');

    // =========================================================================
    // TEST 3: Booking -> ARRIVED_HOSPITAL -> Admit -> IPD Admission with Existing Patient
    // =========================================================================
    console.log('\n[TEST 3] Running Booking -> Admit -> IPD Admission Flow Test...');
    const arriveRes = await fetch(`${baseUrl}/api/eme_book/bookings/${booking1Id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${hospitalToken}`,
      },
      body: JSON.stringify({ status: 'ARRIVED_HOSPITAL' }),
    });
    assert.equal(arriveRes.status, 200);

    const admitRes = await fetch(`${baseUrl}/api/eme_book/bookings/${booking1Id}/admit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${hospitalToken}`,
      },
      body: JSON.stringify({ notes: 'Integration test admission' }),
    });
    assert.equal(admitRes.status, 201, 'Admit endpoint should return 201');
    const admitJson = await admitRes.json();
    createdAdmissionIds.push(admitJson.admission.id);

    assert.equal(admitJson.booking.status, 'ADMITTED', 'Booking status should transition to ADMITTED');
    assert.equal(admitJson.admission.patient_id, existingPatient.id, 'IPD admission must reuse existing Patient ID');
    assert.equal(admitJson.bed.reserved_count, 0, 'Reserved bed count should move to 0');
    assert.equal(admitJson.bed.occupied_count, originalIcuBed.occupied_count + 1, 'Occupied count should increment by 1');

    console.log('✓ Booking -> IPD admission flow passed with existing Patient record.');
    console.log('\nALL INTEGRATION TESTS PASSED!\n');
  } finally {
    // Clean up test records and restore exact original DB state
    if (createdAdmissionIds.length > 0) {
      await db('ipd_admissions').whereIn('id', createdAdmissionIds).del();
    }
    if (createdGpsIds.length > 0) {
      await db('gps_locations').whereIn('id', createdGpsIds).del();
    }
    if (createdBookingIds.length > 0) {
      await db('bed_reservations').whereIn('booking_id', createdBookingIds).del();
      await db('emergency_bookings').whereIn('id', createdBookingIds).del();
    }
    if (originalIcuBed) {
      await db('beds').where({ id: originalIcuBed.id }).update({
        available_count: originalIcuBed.available_count,
        reserved_count: originalIcuBed.reserved_count,
        occupied_count: originalIcuBed.occupied_count,
        status: originalIcuBed.status,
      });
    }
    if (ambulance) {
      await db('ambulances').where({ id: ambulance.id }).update({ status: originalAmbStatus });
    }
    if (existingPatient) {
      await db('patients').where({ id: existingPatient.id }).update({ hospital_id: existingPatient.hospital_id });
    }
    await new Promise((resolve) => server.close(resolve));
    await db.destroy();
  }
}

runIntegrationTests().catch(async (err) => {
  console.error('Integration test failed:', err);
  await db.destroy().catch(() => {});
  process.exit(1);
});
