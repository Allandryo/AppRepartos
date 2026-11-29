import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getAuthenticatedProfile } from '@/lib/auth';
import BoardClient from '@/components/BoardClient';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const { profile, reason } = await getAuthenticatedProfile();

  if (!profile) {
    if (reason === 'inactive') {
      redirect('/login?error=inactivo');
    }
    redirect('/login');
  }

  return (
    <Suspense fallback={null}>
      <BoardClient profile={profile} />
    </Suspense>
  );
}
