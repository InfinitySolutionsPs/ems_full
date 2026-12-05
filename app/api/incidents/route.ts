import { env } from "@/lib/server-env";
import { NextRequest, NextResponse } from "next/server";
import { getAccess, hasPermission } from "@/lib/access";

const clean = (v: unknown) => (typeof v === "string" ? v.trim() : v);
const isCrossHospitalStation = (station: unknown) =>
  String(station || "").includes("مستشفى الصليب");
const incidentTimeFields = ["entryTime","callTime","dispatchTime","arrivalTime","hospitalTime","clearTime","returnTime"] as const;
const normalizeTime24 = (value: unknown) => {
  const raw = String(value ?? "").trim();
  const twelveHour = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
  if (!twelveHour) return raw;
  let hour = Number(twelveHour[1]) % 12;
  if (twelveHour[3].toUpperCase() === "PM") hour += 12;
  return `${String(hour).padStart(2,"0")}:${twelveHour[2]}`;
};
const normalizeIncidentTimes = (body: Record<string,unknown>) => {
  for (const field of incidentTimeFields) if (body[field] != null) body[field] = normalizeTime24(body[field]);
};
const invalidTimeField = (body: Record<string,unknown>) =>
  incidentTimeFields.find(field => clean(body[field]) && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(clean(body[field]))));
const minutesBetween = (a?: string, b?: string) => {
  if (!a || !b) return 0;
  const [ah, am] = a.split(":").map(Number),
    [bh, bm] = b.split(":").map(Number);
  const value = bh * 60 + bm - (ah * 60 + am);
  return value < 0 ? value + 1440 : value;
};
const minutesBetweenDates = (ad?: unknown, at?: unknown, bd?: unknown, bt?: unknown) => {
  if (!at || !bt) return 0;
  const start = new Date(`${String(ad || "2000-01-01")}T${String(at)}`);
  const end = new Date(`${String(bd || ad || "2000-01-01")}T${String(bt)}`);
  const value = Math.round((end.getTime() - start.getTime()) / 60000);
  return Number.isFinite(value) && value >= 0 ? value : minutesBetween(String(at), String(bt));
};

async function nextIncidentCode() {
  const row = await env.DB.prepare(
    "SELECT 'EMS-' || TO_CHAR(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Hebron','YYYY') || '-' || LPAD(nextval('incident_code_seq')::text,6,'0') code",
  ).first<{ code: string }>();
  if (!row?.code) throw new Error("failed to generate incident code");
  return row.code;
}

async function syncVehicleOdometer(vehicleId: number) {
  await env.DB.prepare(`UPDATE vehicles SET mileage_km=COALESCE((
    SELECT reading FROM (
      SELECT km_end AS reading, call_date || 'T' || COALESCE(return_time,clear_time,call_time,'00:00') AS occurred_at
      FROM incidents WHERE vehicle_id=? AND km_end IS NOT NULL AND km_end>=COALESCE(km_start,0)
      UNION ALL
      SELECT km_end AS reading, COALESCE(returned_at,departed_at) AS occurred_at
      FROM vehicle_movements WHERE vehicle_id=? AND km_end IS NOT NULL AND km_end>=km_start
    ) readings ORDER BY occurred_at DESC LIMIT 1
  ),mileage_km) WHERE id=?`).bind(vehicleId,vehicleId,vehicleId).run();
}

async function stationInUserCenter(profile: { role:string; station:string|null }, station: unknown, allowCenterPlaceholder=false) {
  if (profile.role !== "station_user") return true;
  const scope = String(profile.station || "").trim();
  const requested = String(station || "").trim();
  if (!scope || !requested) return false;
  if (allowCenterPlaceholder && requested === scope) return true;
  const match = await env.DB.prepare(
    `SELECT s.id FROM stations s
     LEFT JOIN centers c ON c.id=s.center_id
     WHERE s.name=? AND (
       c.name=? OR s.name=? OR
       s.center_id=(SELECT own.center_id FROM stations own WHERE own.name=? LIMIT 1)
     ) LIMIT 1`,
  ).bind(requested, scope, scope, scope).first();
  return Boolean(match);
}

export async function GET(request: NextRequest) {
  const access = await getAccess(request);
  const url = new URL(request.url);
  if (url.searchParams.get("mode") === "incomplete") {
    if (!access.profile) return NextResponse.json({ error: "يرجى تسجيل الدخول" }, { status: 401 });
    const result = await env.DB.prepare("SELECT id,incident_number,call_date FROM incidents WHERE approval_status='draft' AND created_by_user_id=? ORDER BY updated_at DESC LIMIT 100").bind(access.profile.id).all();
    return NextResponse.json({ incidents: result.results }, { headers: { "Cache-Control": "no-store" } });
  }
  if (url.searchParams.get("mode") === "next-code") {
    if (!hasPermission(access.profile, "incidents.create"))
      return NextResponse.json({ error: "لا توجد صلاحية لإنشاء البلاغات" }, { status: 403 });
    try {
      return NextResponse.json({ code: await nextIncidentCode() });
    } catch (error) {
      console.error("incident code generation failed", error);
      return NextResponse.json({ error: "تعذر إنشاء كود البلاغ" }, { status: 500 });
    }
  }
  if (!hasPermission(access.profile,"incidents.view")) return NextResponse.json({ error: "لا توجد صلاحية لعرض البلاغات" }, { status: 403 });
  const requestedId = Number(url.searchParams.get("id") || 0);
  if (url.searchParams.has("id")) {
    if (!Number.isInteger(requestedId) || requestedId < 1) return NextResponse.json({error:"رقم البلاغ غير صالح"},{status:400});
    const incident = await env.DB.prepare("SELECT * FROM incidents WHERE id=?").bind(requestedId).first<Record<string,unknown>>();
    if (!incident) return NextResponse.json({error:"البلاغ غير موجود"},{status:404});
    if (access.profile?.role === "station_user" && !(await stationInUserCenter(access.profile,incident.station,true)))
      return NextResponse.json({error:"البلاغ خارج نطاق مركزك"},{status:403});
    return NextResponse.json({incident},{headers:{"Cache-Control":"no-store, max-age=0"}});
  }
  const from = url.searchParams.get("from") || "1900-01-01";
  const to = url.searchParams.get("to") || "2999-12-31";
  const governorate = url.searchParams.get("governorate") || "all";
  const category = url.searchParams.get("category") || "all";
  const incidentStatus = url.searchParams.get("incidentStatus") || "all";
  const fromTime = url.searchParams.get("fromTime") || "";
  const toTime = url.searchParams.get("toTime") || "";
  let sql = "SELECT * FROM incidents WHERE call_date BETWEEN ? AND ?";
  const args: unknown[] = [from, to];
  // Pair each time filter with its corresponding date boundary.
  if (fromTime) { sql += " AND (call_date > ? OR (call_date = ? AND COALESCE(call_time,'00:00') >= ?))"; args.push(from, from, fromTime); }
  if (toTime) { sql += " AND (call_date < ? OR (call_date = ? AND COALESCE(call_time,'23:59') <= ?))"; args.push(to, to, toTime); }
  if (governorate !== "all") {
    sql += " AND pickup_governorate = ?";
    args.push(governorate);
  }
  if (category !== "all") {
    sql += " AND category = ?";
    args.push(category);
  }
  if (incidentStatus !== "all") {
    sql += " AND incident_status = ?";
    args.push(incidentStatus);
  }
  if (access.profile?.role === "station_user") {
    const scope = String(access.profile.station || "").trim();
    if (!scope) return NextResponse.json({ incidents: [] }, { headers: { "Cache-Control": "no-store, max-age=0" } });
    sql += ` AND (station=? OR station IN (
      SELECT member.name FROM stations member
      LEFT JOIN centers center ON center.id=member.center_id
      WHERE center.name=? OR member.center_id=(SELECT own.center_id FROM stations own WHERE own.name=? LIMIT 1)
    ))`;
    args.push(scope, scope, scope);
  }
  sql += " ORDER BY call_date DESC, call_time DESC LIMIT 1000";
  try {
    const result = await env.DB.prepare(sql)
      .bind(...args)
      .all();
    return NextResponse.json(
      { incidents: result.results },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (error) {
    console.error("incidents list query failed", error);
    return NextResponse.json(
      { error: "تعذر تحميل سجل البلاغات من قاعدة البيانات" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const body = (await request.json()) as Record<string, unknown>;
  normalizeIncidentTimes(body);
  const access = await getAccess(request);
  const submissionAction = body.submissionAction === "approve" ? "approve" : "draft";
  const isDraft = submissionAction === "draft";
  if (
    !hasPermission(access.profile,"incidents.create")
  )
    return NextResponse.json(
      { error: "لا تملك صلاحية إدخال البلاغات" },
      { status: 403 },
    );
  if (access.profile?.role === "station_user") {
    if (!(await stationInUserCenter(access.profile, body.station, isDraft)))
      return NextResponse.json({ error: "يمكنك الإدخال لمحطات المركز المحدد في حسابك فقط" }, { status: 403 });
  }
  const incidentStatus = String(body.incidentStatus || "completed");
  if (!["cancelled_before_dispatch", "cancelled_after_dispatch", "completed", "coordination"].includes(incidentStatus))
    return NextResponse.json({ error: "حالة البلاغ غير صالحة" }, { status: 400 });
  const coordinationType = String(body.coordinationType || "");
  const coordinationAgency = String(body.coordinationAgency || "");
  const coordinationTypes = ["yellow_line", "evacuation", "returnees"];
  const coordinationAgencies = ["WHO", "OCHA", "red_cross", "other"];
  if (!isDraft && incidentStatus === "coordination" && !coordinationTypes.includes(coordinationType))
    return NextResponse.json({ error: "يرجى اختيار نوع التنسيق" }, { status: 400 });
  if (!isDraft && incidentStatus === "coordination" && !coordinationAgencies.includes(coordinationAgency))
    return NextResponse.json({ error: "يرجى اختيار جهة التنسيق" }, { status: 400 });
  const requiresBeneficiary = !(incidentStatus === "coordination" && coordinationType === "returnees");
  const requiresMovement = incidentStatus !== "cancelled_before_dispatch";
  const requiresDelivery = incidentStatus === "completed";
  let additionalBeneficiaries: Record<string, unknown>[] = [];
  try {
    const value = typeof body.additionalBeneficiaries === "string" ? JSON.parse(body.additionalBeneficiaries) : body.additionalBeneficiaries;
    if (Array.isArray(value)) additionalBeneficiaries = value.filter((row): row is Record<string,unknown> => Boolean(row && typeof row === "object"));
  } catch {
    return NextResponse.json({ error: "بيانات المستفيدين الإضافيين غير صالحة" }, { status: 400 });
  }
  const required = [
    "center",
    "station",
    "shift",
    "callDate",
    "callTime",
  ];
  if (requiresBeneficiary) required.push("gender", "urgency", "category", "caseType");
  if (incidentStatus === "completed") required.push("pickupGovernorate");
  if (requiresMovement) required.push("vehicle");
  if (requiresMovement) required.push("kmEnd");
  if (incidentStatus === "cancelled_after_dispatch")
    required.push("dispatchTime", "returnTime", "returnLocation", "noTransportReason");
  if (
    requiresDelivery &&
    String(body.dropoffType || "").startsWith("Hospital")
  )
    required.push("dropoffLocation");
  const missing = required.filter((key) => !clean(body[key]) && (!isDraft || key === "center" || key === "station"));
  if (missing.length) {
    const labels: Record<string,string> = {
      center: "اسم المركز",
      station: "اسم المحطة",
      shift: "الوردية",
      callDate: "تاريخ استلام البلاغ",
      callTime: "وقت استلام البلاغ",
      vehicle: "المركبة",
      kmEnd: "عداد النهاية",
      pickupGovernorate: "محافظة استلام الحالة",
      dispatchTime: "وقت التحرك",
      returnTime: "وقت العودة",
      returnLocation: "مكان الرجوع",
      noTransportReason: "سبب عدم النقل",
      dropoffLocation: "المستشفى المستلم",
    };
    const missingLabels = missing.map((key) => labels[key] || key);
    return NextResponse.json(
      { error: `لا يمكن اعتماد البلاغ قبل استكمال: ${missingLabels.join("، ")}`, fields: missing },
      { status: 400 },
    );
  }
  if (!isDraft && invalidTimeField(body))
    return NextResponse.json({ error: "يرجى إدخال الوقت بنظام 24 ساعة بصيغة HH:mm" }, { status: 400 });
  if (!isDraft) {
    const invalidBeneficiary = additionalBeneficiaries.find((row) => !clean(row.gender) || !clean(row.urgency) || !clean(row.category) || !clean(row.caseType));
    if (invalidBeneficiary) return NextResponse.json({ error: "يرجى استكمال الحقول الإلزامية لكل مستفيد إضافي" }, { status: 400 });
  }
  let kmStart = 0;
  const kmEnd = !requiresMovement || body.kmEnd === "" || body.kmEnd == null ? null : Number(body.kmEnd);
  const responseMinutes = minutesBetweenDates(body.callDate, body.dispatchTime || body.callTime, body.callDate, body.arrivalTime);
  const serviceMinutes = minutesBetweenDates(body.callDate, body.callTime, body.callDate, body.clearTime);
  const actor = access.profile?.full_name || access.profile?.username || access.email || "مستخدم النظام";
  try {
    const incidentCode = String(clean(body.incidentCode) || await nextIncidentCode());
    const incidentNumber = String(clean(body.incidentNumber) || incidentCode);
    const crossHospitalStation = isCrossHospitalStation(body.station);
    const chosenVehicle = requiresMovement && body.vehicle ? await env.DB.prepare(crossHospitalStation ? `SELECT v.id,v.mileage_km,
      (SELECT i.incident_number FROM incidents i WHERE i.vehicle_id=v.id AND i.approval_status='draft' AND COALESCE(i.beneficiary_sequence,1)=1 AND (i.km_start IS NULL OR i.km_end IS NULL OR i.km_end<i.km_start) ORDER BY i.updated_at DESC,i.id DESC LIMIT 1) odometer_blocking_incident
      FROM vehicles v WHERE v.plate_number=? AND v.active=1` : `SELECT v.id,v.mileage_km,
      (SELECT i.incident_number FROM incidents i WHERE i.vehicle_id=v.id AND i.approval_status='draft' AND COALESCE(i.beneficiary_sequence,1)=1 AND (i.km_start IS NULL OR i.km_end IS NULL OR i.km_end<i.km_start) ORDER BY i.updated_at DESC,i.id DESC LIMIT 1) odometer_blocking_incident
      FROM vehicles v JOIN stations s ON s.center_id=v.center_id WHERE v.plate_number=? AND v.active=1 AND s.name=?`).bind(...(crossHospitalStation ? [body.vehicle] : [body.vehicle,body.station])).first<{id:number;mileage_km:number|null;odometer_blocking_incident:string|null}>() : null;
    if (requiresMovement && body.vehicle && !chosenVehicle) return NextResponse.json({error:"المركبة لا تتبع المحطة المختارة أو أنها خارج الخدمة"},{status:400});
    if (chosenVehicle?.odometer_blocking_incident && access.profile?.role !== "admin") return NextResponse.json({error:`المركبة مرتبطة بالبلاغ المفتوح ${chosenVehicle.odometer_blocking_incident}. أدخلي عداد النهاية الصحيح واحفظي البلاغ أولًا`},{status:409});
    kmStart=chosenVehicle?Number(chosenVehicle.mileage_km||0):0;
    if (kmEnd!=null && (!Number.isFinite(kmEnd) || kmEnd<kmStart)) return NextResponse.json({error:"عداد النهاية يجب أن يساوي أو يزيد عن عداد بداية البلاغ"},{status:400});
    const distanceKm=kmEnd==null?0:kmEnd-kmStart;
    const beneficiaries = [{...body}, ...additionalBeneficiaries];
    const groupCode = beneficiaries.length > 1 ? incidentCode : null;
    const created: {id:number;code:string;number:string}[] = [];
    for (let index=0; index<beneficiaries.length; index+=1) {
      const beneficiary = beneficiaries[index];
      const code = index===0 ? incidentCode : await nextIncidentCode();
      const number = index===0 ? incidentNumber : code;
      const complaint = beneficiary.chiefComplaint === "__other" ? beneficiary.chiefComplaintOther : beneficiary.chiefComplaint;
      const entries: [string, unknown][] = [
        ["incident_number",number],["incident_code",code],["incident_group_code",groupCode],["beneficiary_sequence",index+1],["incident_status",incidentStatus],["coordination_type",incidentStatus==="coordination"?coordinationType:null],["coordination_agency",incidentStatus==="coordination"?coordinationAgency:null],["companion_count",incidentStatus==="coordination"&&coordinationType==="evacuation"?Math.max(0,Number(beneficiary.companionCount||0)):0],["beneficiary_name",beneficiary.beneficiaryName],["gender",beneficiary.gender||""],["contact",beneficiary.contact],["age",beneficiary.age?Number(beneficiary.age):null],
        ["urgency",beneficiary.urgency||""],["category",beneficiary.category||""],["case_type",beneficiary.caseType||""],["pickup_type",requiresDelivery?body.pickupType:null],["pickup_location",requiresDelivery?body.pickupLocation:null],["pickup_governorate",requiresDelivery?(body.pickupGovernorate||""):""],
        ["pickup_municipality",requiresDelivery?body.pickupMunicipality:null],["pickup_neighborhood",requiresDelivery?body.pickupNeighborhood:null],["dropoff_type",requiresDelivery?body.dropoffType:null],["dropoff_location",requiresDelivery?body.dropoffLocation:null],
        ["shift",body.shift],["station",body.station],["vehicle",requiresMovement?body.vehicle:null],["vehicle_id",chosenVehicle?.id||null],["km_start",requiresMovement&&chosenVehicle?kmStart:null],["km_end",requiresMovement?kmEnd:null],["distance_km",index===0&&requiresMovement?distanceKm:0],
        ["call_date",body.callDate||new Date().toISOString().slice(0,10)],["call_time",body.callTime||""],["entry_time",body.entryTime||""],["dispatch_date",requiresMovement&&body.dispatchTime?body.callDate:null],["dispatch_time",requiresMovement?body.dispatchTime:null],["on_scene_date",requiresMovement&&body.arrivalTime?body.callDate:null],["arrival_time",requiresMovement?body.arrivalTime:null],
        ["hospital_date",requiresDelivery&&body.hospitalTime?body.callDate:null],["hospital_time",requiresDelivery?body.hospitalTime:null],["available_date",requiresMovement&&body.clearTime?body.callDate:null],["clear_time",requiresMovement?body.clearTime:null],["return_time",requiresMovement?body.returnTime:null],["return_location",incidentStatus==="cancelled_after_dispatch"?body.returnLocation:null],["response_minutes",responseMinutes],["service_minutes",serviceMinutes],
        ["dispatcher_primary",body.dispatcherPrimary],["dispatcher_secondary",body.dispatcherSecondary],["emt_driver",body.emtDriver],["emt_lead",body.emtLead],["emt_assist",body.emtAssist],
        ["crew",body.crew],["interventions",requiresDelivery?(beneficiary.interventions||body.interventions):null],["chief_complaint",requiresDelivery?complaint:null],["fuel_liters",index===0?Number(body.fuelLiters||0):0],["notes",incidentStatus==="cancelled_after_dispatch" ? (body.noTransportReason || body.notes) : body.notes],
        ["emergency_event_type",body.emergencyEventType||null],["emergency_event_notes",body.emergencyEventNotes||null],["cancelled",["cancelled_before_dispatch","cancelled_after_dispatch"].includes(incidentStatus)?1:0],
        ...["patientDeceased","conflictRelated","oxygen","bvm","airway","cpr","aed","drugs","woundCare","tourniquet","immobilization","cervicalCollar","glucoseCheck","splinting","delivery"].map((k)=>[k.replace(/[A-Z]/g,m=>`_${m.toLowerCase()}`), (k==="patientDeceased"&&beneficiary.category==="Martyr")||(k==="delivery"&&beneficiary.category==="Delivery")||beneficiary[k]||body[k]?1:0] as [string,unknown]),
        ["approval_status",isDraft?"draft":"approved"],["approved_by",isDraft?null:actor],["approved_at",isDraft?null:new Date().toISOString()],["data_quality_status","ok"],["created_by",actor],["created_by_user_id",access.profile?.id||null],
      ];
      const result = await env.DB.prepare(`INSERT INTO incidents (${entries.map(([k])=>k).join(",")}) VALUES (${entries.map(()=>"?").join(",")})`).bind(...entries.map(([,v])=>clean(v))).run();
      created.push({id:Number(result.meta.last_row_id),code,number});
      await env.DB.prepare("INSERT INTO audit_logs (actor, actor_user_id, action, entity_type, entity_id, details) VALUES (?, ?, ?, 'incident', ?, ?)")
        .bind(actor, access.profile?.id||null, isDraft?"draft_create":"approve_create", String(result.meta.last_row_id), JSON.stringify({incidentNumber:number,status:isDraft?"draft":"approved",groupCode,beneficiarySequence:index+1})).run();
    }
    const incidentId = created[0].id;
    if (body.previousIncidentCode) await env.DB.prepare("UPDATE incidents SET followup_incident_code=? WHERE incident_code=?").bind(incidentCode,body.previousIncidentCode).run();
    if (chosenVehicle && kmEnd!=null) await env.DB.prepare("UPDATE vehicles SET mileage_km=GREATEST(COALESCE(mileage_km,0),?) WHERE id=?").bind(kmEnd,chosenVehicle.id).run();
    if (!isDraft && requiresMovement && chosenVehicle && body.dispatchTime) await env.DB.prepare(`INSERT INTO vehicle_movements (vehicle_id,incident_id,driver_name,departed_at,returned_at,km_start,km_end,destination,notes,created_by) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (incident_id) WHERE incident_id IS NOT NULL DO UPDATE SET vehicle_id=EXCLUDED.vehicle_id,driver_name=EXCLUDED.driver_name,departed_at=EXCLUDED.departed_at,returned_at=EXCLUDED.returned_at,km_start=EXCLUDED.km_start,km_end=EXCLUDED.km_end,destination=EXCLUDED.destination,notes=EXCLUDED.notes,created_by=EXCLUDED.created_by`)
      .bind(chosenVehicle.id,incidentId,body.emtDriver||null,`${body.callDate}T${body.dispatchTime}`,body.returnTime?`${body.callDate}T${body.returnTime}`:null,kmStart,kmEnd,incidentStatus==="cancelled_after_dispatch"?body.returnLocation:(body.dropoffLocation||body.pickupLocation||null),incidentStatus==="cancelled_after_dispatch"?"حركة بلاغ ملغي بعد تحرك المركبة":"حركة مرتبطة ببلاغ",actor).run();
    return NextResponse.json(
      {
        ok: true,
        id: incidentId,
        incidentCode,
        incidentNumber,
        incidentCodes: created.map(row=>row.code),
        createdCount: created.length,
        distanceKm,
        responseMinutes,
        serviceMinutes,
        approvalStatus: isDraft ? "draft" : "approved",
      },
      { status: 201 },
    );
  } catch (error) {
    if (String(error).includes("UNIQUE"))
      return NextResponse.json(
        { error: "كود البلاغ مستخدم مسبقًا" },
        { status: 409 },
      );
    return NextResponse.json({ error: "تعذر حفظ البلاغ" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const body = (await request.json()) as Record<string, unknown>;
  normalizeIncidentTimes(body);
  const access = await getAccess(request);
  const submissionAction = body.submissionAction === "approve" ? "approve" : "draft";
  const nextApprovalStatus = submissionAction === "approve" ? "approved" : "draft";
  if (!access.profile) return NextResponse.json({ error: "يرجى تسجيل الدخول" }, { status: 401 });
  const current = await env.DB.prepare(
    "SELECT * FROM incidents WHERE id=?",
  )
    .bind(body.id)
    .first<Record<string, unknown>>();
  if (!current)
    return NextResponse.json({ error: "البلاغ غير موجود" }, { status: 404 });
  const ownsDraft = current.approval_status === "draft" && Number(current.created_by_user_id) === access.profile.id;
  const canEditApproved = hasPermission(access.profile,"incidents.edit_approved");
  const canEditOther = hasPermission(access.profile,"incidents.edit");
  if (current.approval_status === "approved" ? !canEditApproved : !(ownsDraft || canEditOther))
    return NextResponse.json({ error: "البلاغ المعتمد مقفل، وتعديله يحتاج صلاحية خاصة" }, { status: 403 });
  if (access.profile.role === "station_user") {
    if (!(await stationInUserCenter(access.profile, current.station, true)) || !(await stationInUserCenter(access.profile, body.station, submissionAction === "draft")))
      return NextResponse.json({ error: "يمكنك تعديل بلاغات المركز المحدد في حسابك فقط" }, { status: 403 });
  }
  const responseMinutes = minutesBetweenDates(body.callDate, body.dispatchTime || body.callTime, body.callDate, body.arrivalTime);
  const serviceMinutes = minutesBetweenDates(body.callDate, body.callTime, body.callDate, body.clearTime);
  const incidentStatus = String(body.incidentStatus || current.incident_status || "completed");
  const coordinationType = String(body.coordinationType || current.coordination_type || "");
  const coordinationAgency = String(body.coordinationAgency || current.coordination_agency || "");
  if (!["cancelled_before_dispatch", "cancelled_after_dispatch", "completed", "coordination"].includes(incidentStatus))
    return NextResponse.json({ error: "حالة البلاغ غير صالحة" }, { status: 400 });
  if (submissionAction === "approve" && incidentStatus === "coordination" && !["yellow_line", "evacuation", "returnees"].includes(coordinationType))
    return NextResponse.json({ error: "يرجى اختيار نوع التنسيق" }, { status: 400 });
  if (submissionAction === "approve" && incidentStatus === "coordination" && !["WHO", "OCHA", "red_cross", "other"].includes(coordinationAgency))
    return NextResponse.json({ error: "يرجى اختيار جهة التنسيق" }, { status: 400 });
  const requiresBeneficiary = !(incidentStatus === "coordination" && coordinationType === "returnees");
  const requiresMovement = incidentStatus !== "cancelled_before_dispatch";
  const requiresDelivery = incidentStatus === "completed";
  let additionalBeneficiaries: Record<string, unknown>[] = [];
  try {
    const value = typeof body.additionalBeneficiaries === "string" ? JSON.parse(body.additionalBeneficiaries) : body.additionalBeneficiaries;
    if (Array.isArray(value)) additionalBeneficiaries = value.filter((row): row is Record<string,unknown> => Boolean(row && typeof row === "object"));
  } catch {
    return NextResponse.json({ error: "بيانات المستفيدين الإضافيين غير صالحة" }, { status: 400 });
  }
  const locationMissing = ["center", "station"].filter((key) => !clean(body[key]));
  if (locationMissing.length) {
    const labels: Record<string,string> = { center: "اسم المركز", station: "اسم المحطة" };
    return NextResponse.json({ error: `لا يمكن حفظ البلاغ قبل استكمال: ${locationMissing.map((key) => labels[key]).join("، ")}`, fields: locationMissing }, { status: 400 });
  }
  if (submissionAction === "approve") {
    const required = ["center","station","shift","callDate","callTime"];
    if (requiresBeneficiary) required.push("gender","urgency","category","caseType");
    if (incidentStatus === "completed") required.push("pickupGovernorate");
    if (requiresMovement) required.push("vehicle");
    if (requiresMovement) required.push("kmEnd");
    if (incidentStatus === "cancelled_after_dispatch") required.push("dispatchTime","returnTime","returnLocation","noTransportReason");
    if (requiresDelivery && String(body.dropoffType||"").startsWith("Hospital")) required.push("dropoffLocation");
    const missing = required.filter((key)=>!clean(body[key]));
    if (missing.length) { const labels:Record<string,string>={center:"اسم المركز",station:"اسم المحطة",shift:"الوردية",callDate:"تاريخ استلام البلاغ",callTime:"وقت استلام البلاغ",vehicle:"المركبة",kmEnd:"عداد النهاية",pickupGovernorate:"محافظة استلام الحالة",dispatchTime:"وقت التحرك",returnTime:"وقت العودة",returnLocation:"مكان الرجوع",noTransportReason:"سبب عدم النقل",dropoffLocation:"المستشفى المستلم"}; return NextResponse.json({error:`لا يمكن اعتماد البلاغ قبل استكمال: ${missing.map((key)=>labels[key]||key).join("، ")}`,fields:missing},{status:400}); }
    const invalidBeneficiary = additionalBeneficiaries.find((row) => !clean(row.gender) || !clean(row.urgency) || !clean(row.category) || !clean(row.caseType));
    if (invalidBeneficiary) return NextResponse.json({ error: "يرجى استكمال الحقول الإلزامية لكل مستفيد إضافي" }, { status: 400 });
    if (invalidTimeField(body)) return NextResponse.json({error:"يرجى إدخال الوقت بنظام 24 ساعة بصيغة HH:mm"},{status:400});
  }
  let kmStart = 0;
  const requestedKmStart = body.kmStart === "" || body.kmStart == null ? null : Number(body.kmStart);
  const kmEnd = body.kmEnd === "" || body.kmEnd == null ? null : Number(body.kmEnd);
  const crossHospitalStation = isCrossHospitalStation(body.station);
  const chosenVehicle = requiresMovement && body.vehicle ? await env.DB.prepare(crossHospitalStation ? `SELECT v.id,v.mileage_km,
    (SELECT i.incident_number FROM incidents i WHERE i.vehicle_id=v.id AND i.id<>? AND i.approval_status='draft' AND COALESCE(i.beneficiary_sequence,1)=1 AND (i.km_start IS NULL OR i.km_end IS NULL OR i.km_end<i.km_start) ORDER BY i.updated_at DESC,i.id DESC LIMIT 1) odometer_blocking_incident
    FROM vehicles v WHERE v.plate_number=?` : `SELECT v.id,v.mileage_km,
    (SELECT i.incident_number FROM incidents i WHERE i.vehicle_id=v.id AND i.id<>? AND i.approval_status='draft' AND COALESCE(i.beneficiary_sequence,1)=1 AND (i.km_start IS NULL OR i.km_end IS NULL OR i.km_end<i.km_start) ORDER BY i.updated_at DESC,i.id DESC LIMIT 1) odometer_blocking_incident
    FROM vehicles v JOIN stations s ON s.center_id=v.center_id WHERE v.plate_number=? AND s.name=?`).bind(...(crossHospitalStation ? [body.id,body.vehicle] : [body.id,body.vehicle,body.station])).first<{id:number;mileage_km:number|null;odometer_blocking_incident:string|null}>() : null;
  if (submissionAction === "approve" && requiresMovement && body.vehicle && !chosenVehicle) return NextResponse.json({error:"المركبة لا تتبع المحطة المختارة"},{status:400});
  if (chosenVehicle?.odometer_blocking_incident && access.profile.role !== "admin") return NextResponse.json({error:`المركبة مرتبطة بالبلاغ المفتوح ${chosenVehicle.odometer_blocking_incident}. يجب تصحيح عداد نهايته أولًا`},{status:409});
  const sameVehicle = chosenVehicle && Number(current.vehicle_id) === Number(chosenVehicle.id);
  const mayCorrectApprovedOdometer = current.approval_status === "approved" && canEditApproved;
  kmStart=mayCorrectApprovedOdometer && requestedKmStart!=null ? requestedKmStart : sameVehicle && current.km_start!=null ? Number(current.km_start) : chosenVehicle?Number(chosenVehicle.mileage_km||0):0;
  if (!Number.isFinite(kmStart) || kmStart<0) return NextResponse.json({error:"عداد البداية غير صالح"},{status:400});
  if (kmEnd!=null && (!Number.isFinite(kmEnd) || kmEnd<kmStart)) return NextResponse.json({error:"عداد النهاية يجب أن يساوي أو يزيد عن عداد بداية البلاغ"},{status:400});
  const updates: [string,unknown][] = [
    ["incident_status",incidentStatus],["coordination_type",incidentStatus==="coordination"?coordinationType:null],["coordination_agency",incidentStatus==="coordination"?coordinationAgency:null],["companion_count",incidentStatus==="coordination"&&coordinationType==="evacuation"?Math.max(0,Number(body.companionCount||0)):0],["beneficiary_name",body.beneficiaryName],["gender",body.gender||""],["contact",body.contact],["age",body.age?Number(body.age):null],["urgency",body.urgency||""],["category",body.category||""],["case_type",body.caseType||""],
    ["pickup_type",requiresDelivery?body.pickupType:null],["pickup_location",requiresDelivery?body.pickupLocation:null],["pickup_governorate",requiresDelivery?(body.pickupGovernorate||""):""],["pickup_municipality",requiresDelivery?body.pickupMunicipality:null],["pickup_neighborhood",requiresDelivery?body.pickupNeighborhood:null],
    ["dropoff_type",requiresDelivery?body.dropoffType:null],["dropoff_location",requiresDelivery?body.dropoffLocation:null],["station",body.station],["shift",body.shift],["vehicle",requiresMovement?body.vehicle:null],["vehicle_id",requiresMovement?(chosenVehicle?.id||null):null],
    ["call_date",body.callDate],["call_time",body.callTime],["entry_time",body.entryTime||current.entry_time],["dispatch_date",requiresMovement&&body.dispatchTime?body.callDate:null],["dispatch_time",requiresMovement?body.dispatchTime:null],["on_scene_date",requiresMovement&&body.arrivalTime?body.callDate:null],["arrival_time",requiresMovement?body.arrivalTime:null],
    ["hospital_date",requiresDelivery&&body.hospitalTime?body.callDate:null],["hospital_time",requiresDelivery?body.hospitalTime:null],["available_date",requiresMovement&&body.clearTime?body.callDate:null],["clear_time",requiresMovement?body.clearTime:null],["return_time",requiresMovement?body.returnTime:null],["return_location",incidentStatus==="cancelled_after_dispatch"?body.returnLocation:null],
    ["km_start",chosenVehicle?kmStart:null],["km_end",kmEnd],["distance_km",kmEnd==null?0:kmEnd-kmStart],["response_minutes",responseMinutes],["service_minutes",serviceMinutes],
    ["dispatcher_primary",body.dispatcherPrimary],["dispatcher_secondary",body.dispatcherSecondary],["emt_driver",body.emtDriver],["emt_lead",body.emtLead],["emt_assist",body.emtAssist],
    ["interventions",requiresDelivery?body.interventions:null],["chief_complaint",requiresDelivery?body.chiefComplaint:null],["fuel_liters",Number(body.fuelLiters||0)],["notes",incidentStatus==="cancelled_after_dispatch" ? (body.noTransportReason || body.notes) : body.notes],
    ["cancelled",["cancelled_before_dispatch","cancelled_after_dispatch"].includes(incidentStatus)?1:0],
    ...["patientDeceased","conflictRelated","oxygen","bvm","airway","cpr","aed","drugs","woundCare","tourniquet","immobilization","cervicalCollar","glucoseCheck","splinting","delivery"].map((k)=>[k.replace(/[A-Z]/g,m=>`_${m.toLowerCase()}`), (k==="patientDeceased"&&body.category==="Martyr")||(k==="delivery"&&body.category==="Delivery")||body[k]?1:0] as [string,unknown]),
  ];
  const actor = access.profile.full_name || access.profile.username || access.email || "مستخدم النظام";
  const changes = Object.fromEntries(updates.filter(([key,value])=>String(current[key]??"")!==String(clean(value)??"")).map(([key,value])=>[key,{before:current[key]??null,after:clean(value)??null}]));
  await env.DB.prepare(`UPDATE incidents SET ${updates.map(([k])=>`${k}=?`).join(",")},approval_status=?,approved_by=?,approved_at=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
    .bind(...updates.map(([,v])=>clean(v)),nextApprovalStatus,nextApprovalStatus==="approved"?actor:null,nextApprovalStatus==="approved"?new Date().toISOString():null,body.id).run();
  const createdBeneficiaries: {id:number;code:string}[] = [];
  if (additionalBeneficiaries.length) {
    const groupCode = String(current.incident_group_code || current.incident_code || current.incident_number);
    await env.DB.prepare("UPDATE incidents SET incident_group_code=? WHERE id=?").bind(groupCode,body.id).run();
    const updated = await env.DB.prepare("SELECT * FROM incidents WHERE id=?").bind(body.id).first<Record<string,unknown>>();
    if (!updated) return NextResponse.json({error:"تعذر قراءة البلاغ بعد التعديل"},{status:500});
    const sequenceRow = await env.DB.prepare("SELECT COALESCE(MAX(beneficiary_sequence),1) max_sequence FROM incidents WHERE incident_group_code=? OR id=?").bind(groupCode,body.id).first<{max_sequence:number}>();
    let sequence = Number(sequenceRow?.max_sequence || 1);
    for (const beneficiary of additionalBeneficiaries) {
      sequence += 1;
      const code = await nextIncidentCode();
      const clone: Record<string,unknown> = {...updated,
        incident_number:code, incident_code:code, incident_group_code:groupCode, beneficiary_sequence:sequence,
        coordination_agency:incidentStatus==="coordination"?coordinationAgency:null,
        beneficiary_name:beneficiary.beneficiaryName||null, gender:beneficiary.gender||"", contact:beneficiary.contact||null,
        age:beneficiary.age?Number(beneficiary.age):null, urgency:beneficiary.urgency||"", category:beneficiary.category||"", case_type:beneficiary.caseType||"",
        companion_count:incidentStatus==="coordination"&&coordinationType==="evacuation"?Math.max(0,Number(beneficiary.companionCount||0)):0,
        chief_complaint:beneficiary.chiefComplaint||null, distance_km:0, fuel_liters:0,
        patient_deceased:beneficiary.category==="Martyr"?1:0, delivery:beneficiary.category==="Delivery"?1:0,
        source_import_key:null, source_incident_number:null, source_incident_code:null, import_batch:null,
        created_at:new Date().toISOString(), updated_at:new Date().toISOString(), created_by:actor, created_by_user_id:access.profile.id,
      };
      delete clone.id;
      const cloneEntries = Object.entries(clone);
      const inserted = await env.DB.prepare(`INSERT INTO incidents (${cloneEntries.map(([key])=>key).join(",")}) VALUES (${cloneEntries.map(()=>"?").join(",")})`).bind(...cloneEntries.map(([,value])=>clean(value))).run();
      const newId = Number(inserted.meta.last_row_id);
      createdBeneficiaries.push({id:newId,code});
      await env.DB.prepare("INSERT INTO audit_logs (actor,actor_user_id,action,entity_type,entity_id,details) VALUES (?,?,?,'incident',?,?)")
        .bind(actor,access.profile.id,nextApprovalStatus==="approved"?"approve_create":"draft_create",String(newId),JSON.stringify({incidentNumber:code,groupCode,beneficiarySequence:sequence,createdFromIncident:current.incident_number})).run();
    }
  }
  if (submissionAction === "approve" && !requiresMovement) await env.DB.prepare("DELETE FROM vehicle_movements WHERE incident_id=?").bind(body.id).run();
  else if (submissionAction === "approve" && chosenVehicle && body.dispatchTime) await env.DB.prepare(`INSERT INTO vehicle_movements (vehicle_id,incident_id,driver_name,departed_at,returned_at,km_start,km_end,destination,notes,created_by) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (incident_id) WHERE incident_id IS NOT NULL DO UPDATE SET vehicle_id=EXCLUDED.vehicle_id,driver_name=EXCLUDED.driver_name,departed_at=EXCLUDED.departed_at,returned_at=EXCLUDED.returned_at,km_start=EXCLUDED.km_start,km_end=EXCLUDED.km_end,destination=EXCLUDED.destination,notes=EXCLUDED.notes,created_by=EXCLUDED.created_by`)
    .bind(chosenVehicle.id,body.id,body.emtDriver||null,`${body.callDate}T${body.dispatchTime}`,body.returnTime?`${body.callDate}T${body.returnTime}`:null,kmStart,kmEnd,incidentStatus==="cancelled_after_dispatch"?body.returnLocation:(body.dropoffLocation||body.pickupLocation||null),incidentStatus==="cancelled_after_dispatch"?"حركة بلاغ ملغي بعد تحرك المركبة":"حركة مرتبطة ببلاغ",actor).run();
  const affectedVehicleIds=[Number(current.vehicle_id||0),Number(chosenVehicle?.id||0)].filter((id,index,all)=>id>0&&all.indexOf(id)===index);
  for (const vehicleId of affectedVehicleIds) await syncVehicleOdometer(vehicleId);
  await env.DB.prepare(
    "INSERT INTO audit_logs (actor,actor_user_id,action,entity_type,entity_id,details) VALUES (?,?,?,'incident',?,?)",
  )
    .bind(actor,access.profile.id,nextApprovalStatus==="approved"?"update_approved":"update_draft",String(body.id),JSON.stringify({incidentNumber:current.incident_number,changes}))
    .run();
  return NextResponse.json({ ok: true, approvalStatus: nextApprovalStatus, createdCount: createdBeneficiaries.length, incidentCodes: createdBeneficiaries.map(row=>row.code) });
}

export async function DELETE(request: NextRequest) {
  const access = await getAccess(request);
  if (!hasPermission(access.profile,"incidents.delete"))
    return NextResponse.json({ error: "حذف البلاغات متاح لمدير النظام فقط" }, { status: 403 });
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: "رقم البلاغ غير صالح" }, { status: 400 });
  const current = await env.DB.prepare("SELECT incident_number FROM incidents WHERE id=?").bind(id).first<{incident_number:string}>();
  if (!current) return NextResponse.json({ error: "البلاغ غير موجود" }, { status: 404 });
  await env.DB.prepare("DELETE FROM incidents WHERE id=?").bind(id).run();
  await env.DB.prepare("INSERT INTO audit_logs (actor,action,entity_type,entity_id,details) VALUES (?,'delete','incident',?,?)")
    .bind(access.email, String(id), `حذف البلاغ ${current.incident_number}`).run();
  return NextResponse.json({ ok: true });
}
