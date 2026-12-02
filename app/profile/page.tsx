import type { Metadata } from 'next';
import { requireUser } from '@/lib/server/auth/session';
import { getOwnProfile } from '@/lib/server/users/profile';
import { memberAttendance } from '@/lib/server/attendance/service';
import AttendanceCard from '@/app/components/attendance-card';
import ProfileForm from './profile-form';

export const metadata: Metadata = { title: 'My profile - BB6th Sibu' };

export default async function ProfilePage() {
  const user = await requireUser();
  const [p, attendance] = await Promise.all([getOwnProfile(user), user.isSuperadmin ? null : memberAttendance(user.id)]);
  return (
    <>
      <ProfileForm profile={p} />
      {/* 本人可以看自己的点名记录 */}
      {attendance && <div className="max-w-3xl mx-auto mt-4"><AttendanceCard a={attendance} title="My attendance" /></div>}
    </>
  );
}
