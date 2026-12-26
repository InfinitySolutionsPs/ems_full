// Independent coordination records follow the operational Excel template.
// The legacy columns are reused so existing historical records remain visible.
export const coordinationAgencies = ["WHO", "ASU", "ICRC", "OCHA"];
export const coordinationDestinations = ["معبر رفح", "معبر كرم أبو سالم", "الميدان"];
export const coordinationNatures = ["إجلاء", "عائدين", "إنقاذ حياة"];
export const coordinationStatuses = ["نجح", "فشل"] as const;

export const coordinationFields = [
  ["coordinationDate", "coordination_date"],
  ["requestDescription", "request_description"],
  ["coordinatingAgency", "coordinating_agency"],
  ["destination", "destination"],
  ["address", "address"],
  ["coordinates", "coordinates"],
  ["coordinationType", "coordination_type"],
  ["resultDescription", "result_description"],
  ["ambulancePatients", "ambulance_patients"],
  ["ambulanceCompanions", "ambulance_companions"],
  ["busPatients", "bus_patients"],
  ["coordinationStatus", "coordination_status"],
  ["failureReason", "failure_reason"],
  ["vehicleCount", "vehicle_count"],
  ["participatingVehicles", "participating_vehicles"],
  ["violation", "violation"],
  ["notes", "notes"],
] as const;
type Field = typeof coordinationFields[number][0];
export type CoordinationDraft = Record<Field, string>;
export type CoordinationRecord = { id: number } & Partial<Record<typeof coordinationFields[number][1], string | number | null>>;

export const coordinationNumberFields = ["ambulancePatients", "ambulanceCompanions", "busPatients", "vehicleCount"] as const;
const numberFields = new Set<string>(coordinationNumberFields);

export function emptyCoordination(date: string): CoordinationDraft {
  return Object.fromEntries(coordinationFields.map(([key]) => [key, key === "coordinationDate" ? date : numberFields.has(key) ? "0" : ""])) as CoordinationDraft;
}

export function recordToCoordinationDraft(record: CoordinationRecord): CoordinationDraft {
  return Object.fromEntries(coordinationFields.map(([key, column]) => [key, String(record[column] ?? (numberFields.has(key) ? 0 : ""))])) as CoordinationDraft;
}

export function parseCoordination(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "بيانات التنسيق غير صالحة" } as const;
  const input = body as Record<string, unknown>;
  const values: (string | number | null)[] = [];
  for (const [key] of coordinationFields) {
    const raw = input[key];
    if (numberFields.has(key)) {
      if (raw != null && typeof raw !== "string" && typeof raw !== "number") return { error: "الأعداد يجب أن تكون أعدادًا صحيحة غير سالبة" } as const;
      const count = Number(raw ?? 0);
      if (!Number.isSafeInteger(count) || count < 0 || count > 2147483647) return { error: "الأعداد يجب أن تكون أعدادًا صحيحة غير سالبة" } as const;
      values.push(count);
    } else {
      if (raw != null && typeof raw !== "string") return { error: "بيانات التنسيق غير صالحة" } as const;
      const value = String(raw ?? "").trim();
      if (key === "coordinationDate") {
        const date = new Date(value + "T00:00:00Z");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value)
          return { error: "يرجى إدخال تاريخ صحيح للتنسيق" } as const;
      }
      if ((key === "coordinatingAgency" || key === "coordinationType") && !value)
        return { error: "يرجى استكمال جهة التنسيق وطبيعته" } as const;
      if (key === "coordinationStatus" && !coordinationStatuses.some(status => status === value))
        return { error: "يرجى تحديد حالة التنسيق (نجح أو فشل)" } as const;
      values.push(value || null);
    }
  }
  return { values } as const;
}

export const coordinationColumns = [
  ["التاريخ", "coordination_date"], ["طلب التنسيق", "request_description"],
  ["جهة التنسيق", "coordinating_agency"], ["الوجهة", "destination"],
  ["العنوان", "address"], ["إحداثيات إن وجدت", "coordinates"],
  ["طبيعة التنسيق", "coordination_type"], ["نتيجة التنسيق", "result_description"],
  ["عدد المرضى", "ambulance_patients"], ["عدد المرافقين", "ambulance_companions"],
  ["عدد المرضى المنقولين بالحافلة", "bus_patients"],
  ["نجح", "success"], ["فشل", "failure"], ["سبب فشل التنسيق", "failure_reason"],
  ["عدد السيارات", "vehicle_count"], ["أرقام المركبات المشاركة", "participating_vehicles"],
  ["انتهاك إن وجد", "violation"], ["ملاحظات", "notes"],
] as const;

export function coordinationCell(record: CoordinationRecord, key: typeof coordinationColumns[number][1]) {
  if (key === "success" || key === "failure") {
    return record.coordination_status === (key === "success" ? "نجح" : "فشل") ? (key === "success" ? "✓" : "×") : "";
  }
  return record[key] ?? "";
}

export function coordinationTotals(records: CoordinationRecord[]) {
  return {
    patients: records.reduce((sum, row) => sum + Number(row.ambulance_patients || 0), 0),
    companions: records.reduce((sum, row) => sum + Number(row.ambulance_companions || 0), 0),
    busPatients: records.reduce((sum, row) => sum + Number(row.bus_patients || 0), 0),
    vehicles: records.reduce((sum, row) => sum + Number(row.vehicle_count || 0), 0),
    success: records.filter(row => row.coordination_status === "نجح").length,
    failure: records.filter(row => row.coordination_status === "فشل").length,
  };
}

export function coordinationCsv(records: CoordinationRecord[]) {
  // Protect spreadsheet applications from interpreting free text as formulas.
  const escape = (value: string | number) => {
    const text = String(value);
    const safe = typeof value === "string" && /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return "\ufeff" + [
    coordinationColumns.map(([label]) => label),
    ...records.map(record => coordinationColumns.map(([, key]) => coordinationCell(record, key))),
  ].map(row => row.map(escape).join(",")).join("\r\n");
}
