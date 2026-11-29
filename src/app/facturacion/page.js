import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getAuthenticatedProfile } from '@/lib/auth';
import FacturacionClient from '@/components/FacturacionClient';

export const dynamic = 'force-dynamic';

export default async function FacturacionPage() {
  const { profile, reason } = await getAuthenticatedProfile();

  if (!profile) {
    redirect(reason === 'inactive' ? '/login?error=inactivo' : '/login');
  }

  return (
    <Suspense fallback={null}>
      <FacturacionClient profile={profile} />
    </Suspense>
  );
}
