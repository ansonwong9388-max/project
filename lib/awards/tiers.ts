/** 分级专项奖（例如 Scholastics）的三个等级；和成就奖的 basic / advanced 并列存在 member_awards.level */
export const TIERS = ['bronze', 'silver', 'gold'] as const;
export type Tier = (typeof TIERS)[number];
export const TIER_LABEL: Record<Tier, string> = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold' };
export const isTier = (v: unknown): v is Tier => TIERS.includes(v as Tier);
