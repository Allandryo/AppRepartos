import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

function parseTarifa(value) {
  if (!['string', 'number'].includes(typeof value) || !/^\d+(?:\.\d{1,2})?$/.test(String(value))) return null;
  const amount = Number(value);
  return amount <= 9999999.99 ? amount : null;
}

function invalidTarifa() {
  return NextResponse.json(
    { error: 'Introduce la tarifa por prótesis del laboratorio entre 0 y 9.999.999,99 €, con hasta dos decimales.' },
    { status: 400 }
  );
}

export async function GET(request) {
  const { errorResponse } = await requireApiAuth(['admin']);
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const tipo = searchParams.get('tipo');
  const activoParam = searchParams.get('activo');

  const admin = createAdminClient();
  let query = admin
    .from('entidades')
    .select('id, nombre, tipo, direccion, telefono, tarifa_por_protesis, activo, created_at')
    .order('activo', { ascending: false })
    .order('nombre', { ascending: true });

  if (tipo === 'clinica' || tipo === 'laboratorio') {
    query = query.eq('tipo', tipo);
  }
  if (activoParam === 'true') {
    query = query.eq('activo', true);
  } else if (activoParam === 'false') {
    query = query.eq('activo', false);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: 'Error al listar entidades.' }, { status: 500 });
  }

  return NextResponse.json({ entidades: data });
}

export async function POST(request) {
  const { errorResponse } = await requireApiAuth(['admin']);
  if (errorResponse) return errorResponse;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  const nombre = typeof body.nombre === 'string' ? body.nombre.trim() : '';
  const tipo = body.tipo;
  const direccion = typeof body.direccion === 'string' ? body.direccion.trim() : '';
  const telefono = typeof body.telefono === 'string' ? body.telefono.trim() : '';

  if (!nombre || !direccion || !telefono) {
    return NextResponse.json(
      { error: 'Nombre, dirección y teléfono son obligatorios.' },
      { status: 400 }
    );
  }

  if (tipo !== 'clinica' && tipo !== 'laboratorio') {
    return NextResponse.json(
      { error: 'Tipo inválido. Debe ser clinica o laboratorio.' },
      { status: 400 }
    );
  }

  let tarifaPorProtesis = null;
  if (tipo === 'laboratorio') {
    tarifaPorProtesis = parseTarifa(body.tarifa_por_protesis);
    if (tarifaPorProtesis === null) return invalidTarifa();
  } else if (body.tarifa_por_protesis != null) {
    return NextResponse.json({ error: 'Las tarifas se asignan a laboratorios.' }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('entidades')
    .insert({
      nombre,
      tipo,
      direccion,
      telefono,
      tarifa_por_protesis: tarifaPorProtesis,
      activo: true,
    })
    .select('id, nombre, tipo, direccion, telefono, tarifa_por_protesis, activo, created_at')
    .single();

  if (error) {
    return NextResponse.json({ error: `No se pudo crear la entidad: ${error.message}` }, { status: 400 });
  }

  return NextResponse.json({ entidad: data }, { status: 201 });
}

export async function PATCH(request) {
  const { errorResponse } = await requireApiAuth(['admin']);
  if (errorResponse) return errorResponse;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  const { id } = body;
  if (!id) {
    return NextResponse.json({ error: 'El id de la entidad es obligatorio.' }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: existing, error: lookupError } = await admin
    .from('entidades')
    .select('id, nombre, tipo, direccion, telefono, tarifa_por_protesis, activo')
    .eq('id', id)
    .maybeSingle();

  if (lookupError || !existing) {
    return NextResponse.json({ error: 'Entidad no encontrada.' }, { status: 404 });
  }

  if (body.tipo && body.tipo !== existing.tipo) {
    return NextResponse.json(
      { error: 'El tipo de entidad es inmutable tras su creación.' },
      { status: 400 }
    );
  }

  const updates = {};
  if (body.nombre !== undefined) {
    const val = String(body.nombre).trim();
    if (!val) return NextResponse.json({ error: 'El nombre no puede quedar vacío.' }, { status: 400 });
    updates.nombre = val;
  }
  if (body.direccion !== undefined) {
    const val = String(body.direccion).trim();
    if (!val) return NextResponse.json({ error: 'La dirección no puede quedar vacía.' }, { status: 400 });
    updates.direccion = val;
  }
  if (body.telefono !== undefined) {
    const val = String(body.telefono).trim();
    if (!val) return NextResponse.json({ error: 'El teléfono no puede quedar vacío.' }, { status: 400 });
    updates.telefono = val;
  }
  if (typeof body.activo === 'boolean') {
    updates.activo = body.activo;
  }
  if (body.tarifa_por_protesis !== undefined) {
    if (existing.tipo !== 'laboratorio') {
      return NextResponse.json({ error: 'Las tarifas se asignan a laboratorios.' }, { status: 400 });
    }
    const tarifa = parseTarifa(body.tarifa_por_protesis);
    if (tarifa === null) return invalidTarifa();
    updates.tarifa_por_protesis = tarifa;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No hay cambios válidos para aplicar.' }, { status: 400 });
  }

  const { data, error } = await admin
    .from('entidades')
    .update(updates)
    .eq('id', id)
    .select('id, nombre, tipo, direccion, telefono, tarifa_por_protesis, activo, created_at')
    .single();

  if (error) {
    return NextResponse.json({ error: `No se pudo actualizar la entidad: ${error.message}` }, { status: 400 });
  }

  return NextResponse.json({ entidad: data });
}
