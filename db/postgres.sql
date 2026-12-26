CREATE TABLE IF NOT EXISTS centers (id BIGSERIAL PRIMARY KEY, code TEXT UNIQUE, name TEXT NOT NULL UNIQUE, governorate TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS stations (id BIGSERIAL PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, governorate TEXT NOT NULL, center_id BIGINT REFERENCES centers(id), active INTEGER NOT NULL DEFAULT 1);
ALTER TABLE stations ADD COLUMN IF NOT EXISTS center_id BIGINT REFERENCES centers(id);
CREATE TABLE IF NOT EXISTS vehicles (id BIGSERIAL PRIMARY KEY, plate_number TEXT NOT NULL UNIQUE, station_id BIGINT REFERENCES stations(id), manufacturer TEXT, model TEXT, production_year INTEGER, fuel_type TEXT, ambulance_type TEXT, active INTEGER NOT NULL DEFAULT 1, service_status TEXT NOT NULL DEFAULT 'active', out_of_service_reason TEXT, work_location TEXT, fleet_source_row INTEGER);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS chassis_number TEXT;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS mileage_km DOUBLE PRECISION;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS usage_status TEXT;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS center_id BIGINT REFERENCES centers(id);
CREATE TABLE IF NOT EXISTS staff (id BIGSERIAL PRIMARY KEY, full_name TEXT NOT NULL, station_id BIGINT REFERENCES stations(id), qualification TEXT, cadre_type TEXT NOT NULL DEFAULT 'كادر', job_title TEXT, detail TEXT, active INTEGER NOT NULL DEFAULT 1);
ALTER TABLE staff ADD COLUMN IF NOT EXISTS center_id BIGINT REFERENCES centers(id);
ALTER TABLE staff ADD COLUMN IF NOT EXISTS employment_status TEXT NOT NULL DEFAULT 'on_duty';
CREATE TABLE IF NOT EXISTS deleted_staff_records (
  normalized_name TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  deleted_by TEXT,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Vehicles belong to centers. Preserve legacy station links only for historical
-- compatibility and seed the new ownership field from the station's center.
UPDATE vehicles v SET center_id=s.center_id
FROM stations s WHERE v.center_id IS NULL AND v.station_id=s.id;
CREATE INDEX IF NOT EXISTS idx_vehicles_center_id ON vehicles(center_id);
CREATE INDEX IF NOT EXISTS idx_staff_employment_status ON staff(employment_status);
CREATE TABLE IF NOT EXISTS user_profiles (id BIGSERIAL PRIMARY KEY, external_user_id TEXT UNIQUE, username TEXT, email TEXT, full_name TEXT, password_hash TEXT, role TEXT NOT NULL DEFAULT 'viewer', permissions TEXT NOT NULL DEFAULT '[]', station TEXT, active INTEGER NOT NULL DEFAULT 1, last_login_at TIMESTAMPTZ);
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS password_hash TEXT;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS permissions TEXT NOT NULL DEFAULT '[]';
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
ALTER TABLE user_profiles ALTER COLUMN external_user_id DROP NOT NULL;
CREATE TABLE IF NOT EXISTS auth_sessions (id TEXT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE, expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, last_seen_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS incidents (
 id BIGSERIAL PRIMARY KEY, incident_number TEXT NOT NULL UNIQUE, incident_code TEXT, beneficiary_name TEXT, gender TEXT NOT NULL, contact TEXT, age INTEGER, urgency TEXT NOT NULL, category TEXT NOT NULL, case_type TEXT NOT NULL,
 pickup_type TEXT, pickup_location TEXT, pickup_governorate TEXT NOT NULL, pickup_municipality TEXT, pickup_neighborhood TEXT, dropoff_type TEXT, dropoff_location TEXT, shift TEXT NOT NULL, station TEXT NOT NULL,
 vehicle TEXT, vehicle_id BIGINT REFERENCES vehicles(id), km_start DOUBLE PRECISION, km_end DOUBLE PRECISION, distance_km DOUBLE PRECISION NOT NULL DEFAULT 0, call_date TEXT NOT NULL, call_time TEXT NOT NULL,
 dispatch_date TEXT, dispatch_time TEXT, on_scene_date TEXT, arrival_time TEXT, hospital_date TEXT, hospital_time TEXT, available_date TEXT, clear_time TEXT, response_minutes INTEGER NOT NULL DEFAULT 0, service_minutes INTEGER NOT NULL DEFAULT 0,
 crew TEXT, dispatcher_primary TEXT, dispatcher_secondary TEXT, emt_driver TEXT, emt_lead TEXT, emt_assist TEXT, interventions TEXT, chief_complaint TEXT,
 cancelled INTEGER NOT NULL DEFAULT 0, patient_deceased INTEGER NOT NULL DEFAULT 0, conflict_related INTEGER NOT NULL DEFAULT 0, oxygen INTEGER NOT NULL DEFAULT 0, bvm INTEGER NOT NULL DEFAULT 0, airway INTEGER NOT NULL DEFAULT 0,
 cpr INTEGER NOT NULL DEFAULT 0, aed INTEGER NOT NULL DEFAULT 0, drugs INTEGER NOT NULL DEFAULT 0, wound_care INTEGER NOT NULL DEFAULT 0, tourniquet INTEGER NOT NULL DEFAULT 0, immobilization INTEGER NOT NULL DEFAULT 0,
 cervical_collar INTEGER NOT NULL DEFAULT 0, glucose_check INTEGER NOT NULL DEFAULT 0, splinting INTEGER NOT NULL DEFAULT 0, delivery INTEGER NOT NULL DEFAULT 0,
 source_import_key TEXT UNIQUE, source_incident_number TEXT, source_incident_code TEXT, import_batch TEXT, data_quality_status TEXT NOT NULL DEFAULT 'ok', data_quality_notes TEXT,
 fuel_liters DOUBLE PRECISION NOT NULL DEFAULT 0, notes TEXT, incident_status TEXT NOT NULL DEFAULT 'completed', return_time TEXT, return_location TEXT, entry_time TEXT, approval_status TEXT NOT NULL DEFAULT 'approved', approved_by TEXT, approved_at TIMESTAMPTZ, rejection_reason TEXT, created_by TEXT, created_by_user_id BIGINT REFERENCES user_profiles(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Upgrade databases created by earlier EMS releases without deleting data.
-- CREATE TABLE IF NOT EXISTS does not add newly introduced columns.
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS incident_code TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS incident_status TEXT NOT NULL DEFAULT 'completed';
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS coordination_type TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS coordination_agency TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS companion_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS return_time TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS return_location TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS entry_time TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS created_by_user_id BIGINT REFERENCES user_profiles(id);
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS incident_group_code TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS beneficiary_sequence INTEGER NOT NULL DEFAULT 1;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS emergency_event_type TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS emergency_event_notes TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS followup_incident_code TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS maintenance_request_id BIGINT;
CREATE SEQUENCE IF NOT EXISTS incident_code_seq START WITH 1 INCREMENT BY 1;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS beneficiary_name TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS response_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS service_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS source_import_key TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS source_incident_number TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS source_incident_code TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS import_batch TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS data_quality_status TEXT NOT NULL DEFAULT 'ok';
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS data_quality_notes TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved';
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS approved_by TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE incidents duplicate SET source_import_key=NULL
WHERE source_import_key IS NOT NULL AND EXISTS (
  SELECT 1 FROM incidents original WHERE original.source_import_key=duplicate.source_import_key AND original.id<duplicate.id
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_incidents_source_import_key ON incidents(source_import_key) WHERE source_import_key IS NOT NULL;
UPDATE incidents duplicate SET incident_code=NULL
WHERE incident_code IS NOT NULL AND trim(incident_code)<>'' AND EXISTS (
  SELECT 1 FROM incidents original WHERE original.incident_code=duplicate.incident_code AND original.id<duplicate.id
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_incidents_incident_code ON incidents(incident_code) WHERE incident_code IS NOT NULL AND trim(incident_code)<>'';
UPDATE incidents SET incident_status=CASE WHEN cancelled=1 THEN 'cancelled_after_dispatch' ELSE 'completed' END
WHERE incident_status IS NULL OR trim(incident_status)='';
CREATE INDEX IF NOT EXISTS idx_incidents_call_date_time ON incidents(call_date DESC, call_time DESC);
CREATE INDEX IF NOT EXISTS idx_incidents_approved_call_date ON incidents(call_date DESC) WHERE approval_status='approved';
CREATE INDEX IF NOT EXISTS idx_incidents_governorate_category_date ON incidents(pickup_governorate, category, call_date DESC);
CREATE INDEX IF NOT EXISTS idx_incidents_station_date ON incidents(station, call_date DESC);
CREATE INDEX IF NOT EXISTS idx_incidents_group_code ON incidents(incident_group_code) WHERE incident_group_code IS NOT NULL;
CREATE TABLE IF NOT EXISTS operational_assignments (id BIGSERIAL PRIMARY KEY, work_date TEXT NOT NULL, staff_id BIGINT NOT NULL REFERENCES staff(id), station_id BIGINT NOT NULL REFERENCES stations(id), shift TEXT NOT NULL, duty_type TEXT NOT NULL DEFAULT 'دوام مركز', vehicle_id BIGINT REFERENCES vehicles(id), work_location TEXT, attendance_status TEXT NOT NULL DEFAULT 'حاضر', notes TEXT, created_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS coordinations (id BIGSERIAL PRIMARY KEY, source_key TEXT UNIQUE, sequence_number INTEGER, coordination_date TEXT NOT NULL, coordinating_agency TEXT NOT NULL, vehicle_count INTEGER NOT NULL DEFAULT 0, coordination_type TEXT NOT NULL, result_description TEXT, ambulance_patients INTEGER NOT NULL DEFAULT 0, ambulance_companions INTEGER NOT NULL DEFAULT 0, bus_patients INTEGER NOT NULL DEFAULT 0, coordination_status TEXT NOT NULL DEFAULT 'نجح', participating_vehicles TEXT, notes_patients INTEGER NOT NULL DEFAULT 0, notes_companions INTEGER NOT NULL DEFAULT 0, notes_total INTEGER NOT NULL DEFAULT 0, notes TEXT, created_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);
ALTER TABLE coordinations ADD COLUMN IF NOT EXISTS request_description TEXT;
ALTER TABLE coordinations ADD COLUMN IF NOT EXISTS destination TEXT;
ALTER TABLE coordinations ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE coordinations ADD COLUMN IF NOT EXISTS coordinates TEXT;
ALTER TABLE coordinations ADD COLUMN IF NOT EXISTS failure_reason TEXT;
ALTER TABLE coordinations ADD COLUMN IF NOT EXISTS violation TEXT;
CREATE TABLE IF NOT EXISTS trainings (id BIGSERIAL PRIMARY KEY, training_type TEXT NOT NULL, training_name TEXT NOT NULL, training_date TEXT NOT NULL, training_agency TEXT, funder TEXT, trainer_name TEXT, trainee_count INTEGER NOT NULL DEFAULT 0, location TEXT, training_days INTEGER NOT NULL DEFAULT 0, training_hours INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);
-- Nullable counts distinguish historic total-only trainings from a recorded zero.
ALTER TABLE trainings ADD COLUMN IF NOT EXISTS male_trainee_count INTEGER;
ALTER TABLE trainings ADD COLUMN IF NOT EXISTS female_trainee_count INTEGER;
CREATE TABLE IF NOT EXISTS training_attendees (id BIGSERIAL PRIMARY KEY, training_id BIGINT NOT NULL REFERENCES trainings(id) ON DELETE CASCADE, staff_id BIGINT NOT NULL REFERENCES staff(id), attended INTEGER NOT NULL DEFAULT 0, UNIQUE(training_id, staff_id));
CREATE INDEX IF NOT EXISTS idx_trainings_date ON trainings(training_date DESC);
CREATE INDEX IF NOT EXISTS idx_training_attendees_training ON training_attendees(training_id);
CREATE TABLE IF NOT EXISTS training_attendance (id BIGSERIAL PRIMARY KEY, training_id BIGINT NOT NULL REFERENCES trainings(id) ON DELETE CASCADE, staff_id BIGINT NOT NULL REFERENCES staff(id), training_day INTEGER NOT NULL, attended INTEGER NOT NULL DEFAULT 0, UNIQUE(training_id, staff_id, training_day));
CREATE INDEX IF NOT EXISTS idx_training_attendance_training ON training_attendance(training_id);
CREATE TABLE IF NOT EXISTS fuel_fillings (id BIGSERIAL PRIMARY KEY, vehicle_id BIGINT NOT NULL REFERENCES vehicles(id), incident_id BIGINT REFERENCES incidents(id), filled_at TEXT NOT NULL, liters DOUBLE PRECISION NOT NULL, fuel_type TEXT NOT NULL, odometer_km DOUBLE PRECISION, driver_staff_id BIGINT REFERENCES staff(id), driver_name TEXT, filled_by_staff_id BIGINT REFERENCES staff(id), filled_by_name TEXT NOT NULL, source_name TEXT, voucher_number TEXT, notes TEXT, created_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS vehicle_movements (id BIGSERIAL PRIMARY KEY, vehicle_id BIGINT NOT NULL REFERENCES vehicles(id), incident_id BIGINT REFERENCES incidents(id), driver_staff_id BIGINT REFERENCES staff(id), driver_name TEXT, departed_at TEXT NOT NULL, returned_at TEXT, km_start DOUBLE PRECISION NOT NULL, km_end DOUBLE PRECISION, destination TEXT, notes TEXT, created_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX IF NOT EXISTS idx_vehicle_movements_incident ON vehicle_movements(incident_id) WHERE incident_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS vehicle_maintenance (id BIGSERIAL PRIMARY KEY, vehicle_id BIGINT NOT NULL REFERENCES vehicles(id), station_id BIGINT NOT NULL REFERENCES stations(id), request_date TEXT NOT NULL, department TEXT NOT NULL, odometer_km DOUBLE PRECISION NOT NULL, requested_repair TEXT NOT NULL, failure_cause TEXT, driver_name TEXT NOT NULL, center_manager_name TEXT, circle_manager_name TEXT, attachment_key TEXT NOT NULL, attachment_name TEXT NOT NULL, attachment_type TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', maintenance_recommendation TEXT, manager_recommendation TEXT, finance_recommendation TEXT, administrative_recommendation TEXT, performed_work TEXT, received_at TEXT, received_by TEXT, created_by TEXT NOT NULL, closed_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);
ALTER TABLE vehicle_maintenance ADD COLUMN IF NOT EXISTS repair_cost_ils DOUBLE PRECISION;
ALTER TABLE vehicle_maintenance ADD COLUMN IF NOT EXISTS workshop_name TEXT;
ALTER TABLE vehicle_maintenance ADD COLUMN IF NOT EXISTS workshop_address TEXT;
ALTER TABLE vehicle_maintenance ADD COLUMN IF NOT EXISTS invoice_key TEXT;
ALTER TABLE vehicle_maintenance ADD COLUMN IF NOT EXISTS invoice_name TEXT;
ALTER TABLE vehicle_maintenance ADD COLUMN IF NOT EXISTS invoice_type TEXT;
CREATE TABLE IF NOT EXISTS audit_logs (id BIGSERIAL PRIMARY KEY, actor TEXT, action TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT, details TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS actor_user_id BIGINT REFERENCES user_profiles(id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_created ON audit_logs(entity_type, created_at DESC);
CREATE TABLE IF NOT EXISTS notifications (id BIGSERIAL PRIMARY KEY, recipient TEXT, title TEXT NOT NULL, message TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'info', entity_type TEXT, entity_id TEXT, is_read INTEGER NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS system_settings (key TEXT PRIMARY KEY, value TEXT, label TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'general', updated_by TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_maintenance_request_date_station_vehicle ON vehicle_maintenance(request_date,station_id,vehicle_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_maintenance_one_open_vehicle ON vehicle_maintenance(vehicle_id) WHERE status='open';
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_profiles_email ON user_profiles(lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_profiles_username ON user_profiles(lower(username)) WHERE username IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions(expires_at);

-- Keep one authoritative odometer reading per vehicle, seeded from all existing logs.
UPDATE vehicles v SET mileage_km=GREATEST(
  COALESCE(v.mileage_km,0),
  COALESCE((SELECT MAX(i.km_end) FROM incidents i WHERE i.vehicle_id=v.id),0),
  COALESCE((SELECT MAX(m.km_end) FROM vehicle_movements m WHERE m.vehicle_id=v.id),0),
  COALESCE((SELECT MAX(f.odometer_km) FROM fuel_fillings f WHERE f.vehicle_id=v.id),0)
);

-- Merge duplicate employee names safely. The oldest record is retained and all
-- operational, movement and fuel references are redirected before deletion.
WITH duplicates AS (
  SELECT id AS remove_id, MIN(id) OVER (PARTITION BY lower(regexp_replace(trim(full_name), '\s+', ' ', 'g'))) AS keep_id
  FROM staff
)
UPDATE operational_assignments target SET staff_id = duplicates.keep_id
FROM duplicates WHERE target.staff_id = duplicates.remove_id AND duplicates.remove_id <> duplicates.keep_id;

WITH duplicates AS (
  SELECT id AS remove_id, MIN(id) OVER (PARTITION BY lower(regexp_replace(trim(full_name), '\s+', ' ', 'g'))) AS keep_id
  FROM staff
)
UPDATE vehicle_movements target SET driver_staff_id = duplicates.keep_id
FROM duplicates WHERE target.driver_staff_id = duplicates.remove_id AND duplicates.remove_id <> duplicates.keep_id;

WITH duplicates AS (
  SELECT id AS remove_id, MIN(id) OVER (PARTITION BY lower(regexp_replace(trim(full_name), '\s+', ' ', 'g'))) AS keep_id
  FROM staff
)
UPDATE fuel_fillings target SET driver_staff_id = duplicates.keep_id
FROM duplicates WHERE target.driver_staff_id = duplicates.remove_id AND duplicates.remove_id <> duplicates.keep_id;

WITH duplicates AS (
  SELECT id AS remove_id, MIN(id) OVER (PARTITION BY lower(regexp_replace(trim(full_name), '\s+', ' ', 'g'))) AS keep_id
  FROM staff
)
UPDATE fuel_fillings target SET filled_by_staff_id = duplicates.keep_id
FROM duplicates WHERE target.filled_by_staff_id = duplicates.remove_id AND duplicates.remove_id <> duplicates.keep_id;

CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_normalized_name
ON staff (lower(regexp_replace(trim(full_name), '\s+', ' ', 'g')));
