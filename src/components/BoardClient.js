'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { formatEuro, formatMadridDateTime } from '@/lib/dates';
import { playNewOrderChime, unlockAudio } from '@/lib/audio';
import AppShell from '@/components/AppShell';
import Modal from '@/components/Modal';
import styles from '@/app/board.module.css';

const TABS = [
  { id: 'listo', label: 'Listo para recoger' },
  { id: 'recogido', label: 'En tránsito' },
  { id: 'entregado', label: 'Entregado (7 días)' },
  { id: 'cancelado', label: 'Cancelado (7 días)' },
];

const STATUS_LABELS = {
  listo: 'Listo',
  recogido: 'Recogido',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
};

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function mapsUrl(address) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address || '')}`;
}

export default function BoardClient({ profile }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialEstado = searchParams.get('estado');
  const validEstado = TABS.some((t) => t.id === initialEstado) ? initialEstado : 'listo';

  const [estado, setEstado] = useState(validEstado);
  const [envios, setEnvios] = useState([]);
  const [counterparts, setCounterparts] = useState({ clinicas: [], laboratorios: [] });
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(true);
  const [feedback, setFeedback] = useState(null); // { type: 'info'|'error'|'warning', text: string }

  // Teléfono del repartidor (para clínicas y laboratorios)
  const [courierPhone, setCourierPhone] = useState(null);

  // Estado Web Push + iOS + Audio (para repartidor y admin)
  const [isIosNeedsInstall, setIsIosNeedsInstall] = useState(false);
  const [pushState, setPushState] = useState('checking'); // 'unsupported' | 'needs_ios_install' | 'default' | 'granted' | 'denied'
  const [soundEnabled, setSoundEnabled] = useState(false);
  const soundEnabledRef = useRef(false);

  // Modales
  const [createOpen, setCreateOpen] = useState(false);
  const [editingEnvio, setEditingEnvio] = useState(null);
  const [cancellingEnvio, setCancellingEnvio] = useState(null);
  const [adjustingFeeEnvio, setAdjustingFeeEnvio] = useState(null);

  // Campos formulario creación/edición
  const [formSentido, setFormSentido] = useState('lab_a_clinica');
  const [formLabId, setFormLabId] = useState('');
  const [formClinicaId, setFormClinicaId] = useState('');
  const [formDescripcion, setFormDescripcion] = useState('');
  const [formUrgente, setFormUrgente] = useState(false);
  const [formMotivoCancelacion, setFormMotivoCancelacion] = useState('');
  const [formTarifaNueva, setFormTarifaNueva] = useState('');
  const [formMotivoTarifa, setFormMotivoTarifa] = useState('');
  const [modalError, setModalError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const canCreate = ['laboratorio', 'clinica', 'admin'].includes(profile.rol);
  const isCourierOrAdmin = profile.rol === 'repartidor' || profile.rol === 'admin';

  useEffect(() => {
    const paramEstado = searchParams.get('estado');
    if (paramEstado && TABS.some((t) => t.id === paramEstado)) {
      setEstado(paramEstado);
    }
  }, [searchParams]);

  const fetchEnvios = useCallback(
    async (targetEstado, includeCounterparts = false) => {
      try {
        const qs = new URLSearchParams({ estado: targetEstado });
        if (includeCounterparts && canCreate) {
          qs.set('includeCounterparts', '1');
        }
        const res = await fetch(`/api/envios?${qs.toString()}`, { cache: 'no-store' });
        const json = await res.json();
        if (!res.ok) {
          setFeedback({ type: 'error', text: json.error || 'Error al cargar los envíos.' });
          return;
        }
        setEnvios(json.envios || []);
        if (json.counterparts) {
          setCounterparts({
            clinicas: json.counterparts.clinicas || [],
            laboratorios: json.counterparts.laboratorios || [],
          });
        }
      } catch {
        setFeedback({ type: 'error', text: 'No se pudo conectar para actualizar la cola.' });
      } finally {
        setLoading(false);
      }
    },
    [canCreate]
  );

  // Carga inicial
  useEffect(() => {
    setLoading(true);
    fetchEnvios(estado, true);
  }, [estado, fetchEnvios]);

  // Cargar teléfono de repartidor para clínica / laboratorio
  useEffect(() => {
    if (profile.rol !== 'laboratorio' && profile.rol !== 'clinica') return;
    fetch('/api/repartidor/telefono')
      .then((r) => r.json())
      .then((json) => {
        if (json?.telefono) {
          setCourierPhone({ telefono: json.telefono, nombre: json.nombre });
        }
      })
      .catch(() => {});
  }, [profile.rol]);

  // Registrar Service Worker y detectar iOS / Web Push
  const syncSubscriptionToServer = useCallback(async (subscription) => {
    if (!subscription) return;
    const jsonSub = subscription.toJSON();
    await fetch('/api/push/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: jsonSub.endpoint,
        keys: jsonSub.keys,
        userAgent: navigator.userAgent,
      }),
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!isCourierOrAdmin || typeof window === 'undefined') return;

    const savedSound = window.localStorage.getItem('repartos_sound_enabled') === '1';
    setSoundEnabled(savedSound);
    soundEnabledRef.current = savedSound;

    const ua = window.navigator.userAgent || '';
    const isIos = /iPad|iPhone|iPod/.test(ua);
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;

    if (isIos && !isStandalone) {
      setIsIosNeedsInstall(true);
      setPushState('needs_ios_install');
    } else if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setPushState('unsupported');
    } else {
      navigator.serviceWorker
        .register('/sw.js')
        .then(async (reg) => {
          const perm = Notification.permission;
          if (perm === 'granted') {
            setPushState('granted');
            const existing = await reg.pushManager.getSubscription();
            if (existing) {
              await syncSubscriptionToServer(existing);
            }
          } else if (perm === 'denied') {
            setPushState('denied');
          } else {
            setPushState('default');
          }
        })
        .catch(() => setPushState('unsupported'));
    }
  }, [isCourierOrAdmin, syncSubscriptionToServer]);

  // Suscripción Supabase Realtime + resincronización visibilitychange / online
  useEffect(() => {
    let debounceTimer = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        fetchEnvios(estado, false);
      }, 180);
    };

    let channel = null;
    try {
      const supabase = createClient();
      channel = supabase
        .channel('envios-cola-realtime')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'envios' },
          (payload) => {
            if (
              payload.eventType === 'INSERT' &&
              payload.new?.estado === 'listo' &&
              isCourierOrAdmin
            ) {
              if (soundEnabledRef.current) {
                playNewOrderChime();
              }
              setFeedback({
                type: 'info',
                text: payload.new?.es_urgente
                  ? 'Nuevo aviso URGENTE recibido en la cola.'
                  : 'Nuevo aviso de recogida recibido.',
              });
            }
            scheduleRefresh();
          }
        )
        .subscribe();
    } catch {
      // Ignorar si no hay variables Supabase en entorno de build/test
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        fetchEnvios(estado, false);
      }
    };
    const handleOnline = () => {
      setIsOnline(true);
      fetchEnvios(estado, false);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (channel) {
        try {
          createClient().removeChannel(channel);
        } catch {
          // noop
        }
      }
    };
  }, [estado, fetchEnvios, isCourierOrAdmin]);

  function handleSelectTab(nextEstado) {
    setEstado(nextEstado);
    const params = new URLSearchParams(searchParams.toString());
    params.set('estado', nextEstado);
    router.replace(`/?${params.toString()}`, { scroll: false });
  }

  async function handleEnablePush() {
    setFeedback(null);
    const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    if (!vapidPublicKey) {
      setFeedback({
        type: 'warning',
        text: 'Falta configurar NEXT_PUBLIC_VAPID_PUBLIC_KEY en el servidor.',
      });
      return;
    }

    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setPushState(permission === 'denied' ? 'denied' : 'default');
        setFeedback({
          type: 'warning',
          text: 'Permiso de notificaciones no concedido. Puedes activarlo en los ajustes del navegador.',
        });
        return;
      }

      const reg = await navigator.serviceWorker.ready;
      let subscription = await reg.pushManager.getSubscription();
      if (!subscription) {
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        });
      }

      await syncSubscriptionToServer(subscription);
      setPushState('granted');
      setFeedback({ type: 'info', text: 'Notificaciones Web Push activadas en este dispositivo.' });
    } catch {
      setFeedback({
        type: 'error',
        text: 'No se pudo suscribir este dispositivo a notificaciones push.',
      });
    }
  }

  async function handleToggleSound() {
    const next = !soundEnabled;
    if (next) {
      await unlockAudio();
      await playNewOrderChime();
    }
    setSoundEnabled(next);
    soundEnabledRef.current = next;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('repartos_sound_enabled', next ? '1' : '0');
    }
  }

  function openCreateModal() {
    setModalError('');
    setFormDescripcion('');
    setFormUrgente(false);
    setFormSentido(profile.rol === 'clinica' ? 'clinica_a_lab' : 'lab_a_clinica');
    setFormClinicaId(counterparts.clinicas[0]?.id || '');
    setFormLabId(counterparts.laboratorios[0]?.id || '');
    setCreateOpen(true);
  }

  async function handleCreateSubmit(e) {
    e.preventDefault();
    setModalError('');
    if (!formDescripcion.trim()) {
      setModalError('Describe la prótesis o trabajo a recoger.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        descripcion_protesis: formDescripcion.trim(),
        es_urgente: formUrgente,
      };

      if (profile.rol === 'laboratorio') {
        payload.clinica_id = formClinicaId;
      } else if (profile.rol === 'clinica') {
        payload.laboratorio_id = formLabId;
      } else {
        payload.sentido = formSentido;
        payload.laboratorio_id = formLabId;
        payload.clinica_id = formClinicaId;
      }

      const res = await fetch('/api/envios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setModalError(json.error || 'No se pudo crear el aviso.');
        return;
      }

      setCreateOpen(false);
      setFeedback({ type: 'info', text: 'Aviso publicado en estado Listo para recoger.' });
      if (estado !== 'listo') {
        handleSelectTab('listo');
      } else {
        fetchEnvios('listo', false);
      }
    } catch {
      setModalError('Error de red al crear el aviso.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTransition(envioId, action) {
    setFeedback(null);
    setBusyId(envioId);
    try {
      const res = await fetch(`/api/envios/${envioId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (res.status === 409) {
        setFeedback({
          type: 'warning',
          text: json.error || 'El envío cambió de estado. Cola actualizada.',
        });
        await fetchEnvios(estado, false);
        return;
      }
      if (!res.ok) {
        setFeedback({ type: 'error', text: json.error || 'No se pudo actualizar el envío.' });
        return;
      }

      setFeedback({
        type: 'info',
        text:
          action === 'recoger'
            ? 'Envío asignado y marcado como Recogido.'
            : 'Envío marcado como Entregado con tarifa congelada.',
      });
      await fetchEnvios(estado, false);
    } catch {
      setFeedback({ type: 'error', text: 'Error de red al actualizar el envío.' });
    } finally {
      setBusyId(null);
    }
  }

  async function handleEditSubmit(e) {
    e.preventDefault();
    if (!editingEnvio) return;
    setModalError('');
    if (!formDescripcion.trim()) {
      setModalError('La descripción es obligatoria.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/envios/${editingEnvio.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'editar',
          descripcion_protesis: formDescripcion.trim(),
          es_urgente: formUrgente,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setModalError(json.error || 'No se pudo editar el envío.');
        if (res.status === 409) await fetchEnvios(estado, false);
        return;
      }
      setEditingEnvio(null);
      setFeedback({ type: 'info', text: 'Aviso actualizado.' });
      await fetchEnvios(estado, false);
    } catch {
      setModalError('Error de red al guardar los cambios.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelSubmit(e) {
    e.preventDefault();
    if (!cancellingEnvio) return;
    setModalError('');
    setSubmitting(true);
    try {
      const res = await fetch(`/api/envios/${cancellingEnvio.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'cancelar',
          motivo_cancelacion: formMotivoCancelacion.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setModalError(json.error || 'No se pudo cancelar el envío.');
        if (res.status === 409) await fetchEnvios(estado, false);
        return;
      }
      setCancellingEnvio(null);
      setFeedback({ type: 'info', text: 'Aviso cancelado correctamente.' });
      await fetchEnvios(estado, false);
    } catch {
      setModalError('Error de red al cancelar el envío.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAdjustFeeSubmit(e) {
    e.preventDefault();
    if (!adjustingFeeEnvio) return;
    setModalError('');

    const parsed = Number(formTarifaNueva);
    if (formTarifaNueva === '' || Number.isNaN(parsed) || parsed < 0) {
      setModalError('Introduce una tarifa válida (>= 0).');
      return;
    }
    if (!formMotivoTarifa.trim()) {
      setModalError('El motivo del ajuste de tarifa es obligatorio.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/envios/${adjustingFeeEnvio.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ajustar_tarifa',
          tarifa_nueva: parsed,
          motivo: formMotivoTarifa.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setModalError(json.error || 'No se pudo ajustar la tarifa.');
        return;
      }
      setAdjustingFeeEnvio(null);
      setFeedback({ type: 'info', text: 'Tarifa ajustada y registrada en auditoría.' });
      await fetchEnvios(estado, false);
    } catch {
      setModalError('Error de red al ajustar la tarifa.');
    } finally {
      setSubmitting(false);
    }
  }

  const canModifyEnvio = useCallback(
    (envio) => {
      if (envio.estado !== 'listo') return false;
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
    },
    [profile]
  );

  const visibleCountLabel = useMemo(() => {
    const count = envios.length;
    return `${count} ${count === 1 ? 'envío' : 'envíos'}`;
  }, [envios.length]);

  return (
    <AppShell profile={profile} onOnlineChange={setIsOnline}>
      <div className={styles.container}>
        <div className={styles.topBar}>
          <div className={styles.titleGroup}>
            <h1>Cola operativa</h1>
            <p className={styles.subtitle}>
              Seguimiento en tiempo real entre laboratorios y clínicas ({visibleCountLabel}).
            </p>
          </div>

          <div className={styles.actionsRow}>
            {(profile.rol === 'laboratorio' || profile.rol === 'clinica') &&
              (courierPhone?.telefono ? (
                <a
                  href={`tel:${courierPhone.telefono}`}
                  className="btn btn-secondary"
                >
                  Llamar al repartidor ({courierPhone.telefono})
                </a>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled
                  title="Ningún repartidor activo ha configurado su teléfono todavía"
                >
                  Teléfono de repartidor no disponible
                </button>
              ))}

            {isCourierOrAdmin && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleToggleSound}
                aria-pressed={soundEnabled}
              >
                {soundEnabled ? 'Sonido activado' : 'Activar alerta sonora'}
              </button>
            )}

            {canCreate && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={openCreateModal}
                disabled={!isOnline}
              >
                Nuevo aviso
              </button>
            )}
          </div>
        </div>

        {/* Banner iOS 16.4+ / Web Push para repartidor y admin */}
        {isCourierOrAdmin && isIosNeedsInstall && (
          <div className="alert alert-info" role="region" aria-label="Instalación en iOS">
            <strong>Instala la app en tu iPhone/iPad:</strong> en iOS 16.4+, pulsa el botón{' '}
            <em>Compartir</em> en Safari y elige <strong>“Añadir a pantalla de inicio”</strong>{' '}
            para poder recibir notificaciones Web Push de nuevos avisos.
          </div>
        )}

        {isCourierOrAdmin && !isIosNeedsInstall && pushState === 'default' && (
          <div className={styles.utilityBanner}>
            <div className={styles.utilityText}>
              <strong>Notificaciones en el móvil</strong>
              <span>Activa los avisos Web Push para enterarte al instante de nuevas recogidas.</span>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleEnablePush}
              disabled={!isOnline}
            >
              Activar notificaciones
            </button>
          </div>
        )}

        {isCourierOrAdmin && pushState === 'denied' && (
          <div className="alert alert-warning" role="status">
            Las notificaciones están bloqueadas en este navegador. Habilítalas en los permisos del
            sitio si deseas recibir avisos en segundo plano.
          </div>
        )}

        {feedback && (
          <div
            className={`alert ${
              feedback.type === 'error'
                ? 'alert-error'
                : feedback.type === 'warning'
                  ? 'alert-warning'
                  : 'alert-info'
            }`}
            role="status"
            aria-live="polite"
          >
            {feedback.text}
          </div>
        )}

        <div className={styles.tabs} role="tablist" aria-label="Filtrar envíos por estado">
          {TABS.map((tab) => {
            const active = estado === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.tabBtn} ${active ? styles.tabBtnActive : ''}`}
                onClick={() => handleSelectTab(tab.id)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {loading ? (
          <div className={styles.emptyState} aria-live="polite">
            <p>Cargando cola de envíos…</p>
          </div>
        ) : envios.length === 0 ? (
          <div className={styles.emptyState}>
            <p>No hay envíos en esta vista.</p>
            {canCreate && estado === 'listo' && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={openCreateModal}
                disabled={!isOnline}
              >
                Crear primer aviso
              </button>
            )}
          </div>
        ) : (
          <section className={styles.list} aria-label="Listado de envíos">
            {envios.map((envio) => {
              const isLabToClinica = envio.sentido === 'lab_a_clinica';
              const origen = isLabToClinica ? envio.laboratorio : envio.clinica;
              const destino = isLabToClinica ? envio.clinica : envio.laboratorio;
              const isBusy = busyId === envio.id;

              const canDeliver =
                envio.estado === 'recogido' &&
                (profile.rol === 'admin' ||
                  (profile.rol === 'repartidor' && envio.repartidor_id === profile.id));

              const canAdjustFee =
                envio.estado !== 'cancelado' &&
                (profile.rol === 'admin' ||
                  (profile.rol === 'repartidor' &&
                    envio.estado === 'recogido' &&
                    envio.repartidor_id === profile.id));

              return (
                <article
                  key={envio.id}
                  className={`${styles.card} ${envio.es_urgente ? styles.cardUrgent : ''}`}
                >
                  <div className={styles.cardHeader}>
                    <div className={styles.badges}>
                      <span className={`badge badge-${envio.estado}`}>
                        {STATUS_LABELS[envio.estado] || envio.estado}
                      </span>
                      {envio.es_urgente && <span className="badge badge-urgente">Urgente</span>}
                      <span className={styles.directionTag}>
                        {isLabToClinica ? 'Lab → Clínica' : 'Clínica → Lab'}
                      </span>
                    </div>
                    <time
                      dateTime={envio.created_at}
                      className={`${styles.timestamp} tabular-nums`}
                    >
                      {formatMadridDateTime(envio.created_at)}
                    </time>
                  </div>

                  <div className={styles.routeGrid}>
                    <div className={styles.stopBlock}>
                      <span className={styles.stopLabel}>Recogida (Origen)</span>
                      <span className={styles.stopName}>{origen?.nombre || '—'}</span>
                      <div className={styles.stopMeta}>
                        {origen?.direccion && (
                          <a
                            href={mapsUrl(origen.direccion)}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {origen.direccion}
                          </a>
                        )}
                        {origen?.telefono && (
                          <a href={`tel:${origen.telefono}`} className="tabular-nums">
                            {origen.telefono}
                          </a>
                        )}
                      </div>
                    </div>

                    <div className={styles.stopBlock}>
                      <span className={styles.stopLabel}>Entrega (Destino)</span>
                      <span className={styles.stopName}>{destino?.nombre || '—'}</span>
                      <div className={styles.stopMeta}>
                        {destino?.direccion && (
                          <a
                            href={mapsUrl(destino.direccion)}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {destino.direccion}
                          </a>
                        )}
                        {destino?.telefono && (
                          <a href={`tel:${destino.telefono}`} className="tabular-nums">
                            {destino.telefono}
                          </a>
                        )}
                      </div>
                    </div>
                  </div>

                  <p className={styles.description}>{envio.descripcion_protesis}</p>

                  <div className={styles.metaRow}>
                    <span>
                      {envio.repartidor?.nombre
                        ? `Repartidor: ${envio.repartidor.nombre}`
                        : 'Sin repartidor asignado'}
                    </span>

                    {profile.rol !== 'laboratorio' &&
                      envio.tarifa_aplicada !== null &&
                      envio.tarifa_aplicada !== undefined && (
                        <span className={`${styles.feeTag} tabular-nums`}>
                          Tarifa: {formatEuro(envio.tarifa_aplicada)}
                        </span>
                      )}
                  </div>

                  {envio.estado === 'cancelado' && envio.motivo_cancelacion && (
                    <p className="field-hint">Motivo cancelación: {envio.motivo_cancelacion}</p>
                  )}

                  <div className={styles.cardActions}>
                    {envio.estado === 'listo' && isCourierOrAdmin && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={!isOnline || isBusy}
                        onClick={() => handleTransition(envio.id, 'recoger')}
                      >
                        {isBusy ? 'Recogiendo…' : 'Recoger envío'}
                      </button>
                    )}

                    {canDeliver && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={!isOnline || isBusy}
                        onClick={() => handleTransition(envio.id, 'entregar')}
                      >
                        {isBusy ? 'Entregando…' : 'Marcar entregado'}
                      </button>
                    )}

                    {canAdjustFee && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={!isOnline || isBusy}
                        onClick={() => {
                          setModalError('');
                          setFormTarifaNueva(
                            envio.tarifa_aplicada !== null && envio.tarifa_aplicada !== undefined
                              ? String(envio.tarifa_aplicada)
                              : ''
                          );
                          setFormMotivoTarifa('');
                          setAdjustingFeeEnvio(envio);
                        }}
                      >
                        Ajustar tarifa
                      </button>
                    )}

                    {envio.estado === 'recogido' &&
                      (profile.rol === 'laboratorio' || profile.rol === 'clinica') &&
                      envio.repartidor?.telefono && (
                        <a
                          href={`tel:${envio.repartidor.telefono}`}
                          className="btn btn-secondary btn-sm"
                        >
                          Llamar ({envio.repartidor.telefono})
                        </a>
                      )}

                    {canModifyEnvio(envio) && (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={!isOnline || isBusy}
                          onClick={() => {
                            setModalError('');
                            setFormDescripcion(envio.descripcion_protesis);
                            setFormUrgente(Boolean(envio.es_urgente));
                            setEditingEnvio(envio);
                          }}
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={!isOnline || isBusy}
                          onClick={() => {
                            setModalError('');
                            setFormMotivoCancelacion('');
                            setCancellingEnvio(envio);
                          }}
                        >
                          Cancelar aviso
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </section>
        )}
      </div>

      {/* Modal: Nuevo aviso */}
      <Modal
        open={createOpen}
        titleId="modal-create-title"
        title="Nuevo aviso de recogida"
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreateSubmit} className="field" style={{ gap: '14px' }}>
          {profile.rol === 'admin' && (
            <div className="field">
              <label htmlFor="envio-sentido" className="field-label">
                Sentido del envío
              </label>
              <select
                id="envio-sentido"
                name="sentido"
                className="field-select"
                value={formSentido}
                onChange={(e) => setFormSentido(e.target.value)}
              >
                <option value="lab_a_clinica">Laboratorio → Clínica</option>
                <option value="clinica_a_lab">Clínica → Laboratorio</option>
              </select>
            </div>
          )}

          {(profile.rol === 'clinica' || profile.rol === 'admin') && (
            <div className="field">
              <label htmlFor="envio-lab" className="field-label">
                Laboratorio
              </label>
              <select
                id="envio-lab"
                name="laboratorio_id"
                required
                className="field-select"
                value={formLabId}
                onChange={(e) => setFormLabId(e.target.value)}
              >
                <option value="">Selecciona laboratorio…</option>
                {counterparts.laboratorios.map((lab) => (
                  <option key={lab.id} value={lab.id}>
                    {lab.nombre}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(profile.rol === 'laboratorio' || profile.rol === 'admin') && (
            <div className="field">
              <label htmlFor="envio-clinica" className="field-label">
                Clínica
              </label>
              <select
                id="envio-clinica"
                name="clinica_id"
                required
                className="field-select"
                value={formClinicaId}
                onChange={(e) => setFormClinicaId(e.target.value)}
              >
                <option value="">Selecciona clínica…</option>
                {counterparts.clinicas.map((cli) => (
                  <option key={cli.id} value={cli.id}>
                    {cli.nombre}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="field">
            <label htmlFor="envio-desc" className="field-label">
              Descripción de la prótesis / trabajo
            </label>
            <textarea
              id="envio-desc"
              name="descripcion_protesis"
              required
              className="field-textarea"
              value={formDescripcion}
              onChange={(e) => setFormDescripcion(e.target.value)}
              placeholder="Ej. Corona zirconio pieza 14, caja azul…"
            />
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              name="es_urgente"
              checked={formUrgente}
              onChange={(e) => setFormUrgente(e.target.checked)}
            />
            <span>Marcar como recogida urgente</span>
          </label>

          {modalError && (
            <div className="alert alert-error" role="alert" aria-live="polite">
              {modalError}
            </div>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setCreateOpen(false)}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || !isOnline}
            >
              {submitting ? 'Publicando…' : 'Publicar aviso'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Editar aviso en Listo */}
      <Modal
        open={Boolean(editingEnvio)}
        titleId="modal-edit-title"
        title="Editar aviso"
        onClose={() => setEditingEnvio(null)}
      >
        <form onSubmit={handleEditSubmit} className="field" style={{ gap: '14px' }}>
          <div className="field">
            <label htmlFor="edit-desc" className="field-label">
              Descripción de la prótesis / trabajo
            </label>
            <textarea
              id="edit-desc"
              name="descripcion_protesis"
              required
              className="field-textarea"
              value={formDescripcion}
              onChange={(e) => setFormDescripcion(e.target.value)}
              placeholder="Detalle del trabajo…"
            />
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              name="es_urgente"
              checked={formUrgente}
              onChange={(e) => setFormUrgente(e.target.checked)}
            />
            <span>Marcar como recogida urgente</span>
          </label>

          {modalError && (
            <div className="alert alert-error" role="alert" aria-live="polite">
              {modalError}
            </div>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setEditingEnvio(null)}
            >
              Volver
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || !isOnline}
            >
              {submitting ? 'Guardando…' : 'Guardar cambios'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Confirmar cancelación */}
      <Modal
        open={Boolean(cancellingEnvio)}
        titleId="modal-cancel-title"
        title="Confirmar cancelación"
        onClose={() => setCancellingEnvio(null)}
      >
        <p className="subtitle">
          El aviso pasará a estado Cancelado y no se facturará. Esta acción no se puede deshacer.
        </p>

        <form onSubmit={handleCancelSubmit} className="field" style={{ gap: '14px' }}>
          <div className="field">
            <label htmlFor="cancel-motivo" className="field-label">
              Motivo de cancelación (opcional)
            </label>
            <input
              id="cancel-motivo"
              name="motivo_cancelacion"
              type="text"
              autoComplete="off"
              className="field-input"
              value={formMotivoCancelacion}
              onChange={(e) => setFormMotivoCancelacion(e.target.value)}
              placeholder="Ej. Paciente pospuso cita…"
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
              onClick={() => setCancellingEnvio(null)}
            >
              Mantener envío
            </button>
            <button
              type="submit"
              className="btn btn-danger"
              disabled={submitting || !isOnline}
            >
              {submitting ? 'Cancelando…' : 'Confirmar cancelación'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Ajustar tarifa con auditoría */}
      <Modal
        open={Boolean(adjustingFeeEnvio)}
        titleId="modal-fee-title"
        title="Ajustar tarifa del viaje"
        onClose={() => setAdjustingFeeEnvio(null)}
      >
        <form onSubmit={handleAdjustFeeSubmit} className="field" style={{ gap: '14px' }}>
          <div className="field">
            <label htmlFor="fee-value" className="field-label">
              Nueva tarifa (EUR)
            </label>
            <input
              id="fee-value"
              name="tarifa_nueva"
              type="number"
              step="0.01"
              min="0"
              required
              inputMode="decimal"
              className="field-input tabular-nums"
              value={formTarifaNueva}
              onChange={(e) => setFormTarifaNueva(e.target.value)}
              placeholder="12.50…"
            />
          </div>

          <div className="field">
            <label htmlFor="fee-motivo" className="field-label">
              Motivo obligatorio del ajuste
            </label>
            <input
              id="fee-motivo"
              name="motivo"
              type="text"
              required
              autoComplete="off"
              className="field-input"
              value={formMotivoTarifa}
              onChange={(e) => setFormMotivoTarifa(e.target.value)}
              placeholder="Ej. Suplemento urgencia / viaje doble…"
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
              onClick={() => setAdjustingFeeEnvio(null)}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || !isOnline}
            >
              {submitting ? 'Guardando…' : 'Guardar ajuste'}
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
