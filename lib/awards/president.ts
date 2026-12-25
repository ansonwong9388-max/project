// President's Award 的条件（手册第 120 页）。纯函数，客户端和服务器共用，不能引入服务器代码。
// 这个奖项要求成员先拿到其他奖项，所以颁发时会检查成员已有的全部奖项。

export const isPresidentsAward = (name: string) => /^president(?:'s)?\s+award$/i.test(name.normalize('NFC').replace(/[’‘]/g, "'").trim());

export const PRESIDENT_REQUIREMENTS = [
  'Must be at least 15 years old and an NCO in the Company.',
  'Maximum age to apply is 19 years old, based on calendar age.',
  "NCO's Proficiency Star (Advanced Level).",
  'Christian Education (Advanced Level).',
  'Drill (Advanced Level).',
  'Recruitment (Basic Level).',
  'At least three (3) years of service in the Senior Section.',
  'At least six (6) awards from Groups A, B, C and D, with at least one (1) award from each group.',
] as const;

type Held = { name: string; category: string; level: string | null };
export type PresidentInput = { dateOfBirth: string | null; joinDate: string | null; rankName: string | null; awardedOn: string; held: Held[] };

const NCO_RANKS = ['lance corporal', 'corporal', 'sergeant', 'staff sergeant', 'company sergeant major', 'colour sergeant', 'sergeant major'];
const GROUPS = ['interest', 'adventure', 'community', 'physical'];
const has = (held: Held[], key: string, levels: (string | null)[]) => held.some((h) => (key === 'nco star' ? /nco.*(star|proficiency)|proficiency/i.test(h.name) : h.name.toLowerCase().includes(key)) && levels.includes(h.level));

export type CheckItem = { label: string; ok: boolean; detail: string };

/** 逐项检查，和 PRESIDENT_REQUIREMENTS 一一对应（8 项）。calendar age = 颁发当年 − 出生年 */
export function presidentChecklist(i: PresidentInput): CheckItem[] {
  const R = PRESIDENT_REQUIREMENTS;
  const age = i.dateOfBirth ? Number(i.awardedOn.slice(0, 4)) - Number(i.dateOfBirth.slice(0, 4)) : null;
  const nco = !!i.rankName && NCO_RANKS.includes(i.rankName.trim().toLowerCase());
  const award = (label: string, key: string, levels: (string | null)[]): CheckItem => { const ok = has(i.held, key, levels); return { label, ok, detail: ok ? 'Achieved' : 'Not yet' }; };
  let service = false;
  if (i.joinDate) { const y = new Date(`${i.awardedOn}T00:00:00Z`); y.setUTCFullYear(y.getUTCFullYear() - 3); service = i.joinDate <= y.toISOString().slice(0, 10); }
  const groupAwards = new Set(i.held.filter((h) => GROUPS.includes(h.category)).map((h) => h.name));
  const missing = GROUPS.filter((g) => !i.held.some((h) => h.category === g));
  return [
    { label: R[0], ok: age !== null && age >= 15 && nco, detail: `${age === null ? 'Date of birth not recorded' : `Calendar age ${age}`} · ${i.rankName ?? 'No rank'}` },
    { label: R[1], ok: age !== null && age <= 19, detail: age === null ? 'Date of birth not recorded' : `Calendar age ${age}` },
    award(R[2], 'nco star', ['advanced', 'gold', null]),
    award(R[3], 'christian education', ['advanced']),
    award(R[4], 'drill', ['advanced']),
    award(R[5], 'recruitment', ['basic', 'advanced']),
    { label: R[6], ok: service, detail: i.joinDate ? `Joined ${i.joinDate}` : 'Join date not recorded' },
    { label: R[7], ok: groupAwards.size >= 6 && missing.length === 0, detail: `${groupAwards.size}/6 awards · ${missing.length ? `missing ${missing.map((g) => g[0].toUpperCase() + g.slice(1)).join(', ')}` : 'all four groups covered'}` },
  ];
}

/** 没有达到的条件（空 = 合资格） */
export const presidentGaps = (i: PresidentInput): string[] => presidentChecklist(i).filter((c) => !c.ok).map((c) => `${c.label} (${c.detail})`);
