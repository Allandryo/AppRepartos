import { NextResponse } from 'next/server';
import { requireApiAuth, sanitizeEnvioForRole } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

const BASE_ENVIO_COLUMNS = [
  'id',
  'laboratorio_id',
  'clinica_id',
  'sentido',
  'created_by',
  'repartidor_id',
  'descripcion_protesis',
  'estado',
  'es_urgente',
  'motivo_cancelacion',
  'created_at',
  'picked_up_at',
  'delivered_at',
  'cancelled_at',
  'laboratorio:laboratorio_id(id, nombre, direccion, telefono, activo)',
  'clinica:clinica_id(id, nombre, direccion, telefono, activo)',
  'repartidor:repartidor_id(id, nombre, telefono)',
];

function isCreatorEntityAllowed(profile, envio) {
  if (profile.rol === 'admin') return true;
  if (
    profile.rol === 'laboratorio' &&
    envio.sentido === 'lab_a_clinica' &&
    envio.laboratorio_id === profile.entidad_id
  ) {
    return true;
  }
  if (
    profile.rol === 'clinica' &&
    envio.sentido === 'clinica_a_lab' &&
    envio.clinica_id === profile.entidad_id
  ) {
    return true;
  }
  return false;
}

export async function PATCH(request, context) {
  const { profile, errorResponse } = await requireApiAuth();
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: 'ID de envío obligatorio.' }, { status: 400 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  const action = body.action;
  const admin = createAdminClient();

  const { data: envio, error: lookupError } = await admin
    .from('envios')
    .select(
      'id, laboratorio_id, clinica_id, sentido, created_by, repartidor_id, descripcion_protesis, estado, es_urgente, tarifa_aplicada, clinica:clinica_id(id, tarifa_por_viaje)'
    )
    .eq('id', id)
    .maybeSingle();

  if (lookupError || !envio) {
    return NextResponse.json({ error: 'Envío no encontrado.' }, { status: 404 });
  }

  const selectColumns =
    profile.rol === 'laboratorio'
      ? BASE_ENVIO_COLUMNS.join(', ')
      : [...BASE_ENVIO_COLUMNS, 'tarifa_aplicada'].join(', ');

  // 1. EDITAR mientras estado = 'listo'
  if (action === 'editar') {
    if (!isCreatorEntityAllowed(profile, envio)) {
      return NextResponse.json(
        { error: 'No tienes permiso para editar este envío.' },
        { status: 403 }
      );
    }
    if (envio.estado !== 'listo') {
      return NextResponse.json(
        { error: 'Solo se puede editar un envío mientras está en estado Listo.' },
        { status: 409 }
      );
    }

    const updates = {};
    if (body.descripcion_protesis !== undefined) {
      const desc = String(body.descripcion_protesis).trim();
      if (!desc || desc.length > 1000) {
        return NextResponse.json(
          { error: 'La descripción debe tener entre 1 y 1000 caracteres.' },
          { status: 400 }
        );
      }
      updates.descripcion_protesis = desc;
    }
    if (typeof body.es_urgente === 'boolean') {
      updates.es_urgente = body.es_urgente;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No hay cambios para guardar.' }, { status: 400 });
    }

    const { data: updated, error: updateErr } = await admin
      .from('envios')
      .update(updates)
      .eq('id', id)
      .eq('estado', 'listo')
      .select(selectColumns);

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 400 });
    }
    if (!updated || updated.length === 0) {
      return NextResponse.json(
        { error: 'El envío cambió de estado mientras lo editabas.' },
        { status: 409 }
      );
    }

    return NextResponse.json({ envio: sanitizeEnvioForRole(updated[0], profile.rol) });
  }

  // 2. CANCELAR mientras estado = 'listo'
  if (action === 'cancelar') {
    if (!isCreatorEntityAllowed(profile, envio)) {
      return NextResponse.json(
        { error: 'No tienes permiso para cancelar este envío.' },
        { status: 403 }
      );
    }
    if (envio.estado !== 'listo') {
      return NextResponse.json(
        { error: 'Solo se puede cancelar un envío mientras está en estado Listo.' },
        { status: 409 }
      );
    }

    const motivo =
      typeof body.motivo_cancelacion === 'string' && body.motivo_cancelacion.trim()
        ? body.motivo_cancelacion.trim().slice(0, 500)
        : null;

    const { data: updated, error: cancelErr } = await admin
      .from('envios')
      .update({
        estado: 'cancelado',
        cancelled_at: new Date().toISOString(),
        motivo_cancelacion: motivo,
        tarifa_aplicada: null,
      })
      .eq('id', id)
      .eq('estado', 'listo')
      .select(selectColumns);

    if (cancelErr) {
      return NextResponse.json({ error: cancelErr.message }, { status: 400 });
    }
    if (!updated || updated.length === 0) {
      return NextResponse.json(
        { error: 'El envío ya fue recogido o cancelado.' },
        { status: 409 }
      );
    }

    return NextResponse.json({ envio: sanitizeEnvioForRole(updated[0], profile.rol) });
  }

  // 3. RECOGER (listo -> recogido, transición atómica)
  if (action === 'recoger') {
    if (profile.rol !== 'repartidor' && profile.rol !== 'admin') {
      return NextResponse.json(
        { error: 'Solo el repartidor o administrador puede recoger envíos.' },
        { status: 403 }
      );
    }

    const { data: updated, error: pickupErr } = await admin
      .from('envios')
      .update({
        estado: 'recogido',
        repartidor_id: profile.id,
        picked_up_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('estado', 'listo')
      .select(selectColumns);

    if (pickupErr) {
      return NextResponse.json({ error: pickupErr.message }, { status: 400 });
    }
    if (!updated || updated.length === 0) {
      return NextResponse.json(
        { error: 'Este envío ya fue recogido por otro repartidor o cancelado.' },
        { status: 409 }
      );
    }

    return NextResponse.json({ envio: sanitizeEnvioForRole(updated[0], profile.rol) });
  }

  // 4. ENTREGAR (recogido -> entregado, congela tarifa_aplicada)
  if (action === 'entregar') {
    if (profile.rol !== 'repartidor' && profile.rol !== 'admin') {
      return NextResponse.json(
        { error: 'Solo el repartidor o administrador puede entregar envíos.' },
        { status: 403 }
      );
    }
    if (profile.rol === 'repartidor' && envio.repartidor_id !== profile.id) {
      return NextResponse.json(
        { error: 'Solo puedes entregar envíos asignados a ti.' },
        { status: 403 }
      );
    }
    if (envio.estado !== 'recogido') {
      return NextResponse.json(
        { error: 'El envío debe estar en estado Recogido para marcarse como Entregado.' },
        { status: 409 }
      );
    }

    const tarifaCongelada =
      envio.tarifa_aplicada !== null && envio.tarifa_aplicada !== undefined
        ? Number(envio.tarifa_aplicada)
        : Number(envio.clinica?.tarifa_por_viaje);

    if (Number.isNaN(tarifaCongelada) || tarifaCongelada < 0) {
      return NextResponse.json(
        { error: 'La clínica no tiene una tarifa por viaje válida configurada.' },
        { status: 400 }
      );
    }

    let query = admin
      .from('envios')
      .update({
        estado: 'entregado',
        delivered_at: new Date().toISOString(),
        tarifa_aplicada: Math.round(tarifaCongelada * 100) / 100,
      })
      .eq('id', id)
      .eq('estado', 'recogido');

    if (profile.rol === 'repartidor') {
      query = query.eq('repartidor_id', profile.id);
    }

    const { data: updated, error: deliverErr } = await query.select(selectColumns);

    if (deliverErr) {
      return NextResponse.json({ error: deliverErr.message }, { status: 400 });
    }
    if (!updated || updated.length === 0) {
      return NextResponse.json(
        { error: 'No se pudo completar la entrega porque el estado del envío cambió.' },
        { status: 409 }
      );
    }

    return NextResponse.json({ envio: sanitizeEnvioForRole(updated[0], profile.rol) });
  }

  // 5. AJUSTAR TARIFA (con auditoría obligatoria)
  if (action === 'ajustar_tarifa') {
    if (envio.estado === 'cancelado') {
      return NextResponse.json(
        { error: 'No se puede ajustar la tarifa de un envío cancelado.' },
        { status: 400 }
      );
    }

    if (profile.rol === 'repartidor') {
      if (envio.estado !== 'recogido' || envio.repartidor_id !== profile.id) {
        return NextResponse.json(
          { error: 'Como repartidor solo puedes ajustar la tarifa de tus envíos en estado Recogido.' },
          { status: 403 }
        );
      }
    } else if (profile.rol !== 'admin') {
      return NextResponse.json(
        { error: 'No tienes permisos para ajustar tarifas.' },
        { status: 403 }
      );
    }

    const parsedTarifa = Number(body.tarifa_nueva);
    const motivo = typeof body.motivo === 'string' ? body.motivo.trim() : '';

    if (
      body.tarifa_nueva === '' ||
      body.tarifa_nueva === null ||
      body.tarifa_nueva === undefined ||
      Number.isNaN(parsedTarifa) ||
      parsedTarifa < 0
    ) {
      return NextResponse.json(
        { error: 'La nueva tarifa debe ser un número mayor o igual a 0.' },
        { status: 400 }
      );
    }

    if (!motivo) {
      return NextResponse.json(
        { error: 'Debes indicar un motivo obligatorio para el ajuste de tarifa.' },
        { status: 400 }
      );
    }

    const tarifaNueva = Math.round(parsedTarifa * 100) / 100;
    const tarifaAnterior =
      envio.tarifa_aplicada !== null && envio.tarifa_aplicada !== undefined
        ? Number(envio.tarifa_aplicada)
        : null;

    const { data: updated, error: updateTarifaErr } = await admin
      .from('envios')
      .update({ tarifa_aplicada: tarifaNueva })
      .eq('id', id)
      .neq('estado', 'cancelado')
      .select(selectColumns);

    if (updateTarifaErr || !updated || updated.length === 0) {
      return NextResponse.json(
        { error: updateTarifaErr?.message || 'No se pudo actualizar la tarifa del envío.' },
        { status: 400 }
      );
    }

    const { error: auditErr } = await admin.from('envios_tarifa_audit').insert({
      envio_id: id,
      tarifa_anterior: tarifaAnterior,
      tarifa_nueva: tarifaNueva,
      corregida_por: profile.id,
      motivo,
    });

    if (auditErr) {
      return NextResponse.json(
        { error: `Tarifa actualizada pero falló el registro de auditoría: ${auditErr.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({ envio: sanitizeEnvioForRole(updated[0], profile.rol) });
  }

  return NextResponse.json({ error: 'Acción no reconocida.' }, { status: 400 });
}
