import { NextResponse } from 'next/server';
import { requireApiAuth, sanitizeEnvioForRole } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { getCurrentMadridYearMonth, getMadridMonthUtcRange } from '@/lib/dates';

const PAGE_SIZE = 25;

const HISTORY_BASE_COLUMNS = [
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
  'laboratorio:laboratorio_id(id, nombre)',
  'clinica:clinica_id(id, nombre)',
  'repartidor:repartidor_id(id, nombre)',
];

export async function GET(request) {
  const { profile, errorResponse } = await requireApiAuth();
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const rawMes = searchParams.get('mes') || getCurrentMadridYearMonth();
  const rawPage = Number(searchParams.get('page') || 1);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const filterLaboratorioId = searchParams.get('laboratorioId') || '';
  const filterEstado = searchParams.get('estado') || '';

  let range;
  try {
    range = getMadridMonthUtcRange(rawMes);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }

  const admin = createAdminClient();

  // 1. Resumen mensual de facturación (nunca visible para clínicas)
  let resumenLaboratorios = [];
  let totalViajesMes = 0;
  let totalImporteMes = 0;
  let totalHistoricoEntregados = null;
  let auditLogs = [];

  if (profile.rol !== 'clinica') {
    const { data: deliveredRows, error: billingErr } = await admin.rpc('resumen_envios_laboratorio', {
      p_inicio: range.startUtc,
      p_fin: range.endUtc,
      p_laboratorio_id: profile.rol === 'laboratorio' ? profile.entidad_id : filterLaboratorioId || null,
      p_repartidor_id: profile.rol === 'repartidor' ? profile.id : null,
    });
    if (billingErr) {
      return NextResponse.json(
        { error: 'Error al calcular la facturación mensual.' },
        { status: 500 }
      );
    }

    const mapByLaboratorio = new Map();

    // Para admin, precargar laboratorios activos aunque tengan 0 viajes este mes
    if (profile.rol === 'admin' && !filterLaboratorioId) {
      const { data: activeLaboratorios } = await admin
        .from('entidades')
        .select('id, nombre, activo')
        .eq('tipo', 'laboratorio')
        .eq('activo', true)
        .order('nombre', { ascending: true });

      for (const c of activeLaboratorios || []) {
        mapByLaboratorio.set(c.id, {
          laboratorio_id: c.id,
          laboratorio_nombre: c.nombre,
          viajes: 0,
          importe: 0,
        });
      }
    }

    for (const row of deliveredRows || []) {
      const viajes = Number(row.viajes);
      const importe = Number(row.importe);
      totalViajesMes += viajes;
      totalImporteMes += importe;
      mapByLaboratorio.set(row.laboratorio_id, { ...row, viajes, importe });
    }

    resumenLaboratorios = Array.from(mapByLaboratorio.values()).sort((a, b) =>
      a.laboratorio_nombre.localeCompare(b.laboratorio_nombre, 'es')
    );
    totalImporteMes = Math.round(totalImporteMes * 100) / 100;

    if (profile.rol === 'laboratorio') {
      const { count } = await admin
        .from('envios')
        .select('id', { count: 'exact', head: true })
        .eq('laboratorio_id', profile.entidad_id)
        .eq('estado', 'entregado');
      totalHistoricoEntregados = count || 0;
    }

    if (profile.rol === 'admin') {
      const { data: audits } = await admin
        .from('envios_tarifa_audit')
        .select(
          'id, envio_id, tarifa_anterior, tarifa_nueva, corregida_at, motivo, usuario:corregida_por(nombre)'
        )
        .order('corregida_at', { ascending: false })
        .limit(20);
      auditLogs = audits || [];
    }
  }

  // 2. Historial paginado (25 por página)
  const from = (page - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  const historyCols =
    profile.rol === 'clinica'
      ? HISTORY_BASE_COLUMNS.join(', ')
      : [...HISTORY_BASE_COLUMNS, 'tarifa_aplicada'].join(', ');

  let historyQuery = admin.from('envios').select(historyCols, { count: 'exact' });

  if (profile.rol === 'laboratorio') {
    historyQuery = historyQuery.eq('laboratorio_id', profile.entidad_id);
  } else if (profile.rol === 'clinica') {
    historyQuery = historyQuery.eq('clinica_id', profile.entidad_id);
  } else if (profile.rol === 'repartidor') {
    historyQuery = historyQuery.eq('repartidor_id', profile.id);
  }

  if (filterLaboratorioId && (profile.rol === 'admin' || profile.rol === 'repartidor')) {
    historyQuery = historyQuery.eq('laboratorio_id', filterLaboratorioId);
  }
  if (['listo', 'recogido', 'entregado', 'cancelado'].includes(filterEstado)) {
    historyQuery = historyQuery.eq('estado', filterEstado);
  }

  // Filtrar historial por rango del mes sobre created_at (o delivered_at si se filtra entregado)
  if (filterEstado === 'entregado') {
    historyQuery = historyQuery
      .gte('delivered_at', range.startUtc)
      .lt('delivered_at', range.endUtc)
      .order('delivered_at', { ascending: false });
  } else {
    historyQuery = historyQuery
      .gte('created_at', range.startUtc)
      .lt('created_at', range.endUtc)
      .order('created_at', { ascending: false });
  }

  historyQuery = historyQuery.range(from, to);

  const { data: historyRows, count: historyCount, error: historyErr } = await historyQuery;
  if (historyErr) {
    return NextResponse.json({ error: 'Error al consultar el historial.' }, { status: 500 });
  }

  const sanitizedHistory = (historyRows || []).map((row) =>
    sanitizeEnvioForRole(row, profile.rol)
  );

  // Lista de laboratorios para filtro en UI (admin / repartidor)
  let laboratoriosFiltro = [];
  if (profile.rol === 'admin' || profile.rol === 'repartidor') {
    const { data: laboratorios } = await admin
      .from('entidades')
      .select('id, nombre')
      .eq('tipo', 'laboratorio')
      .order('nombre', { ascending: true });
    laboratoriosFiltro = laboratorios || [];
  }

  return NextResponse.json({
    mes: range.yearMonth,
    mesLabel: range.label,
    role: profile.rol,
    resumen:
      profile.rol === 'clinica'
        ? null
        : {
            totalViajesMes,
            totalImporteMes,
            totalHistoricoEntregados,
            porLaboratorio: resumenLaboratorios,
          },
    historial: {
      items: sanitizedHistory,
      page,
      pageSize: PAGE_SIZE,
      total: historyCount || 0,
      totalPages: Math.max(1, Math.ceil((historyCount || 0) / PAGE_SIZE)),
    },
    auditLogs,
    laboratoriosFiltro,
  });
}
