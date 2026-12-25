import { getCurrentUser } from '@/lib/server/auth/session';
import { getProposalCertificate } from '@/lib/server/awards/proposals';

// 查看申请附上的证书：只有申请人本人和可以管理奖项的军官
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.mustChangePassword) return new Response('Please sign in.', { status: 401 });
  const png = await getProposalCertificate(user, (await params).id);
  // 没有权限和不存在一律回 404，不透露有没有这份申请
  if (!png) return new Response('Certificate not found.', { status: 404 });
  return new Response(new Uint8Array(png), {
    headers: {
      'Content-Type': 'image/png',
      'Content-Disposition': 'inline; filename="certificate.png"',
      'Cache-Control': 'private, no-store',
    },
  });
}
