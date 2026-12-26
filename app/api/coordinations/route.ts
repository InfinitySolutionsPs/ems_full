import { env } from "@/lib/server-env";
import { NextRequest, NextResponse } from "next/server";
import { getAccess,hasPermission } from "@/lib/access";
import { coordinationFields, parseCoordination } from "@/lib/coordination-record";

export async function GET(request: NextRequest) {
  const access=await getAccess(request);if(!hasPermission(access.profile,"coordination.view"))return NextResponse.json({error:"لا توجد صلاحية لعرض التنسيقات"},{status:403});
  const from = request.nextUrl.searchParams.get("from") || "1900-01-01";
  const to = request.nextUrl.searchParams.get("to") || "2999-12-31";
  const agency = request.nextUrl.searchParams.get("agency") || "all";
  let where = "coordination_date BETWEEN ? AND ?";
  const args: unknown[] = [from, to];
  if (agency !== "all") {
    where += " AND coordinating_agency=?";
    args.push(agency);
  }
  const statements = [
    env.DB.prepare(
      `SELECT * FROM coordinations WHERE ${where} ORDER BY coordination_date DESC,id DESC`,
    ).bind(...args),
    env.DB.prepare(
      `SELECT COUNT(*) total,COALESCE(SUM(vehicle_count),0) vehicles,COALESCE(SUM(ambulance_patients),0) patients,COALESCE(SUM(ambulance_companions),0) companions,COALESCE(SUM(bus_patients),0) bus_patients,SUM(CASE WHEN coordination_status='نجح' THEN 1 ELSE 0 END) successful FROM coordinations WHERE ${where}`,
    ).bind(...args),
    env.DB.prepare(
      `SELECT CASE WHEN coordinating_agency='صليب احمر' THEN 'الصليب الأحمر' ELSE coordinating_agency END name,COUNT(*) value FROM coordinations WHERE ${where} GROUP BY name ORDER BY value DESC`,
    ).bind(...args),
    env.DB.prepare(
      `SELECT coordination_type name,COUNT(*) value FROM coordinations WHERE ${where} GROUP BY coordination_type ORDER BY value DESC`,
    ).bind(...args),
    env.DB.prepare(
      `SELECT coordination_date name,COUNT(*) value FROM coordinations WHERE ${where} GROUP BY coordination_date ORDER BY coordination_date`,
    ).bind(...args),
  ];
  // The entry form needs the full vehicle directory, including vehicles that
  // may have participated in older records and are no longer in active service.
  if (hasPermission(access.profile, "coordination.manage")) {
    statements.push(env.DB.prepare("SELECT v.plate_number,c.name center_name FROM vehicles v LEFT JOIN centers c ON c.id=v.center_id ORDER BY v.plate_number"));
  }
  const [records, summary, agencies, types, timeline, vehicles] =
    await env.DB.batch(statements);
  return NextResponse.json({
    records: records.results,
    summary: summary.results[0] || {},
    agencies: agencies.results,
    types: types.results,
    timeline: timeline.results,
    vehicles: vehicles?.results || [],
  }, { headers: { "Cache-Control": "no-store" } });
}


export async function POST(request: NextRequest) {
  return writeCoordination(request, false);
}

export async function PATCH(request: NextRequest) {
  return writeCoordination(request, true);
}

const columns = coordinationFields.map(([, column]) => column);

async function writeCoordination(request: NextRequest, editing: boolean) {
  const access = await getAccess(request);
  if (!hasPermission(access.profile, "coordination.manage")) {
    return NextResponse.json({ error: "لا تملك صلاحية حفظ التنسيقات" }, { status: 403 });
  }
  const body = await request.json().catch(() => null);
  const parsed = parseCoordination(body);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const id = editing ? Number(body.id) : null;
  if (editing && (!Number.isSafeInteger(id) || Number(id) < 1)) {
    return NextResponse.json({ error: "رقم التنسيق غير صالح" }, { status: 400 });
  }

  try {
    let recordId = id;
    if (editing) {
      const saved = await env.DB.prepare(
        `UPDATE coordinations SET ${columns.map(column => column + "=?").join(",")},updated_at=CURRENT_TIMESTAMP WHERE id=?`,
      ).bind(...parsed.values, id).run();
      if (!saved.meta.changes) return NextResponse.json({ error: "التنسيق غير موجود" }, { status: 404 });
    } else {
      const saved = await env.DB.prepare(
        `INSERT INTO coordinations (${columns.join(",")},created_by) VALUES (${columns.map(() => "?").join(",")},?)`,
      ).bind(...parsed.values, access.email).run();
      recordId = saved.meta.last_row_id;
    }
    await env.DB.prepare(
      "INSERT INTO audit_logs (actor,action,entity_type,entity_id,details) VALUES (?,?,'coordination',?,?)",
    ).bind(access.email, editing ? "update" : "create", String(recordId), editing ? "تعديل تنسيق مستقل" : "إضافة تنسيق مستقل").run();
    return NextResponse.json({ ok: true, id: recordId }, { status: editing ? 200 : 201 });
  } catch (error) {
    console.error("coordination save failed", error);
    return NextResponse.json({ error: "تعذر حفظ التنسيق" }, { status: 500 });
  }
}
