import { cantidadValida } from '@/lib/protesis';
import { NextResponse } from 'next/server';
import { requireApiAuth, sanitizeEnvioForRole } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { getMadridDaysAgoUtcIso } from '@/lib/dates';
import { notifyNewEnvioToCouriers } from '@/lib/push';

const VALID_STATES = ['listo', 'recogido', 'entregado', 'cancelado', 'todos'];

const BASE_ENVIO_COLUMNS = [
  'id',
  'laboratorio_id',
  'clinica_id',
  'sentido',
  'created_by',
  'repartidor_id',
  'descripcion_protesis',
  'cantidad_protesis',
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

export async function GET(request) {
  const { profile, errorResponse } = await requireApiAuth();
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const rawEstado = searchParams.get('estado') || 'listo';
  const estado = VALID_STATES.includes(rawEstado) ? rawEstado : 'listo';
  const includeCounterparts = searchParams.get('includeCounterparts') === '1';

  const selectColumns =
    profile.rol === 'clinica'
      ? BASE_ENVIO_COLUMNS.join(', ')
      : [...BASE_ENVIO_COLUMNS, 'tarifa_aplicada'].join(', ');

  const admin = createAdminClient();
  let query = admin.from('envios').select(selectColumns);

  // Filtro estricto por rol
  if (profile.rol === 'laboratorio') {
    query = query.eq('laboratorio_id', profile.entidad_id);
  } else if (profile.rol === 'clinica') {
    query = query.eq('clinica_id', profile.entidad_id);
  } else if (profile.rol === 'repartidor') {
    if (estado === 'listo') {
      query = query.eq('estado', 'listo');
    } else if (estado === 'todos') {
      query = query.or(`estado.eq.listo,repartidor_id.eq.${profile.id}`);
    } else {
      query = query.eq('repartidor_id', profile.id);
    }
  }

  // Filtro de estado y ventana de 7 días en Europe/Madrid para cola operativa
  if (estado !== 'todos') {
    query = query.eq('estado', estado);
  }

  if (estado === 'entregado') {
    query = query
      .gte('delivered_at', getMadridDaysAgoUtcIso(7))
      .order('delivered_at', { ascending: false });
  } else if (estado === 'cancelado') {
    query = query
      .gte('cancelled_at', getMadridDaysAgoUtcIso(7))
      .order('cancelled_at', { ascending: false });
  } else {
    query = query
      .order('es_urgente', { ascending: false })
      .order('created_at', { ascending: false });
  }

  query = query.limit(100);

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: 'Error al consultar la cola de envíos.' }, { status: 500 });
  }

  const sanitized = (data || []).map((item) => sanitizeEnvioForRole(item, profile.rol));

  let counterparts = undefined;
  if (includeCounterparts) {
    if (profile.rol === 'laboratorio') {
      const { data: clinicas } = await admin
        .from('entidades')
        .select('id, nombre, tipo, direccion, telefono')
        .eq('tipo', 'clinica')
        .eq('activo', true)
        .order('nombre', { ascending: true });
      const { data: laboratorio, error: tarifaError } = await admin.from('entidades')
        .select('tarifa_por_protesis').eq('id', profile.entidad_id).single();
      if (tarifaError) return NextResponse.json({ error: 'Error al consultar la tarifa del laboratorio.' }, { status: 500 });
      counterparts = { clinicas: clinicas || [], tarifaPropia: laboratorio.tarifa_por_protesis };
    } else if (profile.rol === 'clinica') {
      const { data: labs } = await admin
        .from('entidades')
        .select('id, nombre, tipo, direccion, telefono')
        .eq('tipo', 'laboratorio')
        .eq('activo', true)
        .order('nombre', { ascending: true });
      counterparts = { laboratorios: labs || [] };
    } else if (profile.rol === 'admin') {
      const { data: ents } = await admin
        .from('entidades')
        .select('id, nombre, tipo, direccion, telefono, tarifa_por_protesis')
        .eq('activo', true)
        .order('nombre', { ascending: true });
      counterparts = {
        clinicas: (ents || []).filter((e) => e.tipo === 'clinica'),
        laboratorios: (ents || []).filter((e) => e.tipo === 'laboratorio'),
      };
    }
  }

  return NextResponse.json({
    envios: sanitized,
    ...(counterparts ? { counterparts } : {}),
  });
}

export async function POST(request) {
  const { profile, errorResponse } = await requireApiAuth(['laboratorio', 'clinica', 'admin']);
  if (errorResponse) return errorResponse;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  const descripcion =
    typeof body.descripcion_protesis === 'string' ? body.descripcion_protesis.trim() : '';
  const cantidad = body.cantidad_protesis === undefined ? 1 : body.cantidad_protesis;
  if (!cantidadValida(cantidad)) {
    return NextResponse.json({ error: 'Selecciona entre 1 y 10 prótesis.' }, { status: 400 });
  }
  const esUrgente = Boolean(body.es_urgente);

  if (!descripcion) {
    return NextResponse.json(
      { error: 'La descripción de la prótesis o trabajo es obligatoria.' },
      { status: 400 }
    );
  }
  if (descripcion.length > 1000) {
    return NextResponse.json(
      { error: 'La descripción no puede superar 1000 caracteres.' },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  let sentido;
  let laboratorioId;
  let clinicaId;

  if (profile.rol === 'laboratorio') {
    if (!profile.entidades?.activo) {
      return NextResponse.json(
        { error: 'Tu laboratorio está dado de baja y no puede emitir avisos.' },
        { status: 403 }
      );
    }
    sentido = 'lab_a_clinica';
    laboratorioId = profile.entidad_id;
    clinicaId = body.clinica_id;
    if (!clinicaId) {
      return NextResponse.json({ error: 'Debes seleccionar una clínica destino.' }, { status: 400 });
    }
  } else if (profile.rol === 'clinica') {
    if (!profile.entidades?.activo) {
      return NextResponse.json(
        { error: 'Tu clínica está dada de baja y no puede solicitar recogidas.' },
        { status: 403 }
      );
    }
    sentido = 'clinica_a_lab';
    clinicaId = profile.entidad_id;
    laboratorioId = body.laboratorio_id;
    if (!laboratorioId) {
      return NextResponse.json(
        { error: 'Debes seleccionar un laboratorio destino.' },
        { status: 400 }
      );
    }
  } else {
    // admin
    sentido = body.sentido;
    laboratorioId = body.laboratorio_id;
    clinicaId = body.clinica_id;
    if (sentido !== 'lab_a_clinica' && sentido !== 'clinica_a_lab') {
      return NextResponse.json({ error: 'Sentido de envío inválido.' }, { status: 400 });
    }
    if (!laboratorioId || !clinicaId) {
      return NextResponse.json(
        { error: 'Debes indicar laboratorio y clínica activos.' },
        { status: 400 }
      );
    }
  }

  // Verificar que laboratorio y clínica existen, coinciden en tipo y están activos
  const { data: entities, error: entErr } = await admin
    .from('entidades')
    .select('id, tipo, activo')
    .in('id', [laboratorioId, clinicaId]);

  if (entErr || !entities || entities.length !== 2) {
    return NextResponse.json(
      { error: 'Laboratorio o clínica no válidos.' },
      { status: 400 }
    );
  }

  const labEntity = entities.find((e) => e.id === laboratorioId);
  const cliEntity = entities.find((e) => e.id === clinicaId);

  if (!labEntity || labEntity.tipo !== 'laboratorio' || !labEntity.activo) {
    return NextResponse.json(
      { error: 'El laboratorio seleccionado no está activo o es inválido.' },
      { status: 400 }
    );
  }
  if (!cliEntity || cliEntity.tipo !== 'clinica' || !cliEntity.activo) {
    return NextResponse.json(
      { error: 'La clínica seleccionada no está activa o es inválida.' },
      { status: 400 }
    );
  }

  const selectColumns =
    profile.rol === 'clinica'
      ? BASE_ENVIO_COLUMNS.join(', ')
      : [...BASE_ENVIO_COLUMNS, 'tarifa_aplicada'].join(', ');

  const { data: created, error: insertErr } = await admin
    .from('envios')
    .insert({
      laboratorio_id: laboratorioId,
      clinica_id: clinicaId,
      sentido,
      created_by: profile.id,
      descripcion_protesis: descripcion,
      cantidad_protesis: cantidad,
      estado: 'listo',
      es_urgente: esUrgente,
    })
    .select(selectColumns)
    .single();

  if (insertErr || !created) {
    return NextResponse.json(
      { error: `No se pudo crear el envío: ${insertErr?.message || 'error'}` },
      { status: 400 }
    );
  }

  // Despacho Web Push best-effort tras el commit en BD
  await notifyNewEnvioToCouriers({
    envioId: created.id,
    esUrgente: created.es_urgente,
  });

  return NextResponse.json(
    { envio: sanitizeEnvioForRole(created, profile.rol) },
    { status: 201 }
  );
}
