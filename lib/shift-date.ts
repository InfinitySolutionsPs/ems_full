const EARLY_SHIFT_C_END_HOUR = 7;

function previousCalendarDate(date: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  const value = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

function localCalendarDate(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Shift C starts at 23:00 and ends at 07:00 on the following calendar day.
 * Operational assignments are stored against the date on which the shift starts.
 */
export function operationalCapacityDate(
  callDate: string,
  shift: string,
  callTime = "",
  now = new Date(),
) {
  if (!callDate || String(shift).trim().toUpperCase() !== "C") return callDate;

  const timeMatch = /^(\d{1,2}):([0-5]\d)/.exec(String(callTime).trim());
  if (timeMatch) {
    const hour = Number(timeMatch[1]);
    return hour < EARLY_SHIFT_C_END_HOUR ? previousCalendarDate(callDate) : callDate;
  }

  // While the active shift is crossing midnight, support crew selection even
  // before the operator has entered the incident time.
  if (localCalendarDate(now) === callDate && now.getHours() < EARLY_SHIFT_C_END_HOUR) {
    return previousCalendarDate(callDate);
  }

  return callDate;
}
