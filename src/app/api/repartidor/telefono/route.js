import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

export async function GET(request) {
  const { errorResponse } = await requireApiAuth();
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const envioId = searchParams.get('envioId');

  const admin = createAdminClient();

  if (envioId) {
    const { data: envio } = await admin
      .from('envios')
      .select('id, estado, repartidor_id')
      .eq('id', envioId)
      .maybeSingle();

    if (envio && envio.estado === 'recogido' && envio.repartidor_id) {
      const { data: assigned } = await admin
        .from('profiles')
        .select('nombre, telefono, activo')
        .eq('id', envio.repartidor_id)
        .eq('activo', true)
        .maybeSingle();

      if (assigned?.telefono) {
        return NextResponse.json({
          telefono: assigned.telefono,
          nombre: assigned.nombre,
          fuente: 'asignado',
        });
      }
    }
  }

  const { data: fallback, error } = await admin
    .from('profiles')
    .select('nombre, telefono')
    .eq('rol', 'repartidor')
    .eq('activo', true)
    .not('telefono', 'is', null)
    .neq('telefono', '')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: 'Error al consultar teléfono del repartidor.' },
      { status: 500 }
    );
  }

  return NextResponse.json({
    telefono: fallback?.telefono || null,
    nombre: fallback?.nombre || null,
    fuente: fallback?.telefono ? 'general' : null,
  });
}
