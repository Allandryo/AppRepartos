import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

export async function GET() {
  const { profile, errorResponse } = await requireApiAuth();
  if (errorResponse) return errorResponse;
  return NextResponse.json({ profile });
}

export async function PATCH(request) {
  const { profile, errorResponse } = await requireApiAuth();
  if (errorResponse) return errorResponse;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  const nombre = typeof body.nombre === 'string' ? body.nombre.trim() : profile.nombre;
  const telefono =
    body.telefono === null || body.telefono === ''
      ? null
      : typeof body.telefono === 'string'
        ? body.telefono.trim()
        : profile.telefono;

  if (!nombre) {
    return NextResponse.json({ error: 'El nombre no puede estar vacío.' }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('profiles')
    .update({ nombre, telefono })
    .eq('id', profile.id)
    .select(
      'id, email, nombre, rol, entidad_id, telefono, activo, created_at, entidades:entidad_id(id, nombre, tipo, direccion, telefono, activo)'
    )
    .single();

  if (error) {
    return NextResponse.json({ error: 'No se pudo actualizar tu perfil.' }, { status: 500 });
  }

  return NextResponse.json({ profile: data });
}
