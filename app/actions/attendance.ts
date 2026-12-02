'use server';

import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/server/auth/session';
import { toActionError, type ActionResult } from '@/lib/server/errors';
import { getRequestMeta } from '@/lib/server/request';
import * as svc from '@/lib/server/attendance/service';

// 权限和范围检查在服务层
export async function saveAttendanceAction(date: string, changes: svc.AttendanceChange[]): Promise<ActionResult> {
  try {
    await svc.saveAttendance(await requireUser(), date, changes, await getRequestMeta());
    revalidatePath('/attendance');
    return { ok: true };
  } catch (err) {
    return toActionError(err);
  }
}
