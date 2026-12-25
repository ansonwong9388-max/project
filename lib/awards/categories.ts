// 奖项分类（来自手册 Classification of Awards）。客户端和服务器共用，所以这里不能引入任何服务器代码。
// 分类决定奖项类型：Service / Special = 专项奖；Compulsory = Target；Group A–D = 成就奖（Basic + Advanced）
export const AWARD_CATEGORIES = ['service', 'special', 'compulsory', 'interest', 'adventure', 'community', 'physical', 'level'] as const;
export type AwardCategory = (typeof AWARD_CATEGORIES)[number];
export type AwardKindOfCategory = 'target' | 'achievement' | 'specialised';

/** 每个分类默认的奖项类型；Compulsory 例外：里面有 Target（只有一个）也有普通成就奖（Christian Education、Drill、Recruitment），要另外选 */
export const CATEGORY_KIND: Record<AwardCategory, AwardKindOfCategory> = {
  service: 'specialised', special: 'specialised', compulsory: 'target',
  interest: 'achievement', adventure: 'achievement', community: 'achievement', physical: 'achievement',
  level: 'specialised',
};

/** Senior 和 Junior 各自用到的分类（Junior 的 Level 奖没有级别，每个都是单独的奖） */
export const AWARD_DIVISIONS = ['senior', 'junior'] as const;
export type AwardDivision = (typeof AWARD_DIVISIONS)[number];
export const DIVISION_CATEGORIES: Record<AwardDivision, AwardCategory[]> = {
  senior: ['service', 'special', 'compulsory', 'interest', 'adventure', 'community', 'physical'],
  junior: ['level', 'service', 'special'],
};

export const kindFor = (category: AwardCategory, chosen?: unknown): AwardKindOfCategory =>
  category === 'compulsory' ? (chosen === 'target' ? 'target' : 'achievement') : CATEGORY_KIND[category];

export const CATEGORY_LABEL: Record<AwardCategory, { tab: string; title: string; hint: string }> = {
  service: { tab: 'Service', title: 'Service Awards', hint: 'Awarded for length of service, attendance and loyalty to the Company.' },
  special: { tab: 'Special', title: 'Special Awards', hint: 'President\'s and Founder\'s Award, Duke of Edinburgh, Scholastic, NCO Proficiency, Cross of Heroism, Gold Award.' },
  compulsory: { tab: 'Compulsory', title: 'Compulsory Category', hint: "Compulsory awards (needed for the President's Award): Target (Basic level only) · Christian Education · Drill · Recruitment" },
  interest: { tab: 'Interest (A)', title: 'Interest (Group A)', hint: 'Arts, Crafts and Hobbies · Band Proficiency · Communication · Computer Knowledge · International Relations · Nature Awareness · Financial Stewardship' },
  adventure: { tab: 'Adventure (B)', title: 'Adventure (Group B)', hint: 'Camping · Expedition · Water Adventure' },
  community: { tab: 'Community (C)', title: 'Community (Group C)', hint: 'Citizenship · Community Service · Environmental Conservation · Fire & Rescue · First Aid · Life Saving · Safety · Sustainability · Social Entrepreneurship' },
  physical: { tab: 'Physical (D)', title: 'Physical (Group D)', hint: 'Athletics · Gymnastics · Physical Training · Sports · Swimming' },
  level: { tab: 'Level Awards', title: 'Level Awards', hint: 'White (Level 1) · Green (Level 2) · Purple (Level 3) · Blue (Level 4) · Red (Level 5) · Silver (Level 6)' },
};

/** Junior 的 Service / Special 提示和 Senior 不同 */
export const JUNIOR_HINT: Partial<Record<AwardCategory, string>> = {
  service: '1-year Service Award.',
  special: 'Recruitment Award · Gold Award (the highest award given to a member of the Junior Section).',
};
