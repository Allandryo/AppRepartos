import { NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { requireApiAuth } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

export async function POST(request) {
  const { profile, errorResponse } = await requireApiAuth();
  if (errorResponse) return errorResponse;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

  if (!currentPassword) {
    return NextResponse.json(
      { error: 'Introduce tu contraseña actual.' },
      { status: 400 }
    );
  }

  if (newPassword.length < 6) {
    return NextResponse.json(
      { error: 'La nueva contraseña debe tener al menos 6 caracteres.' },
      { status: 400 }
    );
  }

  if (newPassword === currentPassword) {
    return NextResponse.json(
      { error: 'La nueva contraseña debe ser distinta a la actual.' },
      { status: 400 }
    );
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return NextResponse.json(
      { error: 'Falta configuración de Supabase en el servidor.' },
      { status: 500 }
    );
  }

  const verifier = createSupabaseClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { error: verifyErr } = await verifier.auth.signInWithPassword({
    email: profile.email,
    password: currentPassword,
  });

  if (verifyErr) {
    return NextResponse.json(
      { error: 'La contraseña actual no es correcta.' },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { error: updateErr } = await admin.auth.admin.updateUserById(profile.id, {
    password: newPassword,
  });

  if (updateErr) {
    return NextResponse.json(
      { error: `No se pudo cambiar la contraseña: ${updateErr.message}` },
      { status: 400 }
    );
  }

  return NextResponse.json({ ok: true });
}
