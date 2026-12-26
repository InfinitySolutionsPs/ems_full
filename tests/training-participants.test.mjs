import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { communityParticipantCounts, communityTotalPreview } from "../lib/training-participants.ts";

test("community counts are added automatically, including an explicitly recorded zero", () => {
  assert.deepEqual(communityParticipantCounts("12", "18"), { male: 12, female: 18, total: 30 });
  assert.deepEqual(communityParticipantCounts("0", 8), { male: 0, female: 8, total: 8 });
  assert.deepEqual(communityParticipantCounts("0", "0"), { male: 0, female: 0, total: 0 });
  assert.equal(communityTotalPreview("12", ""), 12);
  assert.equal(communityTotalPreview("12", "18"), 30);
  assert.equal(communityTotalPreview("", ""), 0);
});

test("reject missing, negative, fractional, invalid or out-of-range counts", () => {
  for (const [male, female] of [["", ""], ["1", ""], ["-1", "2"], ["2", "1.5"], [false, 2], [null, 0], ["Infinity", 1], ["2147483647", 1]]) {
    assert.ok("error" in communityParticipantCounts(male, female), String([male, female]));
  }
  assert.equal(communityTotalPreview("-1", "2"), "");
  assert.equal(communityTotalPreview("2147483647", "1"), "");
});

test("legacy totals persist without inventing a gender breakdown, until real counts are provided", () => {
  const legacy = { trainee_count: 27, male_trainee_count: null, female_trainee_count: null };
  assert.deepEqual(communityParticipantCounts("", "", legacy), { male: null, female: null, total: 27 });
  assert.equal(communityTotalPreview("", "", 27), 27);
  assert.ok("error" in communityParticipantCounts("11", "", legacy));
  assert.deepEqual(communityParticipantCounts("11", "16", legacy), { male: 11, female: 16, total: 27 });
  assert.deepEqual(communityParticipantCounts("12", "20", legacy), { male: 12, female: 20, total: 32 });
  const updated = { trainee_count: 32, male_trainee_count: 12, female_trainee_count: 20 };
  assert.ok("error" in communityParticipantCounts("", "", updated));
});

test("nullable additive migration retains historic community and staff records", () => {
  const sql = readFileSync(new URL("../db/postgres.sql", import.meta.url), "utf8");
  const alter = sql.match(/ALTER TABLE trainings ADD COLUMN IF NOT EXISTS (?:male|female)_trainee_count INTEGER;/g);
  assert.equal(alter?.length, 2);
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE trainings (id INTEGER PRIMARY KEY, training_type TEXT, trainee_count INTEGER NOT NULL DEFAULT 0)");
  db.exec("INSERT INTO trainings VALUES (1,'community',27),(2,'staff',9)");
  // Exercise the additive column behavior using SQLite's equivalent syntax.
  for (const statement of alter) db.exec(statement.replace(" IF NOT EXISTS", ""));
  const old = db.prepare("SELECT * FROM trainings WHERE id=1").get();
  assert.equal(old.trainee_count, 27);
  assert.equal(old.male_trainee_count, null);
  assert.equal(old.female_trainee_count, null);
  const counts = communityParticipantCounts("11", "16", old);
  db.prepare("UPDATE trainings SET trainee_count=?,male_trainee_count=?,female_trainee_count=? WHERE id=1").run(counts.total, counts.male, counts.female);
  assert.deepEqual({ ...db.prepare("SELECT trainee_count,male_trainee_count,female_trainee_count FROM trainings WHERE id=1").get() }, { trainee_count: 27, male_trainee_count: 11, female_trainee_count: 16 });
  assert.deepEqual({ ...db.prepare("SELECT trainee_count,male_trainee_count,female_trainee_count FROM trainings WHERE id=2").get() }, { trainee_count: 9, male_trainee_count: null, female_trainee_count: null });
  db.close();
});

test("training API saves, edits and returns the calculated total while leaving staff attendance independent", async () => {
  const ts = (await import("typescript")).default;
  const source = readFileSync(new URL("../app/api/trainings/route.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const db = new DatabaseSync(":memory:");
  try {
    const sql = readFileSync(new URL("../db/postgres.sql", import.meta.url), "utf8");
    db.exec("CREATE TABLE staff (id INTEGER PRIMARY KEY, full_name TEXT); INSERT INTO staff VALUES (1,'Employee'); CREATE TABLE audit_logs (actor TEXT, action TEXT, entity_type TEXT, entity_id TEXT, details TEXT)");
    for (const table of ["trainings", "training_attendees", "training_attendance"]) {
      const statement = sql.split("\n").find(line => line.startsWith("CREATE TABLE IF NOT EXISTS " + table + " ("));
      db.exec(statement.replaceAll("BIGSERIAL PRIMARY KEY", "INTEGER PRIMARY KEY AUTOINCREMENT").replaceAll("TIMESTAMPTZ", "TEXT"));
    }
    for (const statement of sql.match(/ALTER TABLE trainings ADD COLUMN IF NOT EXISTS (?:male|female)_trainee_count INTEGER;/g)) {
      db.exec(statement.replace(" IF NOT EXISTS", ""));
    }
    const env = { DB: { prepare(query) {
      const statement = db.prepare(query);
      return { bind(...values) {
        return {
          async first() { return statement.get(...values) ?? null; },
          async run() { const result = statement.run(...values); return { meta: { last_row_id: Number(result.lastInsertRowid), changes: Number(result.changes) } }; },
        };
      }, async all() { return { results: statement.all() }; } };
    } } };
    const exports = {};
    const require = name => {
      if (name === "@/lib/server-env") return { env };
      if (name === "@/lib/training-participants") return { communityParticipantCounts };
      if (name === "@/lib/access") return { getAccess: async () => ({ profile: { full_name: "Test" } }), hasPermission: () => true };
      if (name === "next/server") return { NextResponse: { json: (data, options) => Response.json(data, options) } };
      throw Error("Unexpected import: " + name);
    };
    // Run the actual route logic against a disposable local SQL adapter,
    // without contacting the live database or changing any existing records.
    new Function("require", "exports", outputText)(require, exports);
    const base = { trainingName: "Test training", trainingDate: "2026-12-26", trainingType: "community", trainingDays: 2 };
    const request = body => ({ json: async () => body });
    const result = await exports.POST(request({ ...base, maleTraineeCount: "5", femaleTraineeCount: "7", traineeCount: 999 }));
    assert.equal(result.status, 201);
    const { id } = await result.json();
    const read = () => ({ ...db.prepare("SELECT trainee_count,male_trainee_count,female_trainee_count FROM trainings WHERE id=?").get(id) });
    assert.deepEqual(read(), { trainee_count: 12, male_trainee_count: 5, female_trainee_count: 7 });
    const edited = await exports.PATCH(request({ ...base, id, maleTraineeCount: "0", femaleTraineeCount: "8", traineeCount: 99 }));
    assert.equal(edited.status, 200);
    assert.deepEqual(read(), { trainee_count: 8, male_trainee_count: 0, female_trainee_count: 8 });
    assert.equal((await exports.PATCH(request({ ...base, id, maleTraineeCount: "-1", femaleTraineeCount: "8" }))).status, 400);
    assert.equal(read().trainee_count, 8);
    const legacy = db.prepare("INSERT INTO trainings (training_type,training_name,training_date,trainee_count) VALUES ('community','Historic','2025-01-01',27)").run();
    assert.equal((await exports.PATCH(request({ ...base, id: Number(legacy.lastInsertRowid), maleTraineeCount: "", femaleTraineeCount: "" }))).status, 200);
    assert.equal(db.prepare("SELECT trainee_count FROM trainings WHERE id=?").get(legacy.lastInsertRowid).trainee_count, 27);
    const staff = await exports.POST(request({ ...base, trainingType: "staff", maleTraineeCount: "5", femaleTraineeCount: "7", attendees: [{ staffId: 1, attended: true }], dailyAttendance: [{ staffId: 1, day: 1, attended: true }] }));
    assert.equal(staff.status, 201);
    const { id: staffId } = await staff.json();
    assert.deepEqual({ ...db.prepare("SELECT trainee_count,male_trainee_count,female_trainee_count FROM trainings WHERE id=?").get(staffId) }, { trainee_count: 1, male_trainee_count: null, female_trainee_count: null });
    const list = await (await exports.GET({})).json();
    assert.equal(list.trainings.find(row => row.id === id).female_trainee_count, 8);
    assert.equal(list.trainings.find(row => row.id === staffId).attendees_count, 1);
    assert.equal(list.dailyAttendance.length, 1);
  } finally { db.close(); }
});
