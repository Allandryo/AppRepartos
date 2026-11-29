import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getAuthenticatedProfile } from '@/lib/auth';
import AdminClient from '@/components/AdminClient';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const { profile, reason } = await getAuthenticatedProfile();

  if (!profile) {
    redirect(reason === 'inactive' ? '/login?error=inactivo' : '/login');
  }
  if (profile.rol !== 'admin') {
    redirect('/');
  }

  return (
    <Suspense fallback={null}>
      <AdminClient profile={profile} />
    </Suspense>
  );
}
