import Link from 'next/link';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faUserCheck } from '@fortawesome/free-solid-svg-icons';
import type { CurrentUser } from '@/lib/server/auth/session';
import { markScope, platoonAttendance, viewsAll } from '@/lib/server/attendance/service';
import { scoreboard } from '@/lib/server/platoons/service';

/** 点名页下面的 Platoon 当年总结：Leader / Assistant 只看自己的 Platoon，军官看全部 */
export default async function PlatoonAttendanceSection({ user }: { user: CurrentUser }) {
  const marks = await markScope(user);
  if (!marks) return null;
  const [board, totals] = await Promise.all([scoreboard(undefined), platoonAttendance(user)]);
  const rows = board.platoons.filter((p) => p.isActive && (viewsAll(marks) || p.id === marks.platoonId));
  if (!rows.length) return null;

  return (
    <section aria-labelledby="platoon-attendance" className="card mt-6">
      <h2 id="platoon-attendance" className="card-heading">Platoon attendance {board.year}</h2>
      <ul className="divide-y divide-line-soft">
        {rows.map((p) => {
          const t = totals[p.id];
          const total = t ? t.present + t.late + t.absent : 0;
          return (
            <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
              <span className="flex-1 min-w-32 truncate font-medium">{p.name}</span>
              {/* 出席率 = (出席 + 迟到) / 已点名次数 */}
              {t && total ? (
                <span className="text-sm text-muted tabular-nums">
                  <span className="font-semibold text-fg">{Math.round(((t.present + t.late) / total) * 100)}%</span> · {t.present} present · {t.late} late · {t.absent} absent
                </span>
              ) : (
                <span className="text-sm text-muted">No attendance yet</span>
              )}
              <Link href={`/attendance?platoon=${p.id}`} className="btn-secondary min-h-9">
                <FontAwesomeIcon icon={faUserCheck} /> Take attendance
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
