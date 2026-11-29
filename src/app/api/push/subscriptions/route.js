import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

export async function POST(request) {
  const { profile, errorResponse } = await requireApiAuth(['repartidor', 'admin']);
  if (errorResponse) return errorResponse;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
  const p256dh = typeof body.keys?.p256dh === 'string' ? body.keys.p256dh.trim() : '';
  const auth = typeof body.keys?.auth === 'string' ? body.keys.auth.trim() : '';
  const userAgent =
    typeof body.userAgent === 'string'
      ? body.userAgent.slice(0, 255)
      : request.headers.get('user-agent')?.slice(0, 255) || null;

  if (!endpoint || !p256dh || !auth) {
    return NextResponse.json(
      { error: 'Suscripción push incompleta (endpoint, p256dh y auth son obligatorios).' },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('push_subscriptions')
    .upsert(
      {
        user_id: profile.id,
        endpoint,
        p256dh,
        auth,
        user_agent: userAgent,
      },
      { onConflict: 'user_id,endpoint' }
    )
    .select('id, endpoint, updated_at')
    .single();

  if (error) {
    return NextResponse.json(
      { error: `No se pudo guardar la suscripción push: ${error.message}` },
      { status: 400 }
    );
  }

  return NextResponse.json({ subscription: data }, { status: 201 });
}

export async function DELETE(request) {
  const { profile, errorResponse } = await requireApiAuth();
  if (errorResponse) return errorResponse;

  let endpoint = null;
  try {
    const body = await request.json();
    if (typeof body?.endpoint === 'string' && body.endpoint.trim()) {
      endpoint = body.endpoint.trim();
    }
  } catch {
    // Cuerpo vacío permitido para borrar todas las suscripciones del usuario
  }

  const admin = createAdminClient();
  let query = admin.from('push_subscriptions').delete().eq('user_id', profile.id);
  if (endpoint) {
    query = query.eq('endpoint', endpoint);
  }

  const { error } = await query;
  if (error) {
    return NextResponse.json(
      { error: 'No se pudo eliminar la suscripción push.' },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
