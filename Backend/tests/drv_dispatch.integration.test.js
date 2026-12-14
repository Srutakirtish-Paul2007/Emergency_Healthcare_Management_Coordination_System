const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const db = require('../connection');
const { initSocket } = require('../socket');
const { generatetoken } = require('../services/auth');
const ambGpsRoutes = require('../routes/amb_gps.routes');
const emeBookRoutes = require('../routes/eme_book.routes');
const drvDispatchRoutes = require('../routes/drv_dispatch.routes');
const { runDispatchMaintenanceTick } = require('../jobs/dispatchScheduler');

/**
 * Integration tests for Rapido-style Driver Dispatch System:
 * 1. Driver registration -> PENDING -> VERIFIED -> ONLINE flow
 * 2. Offer dispatch: booking created -> nearest drivers offered
 * 3. Concurrent accept: two drivers accept simultaneously -> 1 wins (200), 1 gets 409
 * 4. Decline -> auto-reassignment to next driver
 * 5. Timeout -> offer expired -> auto-reassignment runs
 * 6. Stale driver heartbeat > 60s -> auto OFFLINE -> excluded from dispatch
 * 7. GPS ingestion rejected (403) when driver/ambulance is not assigned to booking
 * 8. Full happy path: book -> driver accepts -> dispatch:assigned + live GPS -> arrive -> IPD admit
 */
async function runDriverDispatchTests() {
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
  app.use('/api/drv_dispatch', drvDispatchRoutes);

  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const patientUser = await db('users').where({ role: 'user' }).first();
  const adminUser = await db('users').where({ role: 'admin' }).first();
  const hospitalUser = await db('users').where({ role: 'hospital' }).first();
  const hospital = await db('hospitals').where({ is_active: true }).first();
  const existingPatient = await db('patients').first();
  const icuBed = await db('beds').where({ hospital_id: hospital.id, bed_type: 'ICU' }).first();

  const patientToken = generatetoken({ id: patientUser.id, role: patientUser.role });
  const adminToken = generatetoken({ id: adminUser.id, role: 'admin' });
  const hospitalToken = generatetoken({ id: hospitalUser?.id || adminUser.id, role: 'hospital' });

  // Create 3 isolated test driver user accounts so existing DB users remain untouched
  const ts = Date.now();
  const testDrivers = [];
  const createdAmbIds = [];
  const createdBookingIds = [];
  const createdAdmissionIds = [];
  const createdGpsIds = [];

  try {
    for (let i = 1; i <= 3; i++) {
      const [u] = await db('users')
        .insert({
          name: `Test Dispatch Driver ${i}`,
          email: `test.drv.${i}.${ts}@carebridge.test`,
          phone_number: `${9100000000 + (ts % 100000) + i}`,
          password_hash: 'hash_placeholder',
          role: 'driver',
          is_active: true,
        })
        .returning('*');
      testDrivers.push({
        user: u,
        token: generatetoken({ id: u.id, role: 'driver' }),
        profileId: null,
        ambulanceId: null,
      });
    }

    // Override maxOffers=2 for deterministic multi-wave reassignment testing across 3 drivers
    process.env.DISPATCH_MAX_OFFERS = '2';
    process.env.OFFER_TTL_SECONDS = '30';
    process.env.HEARTBEAT_STALE_SECONDS = '60';

    // =========================================================================
    // TEST 1: Driver registration -> PENDING -> VERIFIED -> ONLINE flow
    // =========================================================================
    console.log('\n[TEST 1] Driver registration -> PENDING -> VERIFIED -> ONLINE...');
    for (let idx = 0; idx < testDrivers.length; idx++) {
      const td = testDrivers[idx];
      const regRes = await fetch(`${baseUrl}/api/drv_dispatch/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${td.token}` },
        body: JSON.stringify({
          license_number: `LIC-${ts}-${idx + 1}`,
          license_expiry: '2030-12-31',
          vehicle_type: 'ICU',
          vehicle_reg_number: `WB99TD${idx + 1}${String(ts).slice(-4)}`,
          documents: [{ doc_type: 'LICENSE', file_url: `https://docs.test/lic-${idx + 1}.pdf` }],
        }),
      });
      assert.equal(regRes.status, 201, 'Driver register should succeed');
      const regJson = await regRes.json();
      assert.equal(regJson.profile.verification_status, 'PENDING');
      td.profileId = regJson.profile.id;

      // Verify PENDING driver cannot go ONLINE
      const onlineBeforeVerify = await fetch(`${baseUrl}/api/drv_dispatch/availability`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${td.token}` },
        body: JSON.stringify({ isOnline: true, lat: 23.5204, lng: 87.3119 }),
      });
      assert.equal(onlineBeforeVerify.status, 403, 'Unverified driver must not go online');

      // Admin verifies driver
      const verifyRes = await fetch(`${baseUrl}/api/drv_dispatch/admin/${td.profileId}/verify`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ status: 'VERIFIED', hospital_id: hospital.id }),
      });
      assert.equal(verifyRes.status, 200);
      const verifyJson = await verifyRes.json();
      assert.equal(verifyJson.profile.verification_status, 'VERIFIED');
      assert.ok(verifyJson.profile.ambulance_id, 'Verified driver should have linked ambulance_id');
      td.ambulanceId = verifyJson.profile.ambulance_id;
      createdAmbIds.push(td.ambulanceId);
    }

    // Bring Driver 1 & Driver 2 ONLINE near pickup (23.5204, 87.3119), Driver 3 slightly further away
    const coords = [
      { lat: 23.5208, lng: 87.3122 },
      { lat: 23.5215, lng: 87.3130 },
      { lat: 23.5400, lng: 87.3300 },
    ];
    for (let idx = 0; idx < 3; idx++) {
      const availRes = await fetch(`${baseUrl}/api/drv_dispatch/availability`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${testDrivers[idx].token}` },
        body: JSON.stringify({ isOnline: true, ...coords[idx] }),
      });
      assert.equal(availRes.status, 200);
    }
    console.log('✓ Test 1 passed.');

    // =========================================================================
    // TEST 2 & TEST 3: Booking creates offers -> Concurrent Accept (1 wins, 1 gets 409)
    // =========================================================================
    console.log('\n[TEST 2 & 3] Offer dispatch & Concurrent Accept...');
    const book1Res = await fetch(`${baseUrl}/api/eme_book/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${patientToken}` },
      body: JSON.stringify({
        patientId: existingPatient.id,
        patientName: 'Dispatch Test Patient 1',
        age: 50,
        gender: 'male',
        contactPhone: '9876543210',
        emergencyType: 'Cardiac Emergency',
        symptoms: 'Acute angina',
        pickupAddress: 'City Centre Sector 5',
        pickupLat: 23.5205,
        pickupLng: 87.3120,
        hospitalId: hospital.id,
        bedType: 'ICU',
        ambulanceType: 'ICU',
      }),
    });
    assert.equal(book1Res.status, 201);
    const book1Json = await book1Res.json();
    const booking1Id = book1Json.booking.id;
    createdBookingIds.push(booking1Id);

    const d1Offers = await (await fetch(`${baseUrl}/api/drv_dispatch/offers`, { headers: { Authorization: `Bearer ${testDrivers[0].token}` } })).json();
    const d2Offers = await (await fetch(`${baseUrl}/api/drv_dispatch/offers`, { headers: { Authorization: `Bearer ${testDrivers[1].token}` } })).json();
    assert.ok(d1Offers.offers.some((o) => o.booking_id === booking1Id), 'Nearest driver 1 should receive offer');
    assert.ok(d2Offers.offers.some((o) => o.booking_id === booking1Id), 'Driver 2 should receive offer');

    const offer1 = d1Offers.offers.find((o) => o.booking_id === booking1Id);
    const offer2 = d2Offers.offers.find((o) => o.booking_id === booking1Id);

    // Simultaneous accept
    const [acc1, acc2] = await Promise.all([
      fetch(`${baseUrl}/api/drv_dispatch/offers/${offer1.id}/accept`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${testDrivers[0].token}` },
      }).then(async (r) => ({ status: r.status, body: await r.json() })),
      fetch(`${baseUrl}/api/drv_dispatch/offers/${offer2.id}/accept`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${testDrivers[1].token}` },
      }).then(async (r) => ({ status: r.status, body: await r.json() })),
    ]);

    const wins = [acc1, acc2].filter((r) => r.status === 200);
    const losses = [acc1, acc2].filter((r) => r.status === 409);
    assert.equal(wins.length, 1, 'Exactly one driver must win concurrent accept');
    assert.equal(losses.length, 1, 'Losing driver must receive 409 Conflict');
    const winnerIdx = acc1.status === 200 ? 0 : 1;
    const loserIdx = winnerIdx === 0 ? 1 : 0;
    console.log('✓ Test 2 & 3 passed: 1 won (200), 1 got 409 Conflict.');

    // =========================================================================
    // TEST 7 (Early check on booking1): Unassigned driver GPS rejected with 403
    // =========================================================================
    console.log('\n[TEST 7] Unassigned driver GPS rejected with 403...');
    const spoofRes = await fetch(`${baseUrl}/api/amb_gps/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${testDrivers[loserIdx].token}` },
      body: JSON.stringify({
        ambulanceId: testDrivers[winnerIdx].ambulanceId,
        bookingId: booking1Id,
        lat: 23.521,
        lng: 87.313,
      }),
    });
    assert.equal(spoofRes.status, 403, 'Driver not owning ambulance must be rejected with 403');

    const wrongAmbRes = await fetch(`${baseUrl}/api/amb_gps/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${testDrivers[loserIdx].token}` },
      body: JSON.stringify({
        ambulanceId: testDrivers[loserIdx].ambulanceId,
        bookingId: booking1Id,
        lat: 23.521,
        lng: 87.313,
      }),
    });
    assert.equal(wrongAmbRes.status, 403, 'Ambulance not assigned to booking must be rejected with 403');
    console.log('✓ Test 7 passed.');

    // Complete booking1 so winner driver returns ONLINE for subsequent tests
    await fetch(`${baseUrl}/api/drv_dispatch/trips/${booking1Id}/arrived-hospital`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${testDrivers[winnerIdx].token}` },
      body: JSON.stringify({ complete: true }),
    });

    // =========================================================================
    // TEST 4: Decline -> auto-reassignment to next driver
    // =========================================================================
    console.log('\n[TEST 4] Decline -> auto-reassignment...');
    const book2Res = await fetch(`${baseUrl}/api/eme_book/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${patientToken}` },
      body: JSON.stringify({
        patientId: existingPatient.id,
        patientName: 'Decline Reassign Patient',
        contactPhone: '9876543211',
        emergencyType: 'Trauma',
        pickupAddress: 'Sector 5 Main Rd',
        pickupLat: 23.5205,
        pickupLng: 87.3120,
        hospitalId: hospital.id,
        bedType: 'ICU',
      }),
    });
    assert.equal(book2Res.status, 201);
    const booking2Id = (await book2Res.json()).booking.id;
    createdBookingIds.push(booking2Id);

    // Both driver 1 and driver 2 decline -> should trigger reassignment to driver 3!
    const d1Off2 = (await (await fetch(`${baseUrl}/api/drv_dispatch/offers`, { headers: { Authorization: `Bearer ${testDrivers[0].token}` } })).json()).offers.find((o) => o.booking_id === booking2Id);
    const d2Off2 = (await (await fetch(`${baseUrl}/api/drv_dispatch/offers`, { headers: { Authorization: `Bearer ${testDrivers[1].token}` } })).json()).offers.find((o) => o.booking_id === booking2Id);
    assert.ok(d1Off2 && d2Off2);

    const dec1 = await (await fetch(`${baseUrl}/api/drv_dispatch/offers/${d1Off2.id}/decline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${testDrivers[0].token}` },
      body: JSON.stringify({ reason: 'Refueling' }),
    })).json();
    assert.equal(dec1.reassigned, false, 'Still 1 pending offer remains');

    const dec2 = await (await fetch(`${baseUrl}/api/drv_dispatch/offers/${d2Off2.id}/decline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${testDrivers[1].token}` },
      body: JSON.stringify({ reason: 'Busy' }),
    })).json();
    assert.equal(dec2.reassigned, true, 'All offers declined -> should reassign to Driver 3');

    const d3Off2 = (await (await fetch(`${baseUrl}/api/drv_dispatch/offers`, { headers: { Authorization: `Bearer ${testDrivers[2].token}` } })).json()).offers;
    assert.ok(d3Off2.some((o) => o.booking_id === booking2Id), 'Driver 3 should receive reassigned offer');
    console.log('✓ Test 4 passed.');

    // =========================================================================
    // TEST 5: Timeout -> offer expired -> scheduler auto-reassignment runs
    // =========================================================================
    console.log('\n[TEST 5] Timeout -> offer expired -> scheduler reassignment...');
    // Create booking3 offered to Driver 1 & 2, expire their offers manually in DB, run scheduler tick -> Driver 3 gets offered
    const book3Res = await fetch(`${baseUrl}/api/eme_book/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${patientToken}` },
      body: JSON.stringify({
        patientId: existingPatient.id,
        patientName: 'Timeout Test Patient',
        contactPhone: '9876543212',
        emergencyType: 'Stroke',
        pickupAddress: 'Durgapur City Centre',
        pickupLat: 23.5205,
        pickupLng: 87.3120,
        hospitalId: hospital.id,
        bedType: 'ICU',
      }),
    });
    assert.equal(book3Res.status, 201);
    const booking3Id = (await book3Res.json()).booking.id;
    createdBookingIds.push(booking3Id);

    await db('dispatch_offers')
      .where({ booking_id: booking3Id, status: 'PENDING' })
      .update({ expires_at: new Date(Date.now() - 5000) });

    await runDispatchMaintenanceTick();

    const expiredCheck = await db('dispatch_offers').where({ booking_id: booking3Id, status: 'EXPIRED' });
    assert.equal(expiredCheck.length, 2, 'Both timed-out offers should be marked EXPIRED');
    const newOffers3 = await db('dispatch_offers').where({ booking_id: booking3Id, status: 'PENDING' });
    assert.equal(newOffers3.length, 1, 'Driver 3 should receive reassigned offer after timeout');
    assert.equal(newOffers3[0].driver_profile_id, testDrivers[2].profileId);
    console.log('✓ Test 5 passed.');

    // =========================================================================
    // TEST 6: Stale driver heartbeat > 60s -> auto OFFLINE -> excluded from dispatch
    // =========================================================================
    console.log('\n[TEST 6] Stale driver heartbeat > 60s -> auto OFFLINE...');
    await db('driver_availability')
      .where({ driver_profile_id: testDrivers[0].profileId })
      .update({ last_seen_at: new Date(Date.now() - 90 * 1000) });

    await runDispatchMaintenanceTick();

    const staleAvail = await db('driver_availability')
      .where({ driver_profile_id: testDrivers[0].profileId })
      .first();
    assert.equal(staleAvail.is_online, false, 'Stale driver must be auto-marked offline');
    assert.equal(staleAvail.status, 'OFFLINE');
    console.log('✓ Test 6 passed.');

    // =========================================================================
    // TEST 8: Full Happy Path (Socket dispatch:assigned + amb_gps + IPD Admit)
    // =========================================================================
    console.log('\n[TEST 8] Full happy path: book -> accept -> Socket dispatch:assigned + GPS -> arrive -> IPD admit...');
    // Ensure Driver 2 is online with fresh heartbeat
    await fetch(`${baseUrl}/api/drv_dispatch/availability`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${testDrivers[1].token}` },
      body: JSON.stringify({ isOnline: true, lat: 23.5208, lng: 87.3122 }),
    });

    const book4Res = await fetch(`${baseUrl}/api/eme_book/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${patientToken}` },
      body: JSON.stringify({
        patientId: existingPatient.id,
        patientName: 'Happy Path Patient',
        age: 34,
        gender: 'female',
        contactPhone: '9876543219',
        emergencyType: 'Respiratory Distress',
        pickupAddress: 'Sector 5 Park',
        pickupLat: 23.5205,
        pickupLng: 87.3120,
        hospitalId: hospital.id,
        bedType: 'ICU',
      }),
    });
    assert.equal(book4Res.status, 201);
    const booking4Id = (await book4Res.json()).booking.id;
    createdBookingIds.push(booking4Id);

    const { io: Client } = require('../../Frontend/node_modules/socket.io-client');
    const patientSocket = Client(baseUrl);
    await new Promise((resolve) => {
      patientSocket.on('connect', () => {
        patientSocket.emit('join_booking', booking4Id);
        setTimeout(resolve, 100);
      });
    });

    const assignedEventPromise = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Timeout waiting for dispatch:assigned')), 5000);
      patientSocket.on('dispatch:assigned', (payload) => {
        clearTimeout(t);
        resolve(payload);
      });
    });

    const gpsEventPromise = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Timeout waiting for ambulance_location_updated')), 5000);
      patientSocket.on('ambulance_location_updated', (payload) => {
        clearTimeout(t);
        resolve(payload);
      });
    });

    const d2Off4 = (await (await fetch(`${baseUrl}/api/drv_dispatch/offers`, { headers: { Authorization: `Bearer ${testDrivers[1].token}` } })).json()).offers.find((o) => o.booking_id === booking4Id);
    assert.ok(d2Off4, 'Online Driver 2 should receive offer for booking 4');

    const acc4 = await fetch(`${baseUrl}/api/drv_dispatch/offers/${d2Off4.id}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${testDrivers[1].token}` },
    });
    assert.equal(acc4.status, 200);

    const assignedEvt = await assignedEventPromise;
    assert.equal(assignedEvt.bookingId, booking4Id);
    assert.equal(assignedEvt.assignedDriver.userId, testDrivers[1].user.id);

    // Driver starts GPS & sends location ping
    await fetch(`${baseUrl}/api/drv_dispatch/trips/${booking4Id}/start-gps`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${testDrivers[1].token}` },
    });

    const gpsPostRes = await fetch(`${baseUrl}/api/amb_gps/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${testDrivers[1].token}` },
      body: JSON.stringify({
        ambulanceId: testDrivers[1].ambulanceId,
        bookingId: booking4Id,
        lat: 23.5206,
        lng: 87.3121,
        speed: 40,
        heading: 90,
      }),
    });
    assert.equal(gpsPostRes.status, 201);
    const gpsPostJson = await gpsPostRes.json();
    createdGpsIds.push(gpsPostJson.location.id);

    const gpsEvt = await gpsEventPromise;
    assert.equal(gpsEvt.bookingId, booking4Id);
    patientSocket.disconnect();

    // Driver arrives at hospital -> Hospital IPD Desk admits patient
    await fetch(`${baseUrl}/api/drv_dispatch/trips/${booking4Id}/arrived-hospital`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${testDrivers[1].token}` },
      body: JSON.stringify({}),
    });

    const admitRes = await fetch(`${baseUrl}/api/eme_book/bookings/${booking4Id}/admit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hospitalToken}` },
      body: JSON.stringify({ notes: 'Happy path IPD admission' }),
    });
    assert.equal(admitRes.status, 201);
    const admitJson = await admitRes.json();
    createdAdmissionIds.push(admitJson.admission.id);
    assert.equal(admitJson.booking.status, 'ADMITTED');
    assert.equal(admitJson.admission.patient_id, existingPatient.id);

    console.log('✓ Test 8 passed: Full Rapido-style dispatch -> GPS -> IPD flow succeeded!');
    console.log('\nALL 8 DRIVER DISPATCH INTEGRATION TESTS PASSED!\n');
  } finally {
    // Restore original DB state cleanly
    if (createdAdmissionIds.length > 0) {
      await db('ipd_admissions').whereIn('id', createdAdmissionIds).del();
    }
    if (createdGpsIds.length > 0) {
      await db('gps_locations').whereIn('id', createdGpsIds).del();
    }
    if (createdBookingIds.length > 0) {
      await db('dispatch_offers').whereIn('booking_id', createdBookingIds).del();
      await db('bed_reservations').whereIn('booking_id', createdBookingIds).del();
      await db('emergency_bookings').whereIn('id', createdBookingIds).del();
    }
    for (const td of testDrivers) {
      if (td.profileId) {
        await db('driver_documents').where({ driver_profile_id: td.profileId }).del();
        await db('driver_availability').where({ driver_profile_id: td.profileId }).del();
        await db('driver_profiles').where({ id: td.profileId }).del();
      }
      await db('users').where({ id: td.user.id }).del();
    }
    if (createdAmbIds.length > 0) {
      await db('gps_locations').whereIn('ambulance_id', createdAmbIds).del();
      await db('ambulances').whereIn('id', createdAmbIds).del();
    }
    if (icuBed) {
      await db('beds').where({ id: icuBed.id }).update({
        available_count: icuBed.available_count,
        reserved_count: icuBed.reserved_count,
        occupied_count: icuBed.occupied_count,
        status: icuBed.status,
      });
    }
    if (existingPatient) {
      await db('patients').where({ id: existingPatient.id }).update({ hospital_id: existingPatient.hospital_id });
    }
    await new Promise((resolve) => server.close(resolve));
    await db.destroy();
  }
}

runDriverDispatchTests().catch(async (err) => {
  console.error('Driver dispatch integration test failed:', err);
  await db.destroy().catch(() => {});
  process.exit(1);
});
