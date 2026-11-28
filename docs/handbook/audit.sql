-- SetuHaul data audit queries (PostgreSQL, after `npm run db:seed`). Results recorded in 01-problem-discovery.md §4.
-- A1 appointments booked before their shipment was created
SELECT count(*) FROM appointments a JOIN shipments s USING (shipment_id) WHERE a.booked_at < s.created_at;
-- A2 active bookings whose unload time exceeds the slot length
SELECT a.appointment_id, a.shipment_id, s.expected_unload_min, EXTRACT(EPOCH FROM sl.slot_end_ts - sl.slot_start_ts)/60 AS slot_min
FROM appointments a JOIN shipments s USING (shipment_id) JOIN appointment_slots sl USING (slot_id)
WHERE a.appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS')
  AND s.expected_unload_min * 60 > EXTRACT(EPOCH FROM sl.slot_end_ts - sl.slot_start_ts);
-- A3 contacts without email
SELECT contact_id, contact_role FROM facility_contacts WHERE email IS NULL;
-- A4 failed operational messages (not a confirmation)
SELECT operational_message_id, shipment_id, subject FROM operational_messages WHERE delivery_status = 'FAILED';
-- A5 trucks on a dock with no unload end (overrun)
SELECT c.shipment_id, c.actual_dock_id, c.unload_start_ts, s.expected_unload_min FROM facility_checkins c JOIN shipments s USING (shipment_id)
WHERE c.dock_in_ts IS NOT NULL AND c.unload_end_ts IS NULL;
-- A6 duplicate exception reports
SELECT exception_id, dedupe_key FROM driver_exceptions WHERE exception_status = 'DUPLICATE';
-- A7 threads with no linked shipment
SELECT thread_id, driver_id FROM chat_threads WHERE shipment_id IS NULL;
-- A8 confirmed/pending appointments overlapping a breakdown or maintenance
SELECT a.appointment_id, d.dock_code, sl.slot_start_ts, e.event_type
FROM appointments a JOIN appointment_slots sl USING (slot_id) JOIN docks d ON d.dock_id = sl.dock_id
JOIN dock_status_events e ON e.dock_id = sl.dock_id AND e.event_type IN ('BREAKDOWN','MAINTENANCE')
 AND tstzrange(e.event_start_ts, COALESCE(e.event_end_ts, 'infinity')) && tstzrange(sl.slot_start_ts, sl.slot_end_ts)
WHERE a.appointment_status IN ('CONFIRMED','PENDING_CONFIRMATION');
-- A9 active shipments without a current appointment
SELECT shipment_id FROM shipments s WHERE current_status NOT IN ('COMPLETED','CANCELLED')
  AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.shipment_id = s.shipment_id AND a.is_current
                  AND a.appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS'));
-- A10 latest ETA after the appointment start
SELECT shipment_id, effective_eta_ts, slot_start_ts FROM v_inbound_operational_state
WHERE slot_start_ts IS NOT NULL AND effective_eta_ts > slot_start_ts AND current_status NOT IN ('COMPLETED','CANCELLED','IN_DOCK');
-- A11 no-shows
SELECT appointment_id FROM appointments WHERE appointment_status = 'NO_SHOW';
-- A12 threads about cancelled shipments
SELECT t.thread_id, t.shipment_id FROM chat_threads t JOIN shipments s USING (shipment_id) WHERE s.current_status = 'CANCELLED';
-- Integrity invariants (must return zero rows)
SELECT a.reservation_id, b.reservation_id FROM reservations a JOIN reservations b
  ON a.dock_id = b.dock_id AND a.reservation_id < b.reservation_id AND a.during && b.during
 WHERE a.status = 'ACTIVE' AND b.status = 'ACTIVE';
SELECT shipment_id FROM appointments WHERE is_current AND appointment_status IN ('PENDING_CONFIRMATION','CONFIRMED','IN_PROGRESS')
GROUP BY shipment_id HAVING count(*) > 1;
