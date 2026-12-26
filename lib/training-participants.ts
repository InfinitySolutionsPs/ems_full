// PostgreSQL stores the participant counts as INTEGER. Keep the same limits
// in the browser and API and do not infer a gender breakdown for older records.
const MAX_COUNT = 2_147_483_647;
const blank = (value: unknown) => value == null || (typeof value === "string" && value.trim() === "");

function count(value: unknown): number | null {
  if (blank(value) || !["string", "number"].includes(typeof value)) return null;
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 && number <= MAX_COUNT ? number : null;
}

type ExistingTrainingCounts = {
  trainee_count: number;
  male_trainee_count: number | null;
  female_trainee_count: number | null;
};

export function communityParticipantCounts(
  maleValue: unknown,
  femaleValue: unknown,
  existing?: ExistingTrainingCounts,
) {
  // Legacy records contain a total only. Editing unrelated details must not
  // silently replace that total with zero or invent a breakdown.
  if (existing && existing.male_trainee_count == null && existing.female_trainee_count == null && blank(maleValue) && blank(femaleValue)) {
    return { male: null, female: null, total: existing.trainee_count };
  }
  const male = count(maleValue);
  const female = count(femaleValue);
  if (male === null || female === null || male + female > MAX_COUNT) {
    return { error: "يرجى إدخال عدد صحيح وغير سالب لكل من المتدربين الذكور والإناث" };
  }
  return { male, female, total: male + female };
}

export function communityTotalPreview(male: unknown, female: unknown, legacyTotal?: number) {
  if (blank(male) && blank(female) && legacyTotal !== undefined) return legacyTotal;
  const m = blank(male) ? 0 : count(male);
  const f = blank(female) ? 0 : count(female);
  return m === null || f === null || m + f > MAX_COUNT ? "" : m + f;
}
