// 每个军阶建一个测试账号（含 Captain），方便测试不同身份能看到 / 做到什么。
// 只能对本机数据库执行：npx tsx tests/seed-rank-accounts.ts --confirm
// 已经存在的用户名会跳过，可以重复执行。所有账号密码都是 RANK_TEST_PASSWORD，不需要首次改密码。
import * as dotenv from 'dotenv';
dotenv.config({ path: '.env.local', quiet: true });

// 跟 tests/seed-test-accounts.ts 的 DEV_PASSWORD 一样
export const RANK_TEST_PASSWORD = 'DevOnly-Pass-2026';

const DOB: Record<string, string> = { Officer: '1990-01-01', Senior: '2009-01-01', Junior: '2014-01-01', 'Pre-Junior': '2018-01-01' };
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function main() {
  if (!process.argv.includes('--confirm')) throw new Error('Pass --confirm to create the rank test accounts');
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to run in production');
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) throw new Error('Rank test accounts can only be added to a local database');

  const { and, asc, eq } = await import('drizzle-orm');
  const { db } = await import('../lib/db/client');
  const s = await import('../lib/db/schema');
  const { createUser } = await import('../lib/server/users/service');
  const { appointFirstCaptain, getCaptain } = await import('../lib/server/captain');
  const meta = { ip: 'seed-rank-accounts', userAgent: 'seed-rank-accounts' };

  const [sa] = await db.select().from(s.users).where(eq(s.users.accountType, 'superadmin'));
  if (!sa) throw new Error('No superadmin. Run npm run db:seed first.');
  const actor = {
    id: sa.id, sessionId: 'seed', username: sa.username, fullName: sa.fullName, accountType: 'superadmin' as const,
    isSuperadmin: true, isCaptain: false, mustChangePassword: false, sectionId: null, rankId: null,
  };

  const ranks = await db
    .select({ id: s.ranks.id, name: s.ranks.name, key: s.ranks.systemKey, sectionId: s.ranks.sectionId, section: s.sections.name })
    .from(s.ranks)
    .innerJoin(s.sections, eq(s.sections.id, s.ranks.sectionId))
    .where(and(eq(s.ranks.isActive, true), eq(s.sections.isActive, true)))
    .orderBy(asc(s.sections.sortOrder), asc(s.ranks.sortOrder));

  // Captain 不能直接建立：先建成第一个普通军官军阶，再用正式流程指定为 Captain
  const firstOfficerRank = ranks.find((r) => r.section === 'Officer' && !r.key);
  const created: string[] = [];
  let captainId: string | null = null;
  for (const r of ranks) {
    const isCaptainRank = r.key === 'captain';
    if (isCaptainRank && !firstOfficerRank) throw new Error('No officer rank to create the Captain with');
    const rank = isCaptainRank ? firstOfficerRank! : r;
    const username = `t.${slug(r.section)}.${slug(r.name)}`.slice(0, 30);
    const [exists] = await db.select({ id: s.users.id }).from(s.users).where(eq(s.users.username, username));
    if (exists) {
      console.log(`- ${username} already exists, skipped`);
      if (isCaptainRank) captainId = exists.id;
      continue;
    }
    // 组别有启用中的 Platoon 时必须选一个：放进第一个（普通队员，不当 Leader）
    const [platoon] = await db
      .select({ id: s.platoons.id })
      .from(s.platoons)
      .where(and(eq(s.platoons.sectionId, rank.sectionId), eq(s.platoons.isActive, true)))
      .orderBy(asc(s.platoons.sortOrder), asc(s.platoons.id))
      .limit(1);
    const res = await createUser(actor, {
      platoonId: platoon?.id,
      username, email: `${username}@example.test`, fullName: `Test ${r.section === 'Officer' ? '' : r.section + ' '}${r.name}`.replace(/-/g, ' '),
      gender: 'male', dateOfBirth: DOB[r.section] ?? '2010-01-01', joinDate: '2024-01-01', idType: 'none',
      sectionId: rank.sectionId, rankId: rank.id, tempPassword: RANK_TEST_PASSWORD, guardians: [],
    } as never, meta);
    // 测试账号：不用第一次登入就改密码
    await db.update(s.users).set({ mustChangePassword: false }).where(eq(s.users.id, res!.id));
    if (isCaptainRank) captainId = res!.id;
    created.push(`${username} (${r.section} ${r.name})`);
  }

  if (captainId && !(await getCaptain())) {
    await appointFirstCaptain(actor, captainId, meta);
    console.log('Appointed t.officer.captain as Captain');
  } else if (captainId) {
    console.log('A Captain already exists, so t.officer.captain stays a regular officer');
  }
  console.log(`Created ${created.length} accounts:\n  ${created.join('\n  ')}`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Rank test accounts failed:', err instanceof Error ? err.message : err, (err as { fieldErrors?: unknown })?.fieldErrors ?? '');
  process.exit(1);
});
