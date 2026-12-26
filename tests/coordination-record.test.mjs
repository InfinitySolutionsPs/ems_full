import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  coordinationFields, coordinationColumns, coordinationCell, coordinationCsv,
  coordinationTotals, emptyCoordination, parseCoordination, recordToCoordinationDraft,
  parseParticipatingVehicles, serializeParticipatingVehicles, toggleParticipatingVehicle, coordinationVehicleMatches,
} from "../lib/coordination-record.ts";

const valid = {
  ...emptyCoordination("2026-12-26"),
  requestDescription: "طلب نقل", coordinatingAgency: "WHO", destination: "معبر رفح",
  address: "عنوان تجريبي", coordinates: "31.0, 34.0", coordinationType: "إجلاء",
  resultDescription: "تم التنسيق", ambulancePatients: "7", ambulanceCompanions: "7",
  busPatients: "0", coordinationStatus: "نجح", vehicleCount: "7",
  participatingVehicles: "260.261.219", violation: "", notes: "ملاحظة",
};

test("the coordination register has seventeen display columns and preserves seventeen stored fields", () => {
  assert.equal(coordinationColumns.length, 17);
  assert.equal(coordinationColumns.some(([, key]) => key === "result_description"), false);
  assert.equal(coordinationColumns.findIndex(([, key]) => key === "success"), 10);
  assert.equal(coordinationColumns.findIndex(([, key]) => key === "failure"), 11);
  assert.equal(coordinationFields.length, 17);
  assert.equal(new Set(coordinationFields.map(([, column]) => column)).size, 17);
  const result = parseCoordination(valid);
  assert.ok("values" in result);
  const record = Object.fromEntries(coordinationFields.map(([, column], index) => [column, result.values[index]]));
  assert.equal(record.ambulance_patients, 7);
  assert.equal(record.bus_patients, 0);
  assert.equal(record.request_description, "طلب نقل");
  assert.equal(record.coordinates, "31.0, 34.0");
  assert.equal(recordToCoordinationDraft(record).busPatients, "0");
});

test("invalid dates, missing required fields, ambiguous statuses and invalid counts are rejected", () => {
  for (const data of [
    null, [], { ...valid, coordinationDate: "2026-02-30" }, { ...valid, coordinatingAgency: " " },
    { ...valid, coordinationType: "" }, { ...valid, coordinationStatus: "" }, { ...valid, coordinationStatus: "both" },
    { ...valid, vehicleCount: "-1" }, { ...valid, ambulancePatients: "1.5" },
    { ...valid, busPatients: true }, { ...valid, ambulanceCompanions: "Infinity" },
  ]) assert.ok("error" in parseCoordination(data));
});

test("success/failure marks, filtered totals and CSV are based on independent records", () => {
  const success = { id: 1, result_description: "وصف تاريخي غير معروض", coordination_status: "نجح", ambulance_patients: 7, ambulance_companions: 7, vehicle_count: 7, notes: "=1+1" };
  const failure = { id: 2, coordination_status: "فشل", ambulance_patients: 1, bus_patients: 3, vehicle_count: 2, failure_reason: "سبب تجريبي" };
  assert.equal(coordinationCell(success, "success"), "✓");
  assert.equal(coordinationCell(success, "failure"), "");
  assert.equal(coordinationCell(failure, "failure"), "×");
  assert.deepEqual(coordinationTotals([success, failure]), { patients: 8, companions: 7, busPatients: 3, vehicles: 9, success: 1, failure: 1 });
  const csv = coordinationCsv([success, failure]);
  assert.ok(csv.startsWith("\ufeff"));
  assert.ok(csv.includes("طلب التنسيق"));
  assert.ok(!csv.includes("نتيجة التنسيق"));
  assert.ok(!csv.includes("وصف تاريخي غير معروض"));
  assert.ok(csv.includes("سبب تجريبي"));
  assert.ok(csv.includes("'=1+1"));
});

test("migration is additive; old records survive and all template fields can be saved and edited", () => {
  const db = new DatabaseSync(":memory:");
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  db.exec(read("../drizzle/0003_jazzy_odin.sql"));
  db.exec("INSERT INTO coordinations (coordination_date, coordinating_agency, coordination_type, notes_total) VALUES ('2026-08-02','WHO','إجلاء',9)");
  db.exec(read("../drizzle/0009_coordination_template_fields.sql"));
  assert.equal(db.prepare("SELECT notes_total FROM coordinations WHERE id=1").get().notes_total, 9);
  const columns = coordinationFields.map(([, column]) => column);
  const postgres = read("../db/postgres.sql");
  for (const column of ["request_description", "destination", "address", "coordinates", "failure_reason", "violation"]) {
    assert.ok(postgres.includes(`ALTER TABLE coordinations ADD COLUMN IF NOT EXISTS ${column} TEXT;`));
  }
  const parsed = parseCoordination(valid);
  db.prepare(`INSERT INTO coordinations (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`).run(...parsed.values);
  const row = db.prepare("SELECT * FROM coordinations WHERE id=2").get();
  assert.equal(row.destination, valid.destination);
  assert.equal(row.ambulance_patients, 7);
  const changed = parseCoordination({ ...recordToCoordinationDraft(row), coordinationStatus: "فشل", failureReason: "تعذر التنفيذ" });
  db.prepare(`UPDATE coordinations SET ${columns.map(column => column + "=?").join(",")} WHERE id=?`).run(...changed.values, 2);
  assert.equal(db.prepare("SELECT failure_reason FROM coordinations WHERE id=2").get().failure_reason, "تعذر التنفيذ");
  assert.equal(db.prepare("SELECT result_description FROM coordinations WHERE id=2").get().result_description, valid.resultDescription);
  assert.equal(db.prepare("SELECT COUNT(*) count FROM coordinations").get().count, 2);
  db.close();
});

test("legacy vehicle numbers remain selectable without splitting full plate numbers", () => {
  const directory = ["12-3456-7", "0001", "221"];
  assert.deepEqual(parseParticipatingVehicles("260.261.219.2005.2004.220-221", directory), ["260", "261", "219", "2005", "2004", "220", "221"]);
  assert.deepEqual(parseParticipatingVehicles("12-3456-7، 0001, 221, 221", directory), ["12-3456-7", "0001", "221"]);
  assert.deepEqual(parseParticipatingVehicles("98-7654-3, old vehicle", directory), ["98-7654-3", "old vehicle"]);
  assert.deepEqual(parseParticipatingVehicles("", directory), []);
  const oldRecord = { id: 7, participating_vehicles: "260.261.219", vehicle_count: 7 };
  assert.equal(recordToCoordinationDraft(oldRecord).participatingVehicles, "260.261.219");
  assert.equal(recordToCoordinationDraft(oldRecord).vehicleCount, "7");
});

test("selecting and deselecting vehicles preserves leading zeroes and historical numbers", () => {
  const original = ["0001", "260"];
  const added = toggleParticipatingVehicle(original, "12-3456-7");
  assert.deepEqual(added, ["0001", "260", "12-3456-7"]);
  assert.deepEqual(original, ["0001", "260"]);
  const saved = serializeParticipatingVehicles(added);
  assert.equal(saved, "0001, 260, 12-3456-7");
  assert.deepEqual(parseParticipatingVehicles(saved, ["0001", "12-3456-7"]), added);
  const removed = toggleParticipatingVehicle(added, "260");
  assert.deepEqual(removed, ["0001", "12-3456-7"]);
  assert.equal(serializeParticipatingVehicles(["0001", "0001", " "]), "0001");
  assert.equal(serializeParticipatingVehicles([]), "");
});

test("vehicle search accepts Arabic digits, partial plate numbers and center names", () => {
  assert.equal(coordinationVehicleMatches("12-3456-7", "مركز غزة", "٣٤٥٦"), true);
  assert.equal(coordinationVehicleMatches("12-3456-7", "مركز غزة", "1234567"), true);
  assert.equal(coordinationVehicleMatches("12-3456-7", "مركز غزة", "غزة"), true);
  assert.equal(coordinationVehicleMatches("12-3456-7", "مركز غزة", "888"), false);
  assert.equal(coordinationVehicleMatches("0001", null, "۰۰۰۱"), true);
});
