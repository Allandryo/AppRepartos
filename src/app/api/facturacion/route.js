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
  const filterClinicaId = searchParams.get('clinicaId') || '';
  const filterEstado = searchParams.get('estado') || '';

  let range;
  try {
    range = getMadridMonthUtcRange(rawMes);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }

  const admin = createAdminClient();

  // 1. Resumen mensual de facturación (nunca visible para laboratorio)
  let resumenClinicas = [];
  let totalViajesMes = 0;
  let totalImporteMes = 0;
  let totalHistoricoEntregados = null;
  let auditLogs = [];

  if (profile.rol !== 'laboratorio') {
    let billingQuery = admin
      .from('envios')
      .select('id, clinica_id, tarifa_aplicada, clinica:clinica_id(id, nombre, activo)')
      .eq('estado', 'entregado')
      .gte('delivered_at', range.startUtc)
      .lt('delivered_at', range.endUtc);

    if (profile.rol === 'clinica') {
      billingQuery = billingQuery.eq('clinica_id', profile.entidad_id);
    } else if (profile.rol === 'repartidor') {
      billingQuery = billingQuery.eq('repartidor_id', profile.id);
    } else if (profile.rol === 'admin' && filterClinicaId) {
      billingQuery = billingQuery.eq('clinica_id', filterClinicaId);
    }

    const { data: deliveredRows, error: billingErr } = await billingQuery;
    if (billingErr) {
      return NextResponse.json(
        { error: 'Error al calcular la facturación mensual.' },
        { status: 500 }
      );
    }

    const mapByClinica = new Map();

    // Para admin, precargar clínicas activas aunque tengan 0 viajes este mes
    if (profile.rol === 'admin' && !filterClinicaId) {
      const { data: activeClinicas } = await admin
        .from('entidades')
        .select('id, nombre, activo')
        .eq('tipo', 'clinica')
        .eq('activo', true)
        .order('nombre', { ascending: true });

      for (const c of activeClinicas || []) {
        mapByClinica.set(c.id, {
          clinica_id: c.id,
          clinica_nombre: c.nombre,
          viajes: 0,
          importe: 0,
        });
      }
    }

    for (const row of deliveredRows || []) {
      const fee = Number(row.tarifa_aplicada || 0);
      totalViajesMes += 1;
      totalImporteMes += fee;

      const existing = mapByClinica.get(row.clinica_id) || {
        clinica_id: row.clinica_id,
        clinica_nombre: row.clinica?.nombre || 'Clínica',
        viajes: 0,
        importe: 0,
      };
      existing.viajes += 1;
      existing.importe = Math.round((existing.importe + fee) * 100) / 100;
      mapByClinica.set(row.clinica_id, existing);
    }

    resumenClinicas = Array.from(mapByClinica.values()).sort((a, b) =>
      a.clinica_nombre.localeCompare(b.clinica_nombre, 'es')
    );
    totalImporteMes = Math.round(totalImporteMes * 100) / 100;

    if (profile.rol === 'clinica') {
      const { count } = await admin
        .from('envios')
        .select('id', { count: 'exact', head: true })
        .eq('clinica_id', profile.entidad_id)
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
    profile.rol === 'laboratorio'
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

  if (filterClinicaId && (profile.rol === 'admin' || profile.rol === 'repartidor')) {
    historyQuery = historyQuery.eq('clinica_id', filterClinicaId);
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

  // Lista de clínicas para filtro en UI (admin / repartidor)
  let clinicasFiltro = [];
  if (profile.rol === 'admin' || profile.rol === 'repartidor') {
    const { data: clinicas } = await admin
      .from('entidades')
      .select('id, nombre')
      .eq('tipo', 'clinica')
      .order('nombre', { ascending: true });
    clinicasFiltro = clinicas || [];
  }

  return NextResponse.json({
    mes: range.yearMonth,
    mesLabel: range.label,
    role: profile.rol,
    resumen:
      profile.rol === 'laboratorio'
        ? null
        : {
            totalViajesMes,
            totalImporteMes,
            totalHistoricoEntregados,
            porClinica: resumenClinicas,
          },
    historial: {
      items: sanitizedHistory,
      page,
      pageSize: PAGE_SIZE,
      total: historyCount || 0,
      totalPages: Math.max(1, Math.ceil((historyCount || 0) / PAGE_SIZE)),
    },
    auditLogs,
    clinicasFiltro,
  });
}
