'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { formatEuro, formatMadridDateTime, getCurrentMadridYearMonth } from '@/lib/dates';
import AppShell from '@/components/AppShell';
import Modal from '@/components/Modal';
import styles from '@/app/facturacion/facturacion.module.css';

const STATUS_LABELS = {
  listo: 'Listo',
  recogido: 'Recogido',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
};

export default function FacturacionClient({ profile }) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [mes, setMes] = useState(searchParams.get('mes') || getCurrentMadridYearMonth());
  const [page, setPage] = useState(Math.max(1, Number(searchParams.get('page') || 1)));
  const [laboratorioId, setLaboratorioId] = useState(searchParams.get('laboratorioId') || '');
  const [estado, setEstado] = useState(searchParams.get('estado') || '');

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(true);
  const [feedback, setFeedback] = useState(null);

  // Modal ajuste tarifa (solo admin desde historial)
  const [adjustingRow, setAdjustingRow] = useState(null);
  const [tarifaNueva, setTarifaNueva] = useState('');
  const [motivoTarifa, setMotivoTarifa] = useState('');
  const [modalError, setModalError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const syncQuery = useCallback(
    (next) => {
      const params = new URLSearchParams();
      params.set('mes', next.mes);
      params.set('page', String(next.page));
      if (next.laboratorioId) params.set('laboratorioId', next.laboratorioId);
      if (next.estado) params.set('estado', next.estado);
      router.replace(`/facturacion?${params.toString()}`, { scroll: false });
    },
    [router]
  );

  const loadBilling = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        mes,
        page: String(page),
      });
      if (laboratorioId) qs.set('laboratorioId', laboratorioId);
      if (estado) qs.set('estado', estado);

      const res = await fetch(`/api/facturacion?${qs.toString()}`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: json.error || 'Error al cargar facturación.' });
        return;
      }
      setData(json);
    } catch {
      setFeedback({ type: 'error', text: 'Error de red al consultar facturación.' });
    } finally {
      setLoading(false);
    }
  }, [mes, page, laboratorioId, estado]);

  useEffect(() => {
    loadBilling();
  }, [loadBilling]);

  async function handleAdjustFeeSubmit(e) {
    e.preventDefault();
    if (!adjustingRow) return;
    setModalError('');

    const parsed = Number(tarifaNueva);
    if (tarifaNueva === '' || Number.isNaN(parsed) || parsed < 0) {
      setModalError('Introduce una tarifa válida (>= 0).');
      return;
    }
    if (!motivoTarifa.trim()) {
      setModalError('El motivo es obligatorio para registrar la auditoría.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/envios/${adjustingRow.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ajustar_tarifa',
          tarifa_nueva: parsed,
          motivo: motivoTarifa.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setModalError(json.error || 'No se pudo ajustar la tarifa.');
        return;
      }

      setAdjustingRow(null);
      setFeedback({ type: 'info', text: 'Tarifa actualizada y registrada en auditoría.' });
      await loadBilling();
    } catch {
      setModalError('Error de red al guardar ajuste.');
    } finally {
      setSubmitting(false);
    }
  }

  const isClinica = profile.rol === 'clinica';
  const showLaboratorioFilter = profile.rol === 'admin' || profile.rol === 'repartidor';

  return (
    <AppShell profile={profile} onOnlineChange={setIsOnline}>
      <div className={styles.container}>
        <div className={styles.topBar}>
          <div>
            <h1>{isClinica ? 'Historial de envíos' : 'Facturación e historial'}</h1>
            <p className={styles.subtitle}>
              {isClinica
                ? 'Registro mensual de trabajos enviados y recibidos (sin importes).'
                : `Cómputo mensual en zona horaria Europe/Madrid (${data?.mesLabel || mes}).`}
            </p>
          </div>

          <div className={styles.filters}>
            <div className="field">
              <label htmlFor="filter-mes" className="field-label">
                Mes
              </label>
              <input
                id="filter-mes"
                name="mes"
                type="month"
                className="field-input tabular-nums"
                value={mes}
                onChange={(e) => {
                  const nextMes = e.target.value;
                  if (!nextMes) return;
                  setMes(nextMes);
                  setPage(1);
                  syncQuery({ mes: nextMes, page: 1, laboratorioId, estado });
                }}
              />
            </div>

            {showLaboratorioFilter && (
              <div className="field">
                <label htmlFor="filter-laboratorio" className="field-label">
                  Laboratorio
                </label>
                <select
                  id="filter-laboratorio"
                  name="laboratorioId"
                  className="field-select"
                  value={laboratorioId}
                  onChange={(e) => {
                    const nextLaboratorio = e.target.value;
                    setLaboratorioId(nextLaboratorio);
                    setPage(1);
                    syncQuery({ mes, page: 1, laboratorioId: nextLaboratorio, estado });
                  }}
                >
                  <option value="">Todos los laboratorios</option>
                  {(data?.laboratoriosFiltro || []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="field">
              <label htmlFor="filter-estado" className="field-label">
                Estado
              </label>
              <select
                id="filter-estado"
                name="estado"
                className="field-select"
                value={estado}
                onChange={(e) => {
                  const nextEstado = e.target.value;
                  setEstado(nextEstado);
                  setPage(1);
                  syncQuery({ mes, page: 1, laboratorioId, estado: nextEstado });
                }}
              >
                <option value="">Todos los estados</option>
                <option value="entregado">Entregado</option>
                <option value="recogido">Recogido</option>
                <option value="listo">Listo</option>
                <option value="cancelado">Cancelado</option>
              </select>
            </div>
          </div>
        </div>

        {feedback && (
          <div
            className={`alert ${feedback.type === 'error' ? 'alert-error' : 'alert-info'}`}
            role="status"
            aria-live="polite"
          >
            {feedback.text}
          </div>
        )}

        {loading && !data ? (
          <p className="field-hint" aria-live="polite">
            Calculando resumen…
          </p>
        ) : (
          <>
            {!isClinica && data?.resumen && (
              <>
                <section className={styles.kpiGrid} aria-label="Totales del mes">
                  <div className={styles.kpiCard}>
                    <span className={styles.kpiLabel}>Viajes entregados en el mes</span>
                    <span className={`${styles.kpiValue} tabular-nums`}>
                      {data.resumen.totalViajesMes}
                    </span>
                  </div>
                  <div className={styles.kpiCard}>
                    <span className={styles.kpiLabel}>Importe acumulado del mes</span>
                    <span className={`${styles.kpiValue} tabular-nums`}>
                      {formatEuro(data.resumen.totalImporteMes)}
                    </span>
                  </div>
                  {profile.rol === 'laboratorio' &&
                    data.resumen.totalHistoricoEntregados !== null && (
                      <div className={styles.kpiCard}>
                        <span className={styles.kpiLabel}>Histórico total de viajes</span>
                        <span className={`${styles.kpiValue} tabular-nums`}>
                          {data.resumen.totalHistoricoEntregados}
                        </span>
                      </div>
                    )}
                </section>

                <section className={styles.section} aria-labelledby="resumen-laboratorios-heading">
                  <h2 id="resumen-laboratorios-heading">Liquidación mensual por laboratorio</h2>
                  <div className={styles.tableWrap}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>Laboratorio</th>
                          <th>Viajes entregados</th>
                          <th>Total a facturar</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.resumen.porLaboratorio.length === 0 ? (
                          <tr>
                            <td colSpan={3}>No hay viajes entregados en este mes.</td>
                          </tr>
                        ) : (
                          data.resumen.porLaboratorio.map((row) => (
                            <tr key={row.laboratorio_id}>
                              <td data-label="Laboratorio">
                                <strong>{row.laboratorio_nombre}</strong>
                              </td>
                              <td data-label="Viajes entregados" className="tabular-nums">
                                {row.viajes}
                              </td>
                              <td data-label="Total a facturar" className="tabular-nums">
                                <strong>{formatEuro(row.importe)}</strong>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </>
            )}

            <section className={styles.section} aria-labelledby="historial-heading">
              <h2 id="historial-heading">
                Historial detallado ({data?.historial?.total ?? 0})
              </h2>

              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Sentido</th>
                      <th>Laboratorio</th>
                      <th>Clínica</th>
                      <th>Descripción</th>
                      <th>Prótesis</th>
                      <th>Estado</th>
                      {!isClinica && <th>Importe del envío</th>}
                      {profile.rol === 'admin' && <th>Acciones</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {!data?.historial?.items?.length ? (
                      <tr>
                        <td colSpan={isClinica ? 7 : profile.rol === 'admin' ? 9 : 8}>
                          No hay movimientos para los filtros seleccionados.
                        </td>
                      </tr>
                    ) : (
                      data.historial.items.map((item) => (
                        <tr key={item.id}>
                          <td data-label="Fecha" className="tabular-nums">
                            {formatMadridDateTime(item.delivered_at || item.created_at)}
                          </td>
                          <td data-label="Sentido">
                            {item.sentido === 'lab_a_clinica' ? 'Lab → Clínica' : 'Clínica → Lab'}
                          </td>
                          <td data-label="Laboratorio">{item.laboratorio?.nombre || '—'}</td>
                          <td data-label="Clínica">{item.clinica?.nombre || '—'}</td>
                          <td data-label="Descripción">{item.descripcion_protesis}</td>
                          <td data-label="Prótesis">{item.cantidad_protesis}</td>
                          <td data-label="Estado">
                            <span className={`badge badge-${item.estado}`}>
                              {STATUS_LABELS[item.estado] || item.estado}
                            </span>
                          </td>
                          {!isClinica && (
                            <td data-label="Importe del envío" className="tabular-nums">
                              {item.tarifa_aplicada !== null && item.tarifa_aplicada !== undefined
                                ? formatEuro(item.tarifa_aplicada)
                                : '—'}
                            </td>
                          )}
                          {profile.rol === 'admin' && (
                            <td data-label="Acciones">
                              {item.estado !== 'cancelado' ? (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  disabled={!isOnline}
                                  onClick={() => {
                                    setModalError('');
                                    setTarifaNueva(
                                      item.tarifa_aplicada !== null &&
                                        item.tarifa_aplicada !== undefined
                                        ? String(item.tarifa_aplicada)
                                        : ''
                                    );
                                    setMotivoTarifa('');
                                    setAdjustingRow(item);
                                  }}
                                >
                                  Ajustar tarifa
                                </button>
                              ) : (
                                '—'
                              )}
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {data?.historial && data.historial.totalPages > 1 && (
                <div className={styles.pagination}>
                  <span className="field-hint tabular-nums">
                    Página {data.historial.page} de {data.historial.totalPages} (25 por página)
                  </span>
                  <div className={styles.pageControls}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={page <= 1}
                      onClick={() => {
                        const nextPage = Math.max(1, page - 1);
                        setPage(nextPage);
                        syncQuery({ mes, page: nextPage, laboratorioId, estado });
                      }}
                    >
                      Anterior
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={page >= data.historial.totalPages}
                      onClick={() => {
                        const nextPage = Math.min(data.historial.totalPages, page + 1);
                        setPage(nextPage);
                        syncQuery({ mes, page: nextPage, laboratorioId, estado });
                      }}
                    >
                      Siguiente
                    </button>
                  </div>
                </div>
              )}
            </section>

            {profile.rol === 'admin' && data?.auditLogs?.length > 0 && (
              <section className={styles.section} aria-labelledby="auditoria-heading">
                <h2 id="auditoria-heading">Auditoría reciente de ajustes de tarifa</h2>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Fecha</th>
                        <th>Usuario</th>
                        <th>Anterior</th>
                        <th>Nueva</th>
                        <th>Motivo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.auditLogs.map((log) => (
                        <tr key={log.id}>
                          <td data-label="Fecha" className="tabular-nums">
                            {formatMadridDateTime(log.corregida_at)}
                          </td>
                          <td data-label="Usuario">{log.usuario?.nombre || '—'}</td>
                          <td data-label="Anterior" className="tabular-nums">
                            {formatEuro(log.tarifa_anterior)}
                          </td>
                          <td data-label="Nueva" className="tabular-nums">
                            <strong>{formatEuro(log.tarifa_nueva)}</strong>
                          </td>
                          <td data-label="Motivo">{log.motivo}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </div>

      <Modal
        open={Boolean(adjustingRow)}
        titleId="modal-hist-fee-title"
        title="Corregir importe del envío"
        onClose={() => setAdjustingRow(null)}
      >
        <form onSubmit={handleAdjustFeeSubmit} className="field" style={{ gap: '14px' }}>
          <div className="field">
            <label htmlFor="hist-fee-value" className="field-label">
              Nuevo importe total del envío (EUR)
            </label>
            <input
              id="hist-fee-value"
              name="tarifa_nueva"
              type="number"
              step="0.01"
              min="0"
              required
              inputMode="decimal"
              className="field-input tabular-nums"
              value={tarifaNueva}
              onChange={(e) => setTarifaNueva(e.target.value)}
              placeholder="10.00…"
            />
          </div>

          <div className="field">
            <label htmlFor="hist-fee-motivo" className="field-label">
              Motivo obligatorio
            </label>
            <input
              id="hist-fee-motivo"
              name="motivo"
              type="text"
              required
              autoComplete="off"
              className="field-input"
              value={motivoTarifa}
              onChange={(e) => setMotivoTarifa(e.target.value)}
              placeholder="Ej. Corrección de tarifa pactada…"
            />
          </div>

          {modalError && (
            <div className="alert alert-error" role="alert" aria-live="polite">
              {modalError}
            </div>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setAdjustingRow(null)}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || !isOnline}
            >
              {submitting ? 'Guardando…' : 'Guardar corrección'}
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
