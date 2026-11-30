'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { playNewOrderChime, unlockAudio } from '@/lib/audio';
import Modal from '@/components/Modal';
import styles from './AppShell.module.css';

const ROLE_LABELS = {
  admin: 'Admin',
  repartidor: 'Repartidor',
  laboratorio: 'Lab',
  clinica: 'Clínica',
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

export default function AppShell({ profile: initialProfile, children, onOnlineChange, onSoundChange }) {
  const pathname = usePathname();
  const router = useRouter();
  const menuContainerRef = useRef(null);

  const [profile, setProfile] = useState(initialProfile);
  const [isOnline, setIsOnline] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);

  // Menú hamburguesa y feedback global
  const [menuOpen, setMenuOpen] = useState(false);
  const [shellFeedback, setShellFeedback] = useState(null); // { type: 'info'|'warning'|'error', text: string }

  // Estado de notificaciones Push y sonido
  const [pushSupported, setPushSupported] = useState(true);
  const [isIosNeedsInstall, setIsIosNeedsInstall] = useState(false);
  const [pushPermission, setPushPermission] = useState('default'); // 'default' | 'granted' | 'denied'
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);

  // Modal perfil
  const [profileOpen, setProfileOpen] = useState(false);
  const [nombreInput, setNombreInput] = useState(initialProfile?.nombre || '');
  const [telefonoInput, setTelefonoInput] = useState(initialProfile?.telefono || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');

  // Modal cambiar contraseña
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');

  // Modal recuperación de contraseña
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [sendingRecovery, setSendingRecovery] = useState(false);
  const [recoveryError, setRecoveryError] = useState('');
  const [recoverySuccess, setRecoverySuccess] = useState('');

  const syncSubscriptionToServer = useCallback(async (subscription) => {
    if (!subscription) {
      throw new Error('No se obtuvo suscripción push del navegador.');
    }
    const jsonSub = subscription.toJSON();
    const res = await fetch('/api/push/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: jsonSub.endpoint,
        keys: jsonSub.keys,
        userAgent: navigator.userAgent,
      }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      throw new Error(json.error || 'No se pudo guardar la suscripción en el servidor.');
    }
  }, []);

  useEffect(() => {
    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);

    const handleOnline = () => {
      setIsOnline(true);
      onOnlineChange?.(true);
    };
    const handleOffline = () => {
      setIsOnline(false);
      onOnlineChange?.(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [onOnlineChange]);

  // Inicializar estado de sonido y Web Push
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const savedSound = window.localStorage.getItem('repartos_sound_enabled') === '1';
    setSoundEnabled(savedSound);

    const handleSoundSync = (event) => {
      if (typeof event?.detail?.enabled === 'boolean') {
        setSoundEnabled(event.detail.enabled);
      }
    };
    window.addEventListener('repartos:sound-changed', handleSoundSync);

    const ua = window.navigator.userAgent || '';
    const isIos = /iPad|iPhone|iPod/.test(ua);
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;

    if (isIos && !isStandalone) {
      setIsIosNeedsInstall(true);
      setPushSupported(false);
      setPushEnabled(false);
    } else if (
      !('serviceWorker' in navigator) ||
      !('PushManager' in window) ||
      !('Notification' in window)
    ) {
      setPushSupported(false);
      setPushEnabled(false);
    } else {
      setPushSupported(true);
      setPushPermission(Notification.permission);
      navigator.serviceWorker
        .register('/sw.js')
        .then(async (reg) => {
          const perm = Notification.permission;
          setPushPermission(perm);
          if (perm === 'granted') {
            const existing = await reg.pushManager.getSubscription();
            if (existing) {
              setPushEnabled(true);
              await syncSubscriptionToServer(existing).catch(() => {});
            } else {
              setPushEnabled(false);
            }
          } else {
            setPushEnabled(false);
          }
        })
        .catch(() => {
          setPushSupported(false);
          setPushEnabled(false);
        });
    }

    return () => {
      window.removeEventListener('repartos:sound-changed', handleSoundSync);
    };
  }, [syncSubscriptionToServer]);

  // Cerrar menú al hacer clic fuera o pulsar Escape
  useEffect(() => {
    if (!menuOpen) return;

    const handleClickOutside = (event) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  async function handleTogglePush() {
    if (pushBusy) return;
    setShellFeedback(null);

    if (pushEnabled) {
      setPushBusy(true);
      try {
        let endpoint = null;
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = await reg?.pushManager?.getSubscription();
          if (sub) {
            endpoint = sub.endpoint;
            await sub.unsubscribe().catch(() => {});
          }
        }
        await fetch('/api/push/subscriptions', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(endpoint ? { endpoint } : {}),
        });
        setPushEnabled(false);
        setShellFeedback({ type: 'info', text: 'Notificaciones desactivadas en este dispositivo.' });
      } catch {
        setShellFeedback({
          type: 'error',
          text: 'No se pudieron desactivar las notificaciones. Revisa tu conexión.',
        });
      } finally {
        setPushBusy(false);
      }
      return;
    }

    if (isIosNeedsInstall) {
      setMenuOpen(false);
      setShellFeedback({
        type: 'warning',
        text: 'En iPhone/iPad debes pulsar Compartir → "Añadir a pantalla de inicio" y abrir la app instalada para activar notificaciones.',
      });
      return;
    }

    if (!pushSupported) {
      setShellFeedback({
        type: 'warning',
        text: 'Este navegador no soporta notificaciones Web Push.',
      });
      return;
    }

    const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    if (!vapidPublicKey) {
      setShellFeedback({
        type: 'error',
        text: 'Falta configurar NEXT_PUBLIC_VAPID_PUBLIC_KEY en el servidor.',
      });
      return;
    }

    setPushBusy(true);
    try {
      const permission = await Notification.requestPermission();
      setPushPermission(permission);

      if (permission !== 'granted') {
        setPushEnabled(false);
        setShellFeedback({
          type: 'warning',
          text:
            permission === 'denied'
              ? 'Permiso bloqueado. Habilita las notificaciones en los ajustes del navegador para este sitio.'
              : 'Permiso de notificaciones no concedido.',
        });
        return;
      }

      const reg = await navigator.serviceWorker.register('/sw.js');
      const readyReg = await navigator.serviceWorker.ready;
      const activeReg = readyReg || reg;

      let subscription = await activeReg.pushManager.getSubscription();
      if (!subscription) {
        subscription = await activeReg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        });
      }

      await syncSubscriptionToServer(subscription);
      setPushEnabled(true);

      // Notificación de comprobación inmediata en el dispositivo
      if ('showNotification' in activeReg) {
        activeReg
          .showNotification('Notificaciones activadas', {
            body: 'Recibirás avisos de nuevos envíos en este dispositivo.',
            icon: '/icons/icon-192.png',
            badge: '/icons/icon-192.png',
            tag: 'push-test-enabled',
          })
          .catch(() => {});
      }

      setShellFeedback({
        type: 'info',
        text: 'Notificaciones activadas correctamente en este dispositivo.',
      });
    } catch (err) {
      setPushEnabled(false);
      setShellFeedback({
        type: 'error',
        text: err?.message || 'No se pudo suscribir este dispositivo a notificaciones push.',
      });
    } finally {
      setPushBusy(false);
    }
  }

  async function handleToggleSound() {
    const next = !soundEnabled;
    if (next) {
      await unlockAudio();
      await playNewOrderChime();
    }
    setSoundEnabled(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('repartos_sound_enabled', next ? '1' : '0');
      window.dispatchEvent(new CustomEvent('repartos:sound-changed', { detail: { enabled: next } }));
    }
    onSoundChange?.(next);
  }

  async function handleLogout() {
    setLoggingOut(true);
    setMenuOpen(false);
    try {
      let endpoint = null;
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = await reg?.pushManager?.getSubscription();
          if (sub?.endpoint) endpoint = sub.endpoint;
          if (sub) await sub.unsubscribe().catch(() => {});
        } catch {
          // Continuar con limpieza en servidor
        }
      }

      await fetch('/api/push/subscriptions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(endpoint ? { endpoint } : {}),
      }).catch(() => {});

      const supabase = createClient();
      await supabase.auth.signOut();
    } finally {
      router.push('/login');
      router.refresh();
    }
  }

  async function handleSaveProfile(e) {
    e.preventDefault();
    setProfileError('');
    setSavingProfile(true);

    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: nombreInput,
          telefono: telefonoInput,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setProfileError(json.error || 'No se pudo guardar tu perfil.');
        return;
      }
      setProfile(json.profile);
      setProfileOpen(false);
      router.refresh();
    } catch {
      setProfileError('Error de conexión al guardar tu perfil.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    setPasswordError('');
    setPasswordSuccess('');

    if (!currentPassword) {
      setPasswordError('Introduce tu contraseña actual.');
      return;
    }
    if (newPassword.length < 6) {
      setPasswordError('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Las contraseñas nuevas no coinciden.');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await fetch('/api/profile/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const json = await res.json();
      if (!res.ok) {
        setPasswordError(json.error || 'No se pudo actualizar la contraseña.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSuccess('Contraseña actualizada correctamente.');
    } catch {
      setPasswordError('Error de conexión al cambiar la contraseña.');
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleSendRecoveryEmail() {
    setRecoveryError('');
    setRecoverySuccess('');
    setSendingRecovery(true);

    try {
      const supabase = createClient();
      const redirectTo = `${window.location.origin}/auth/callback?next=/reset-password`;
      const { error } = await supabase.auth.resetPasswordForEmail(profile.email, {
        redirectTo,
      });

      if (error) {
        setRecoveryError(error.message || 'No se pudo enviar el correo de recuperación.');
        return;
      }

      setRecoverySuccess(
        `Hemos enviado un enlace de recuperación a ${profile.email}. Revisa tu bandeja de entrada o spam.`
      );
    } catch {
      setRecoveryError('Error de conexión al solicitar la recuperación.');
    } finally {
      setSendingRecovery(false);
    }
  }

  const navItems = [
    { href: '/', label: 'Cola operativa' },
    {
      href: '/facturacion',
      label: profile.rol === 'laboratorio' ? 'Historial' : 'Facturación',
    },
  ];
  if (profile.rol === 'admin') {
    navItems.push({ href: '/admin', label: 'Administración' });
  }

  const pushHint = isIosNeedsInstall
    ? 'Instala la app en inicio (iOS)'
    : !pushSupported
      ? 'No compatible en este navegador'
      : pushPermission === 'denied'
        ? 'Bloqueadas en el navegador'
        : pushEnabled
          ? 'Activadas en este dispositivo'
          : 'Desactivadas';

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <div className={styles.brandGroup}>
            <Link href="/" className={styles.brandLink} translate="no">
              <span className={styles.brandMark} aria-hidden="true">
                RD
              </span>
              <span className={styles.brandText}>Repartos Dentales</span>
            </Link>

            <nav className={styles.desktopNav} aria-label="Navegación principal">
              {navItems.map((item) => {
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`${styles.navLink} ${active ? styles.navLinkActive : ''}`}
                    aria-current={active ? 'page' : undefined}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className={styles.userControls} ref={menuContainerRef}>
            <button
              type="button"
              className={styles.profileBtn}
              onClick={() => {
                setMenuOpen(false);
                setNombreInput(profile.nombre || '');
                setTelefonoInput(profile.telefono || '');
                setProfileError('');
                setProfileOpen(true);
              }}
              aria-label={`Editar perfil de ${profile.nombre}`}
            >
              <span className={styles.profileName}>{profile.nombre}</span>
              <span className={styles.rolePill}>{ROLE_LABELS[profile.rol] || profile.rol}</span>
            </button>

            <button
              type="button"
              className={`${styles.menuBtn} ${menuOpen ? styles.menuBtnOpen : ''}`}
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label={menuOpen ? 'Cerrar menú de opciones' : 'Abrir menú de opciones'}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                {menuOpen ? (
                  <path
                    d="M6 6L18 18M18 6L6 18"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                ) : (
                  <path
                    d="M4 7H20M4 12H20M4 17H20"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                )}
              </svg>
            </button>

            {menuOpen && (
              <div className={styles.dropdownMenu} role="menu" aria-label="Opciones de usuario">
                <div className={styles.menuHeader}>
                  <span className={styles.menuHeaderTitle}>{profile.nombre}</span>
                  <span className={styles.menuHeaderSub}>{profile.email}</span>
                </div>

                <div className={styles.menuSwitchRow}>
                  <div className={styles.menuSwitchText}>
                    <span id="switch-push-label" className={styles.menuItemLabel}>
                      Activar notificaciones
                    </span>
                    <span className={styles.menuItemHint}>{pushHint}</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={pushEnabled}
                    aria-labelledby="switch-push-label"
                    disabled={pushBusy || (!isOnline && !pushEnabled)}
                    className={`${styles.switchBtn} ${pushEnabled ? styles.switchBtnOn : ''}`}
                    onClick={handleTogglePush}
                  >
                    <span className={styles.switchThumb} aria-hidden="true" />
                  </button>
                </div>

                <div className={styles.menuSwitchRow}>
                  <div className={styles.menuSwitchText}>
                    <span id="switch-sound-label" className={styles.menuItemLabel}>
                      Sonidos de alerta
                    </span>
                    <span className={styles.menuItemHint}>
                      {soundEnabled ? 'Aviso sonoro al llegar envíos' : 'Silenciado'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={soundEnabled}
                    aria-labelledby="switch-sound-label"
                    className={`${styles.switchBtn} ${soundEnabled ? styles.switchBtnOn : ''}`}
                    onClick={handleToggleSound}
                  >
                    <span className={styles.switchThumb} aria-hidden="true" />
                  </button>
                </div>

                <div className={styles.menuDivider} role="separator" />

                <button
                  type="button"
                  role="menuitem"
                  className={styles.menuActionBtn}
                  onClick={() => {
                    setMenuOpen(false);
                    setCurrentPassword('');
                    setNewPassword('');
                    setConfirmPassword('');
                    setPasswordError('');
                    setPasswordSuccess('');
                    setPasswordOpen(true);
                  }}
                >
                  Cambiar contraseña
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className={styles.menuActionBtn}
                  onClick={() => {
                    setMenuOpen(false);
                    setRecoveryError('');
                    setRecoverySuccess('');
                    setRecoveryOpen(true);
                  }}
                >
                  Recuperar contraseña
                </button>

                <div className={styles.menuDivider} role="separator" />

                <button
                  type="button"
                  role="menuitem"
                  className={`${styles.menuActionBtn} ${styles.menuActionDanger}`}
                  onClick={handleLogout}
                  disabled={loggingOut}
                >
                  {loggingOut ? 'Cerrando sesión…' : 'Cerrar sesión'}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {!isOnline && (
        <div className={styles.offlineBanner} role="status" aria-live="polite">
          Sin conexión a internet. Los cambios están deshabilitados hasta recuperar la red.
        </div>
      )}

      {shellFeedback && (
        <div className={styles.shellFeedback}>
          <div
            className={`alert ${
              shellFeedback.type === 'error'
                ? 'alert-error'
                : shellFeedback.type === 'warning'
                  ? 'alert-warning'
                  : 'alert-info'
            } ${styles.shellFeedbackInner}`}
            role="status"
            aria-live="polite"
          >
            <span>{shellFeedback.text}</span>
            <button
              type="button"
              className={styles.shellFeedbackClose}
              onClick={() => setShellFeedback(null)}
              aria-label="Cerrar aviso"
            >
              ×
            </button>
          </div>
        </div>
      )}

      <main id="main-content" className={styles.main}>
        {children}
      </main>

      <nav className={styles.mobileNav} aria-label="Navegación móvil">
        {navItems.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`${styles.mobileNavLink} ${active ? styles.mobileNavLinkActive : ''}`}
              aria-current={active ? 'page' : undefined}
            >
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Modal Mi Perfil */}
      <Modal
        open={profileOpen}
        titleId="modal-profile-title"
        title="Mi perfil"
        onClose={() => setProfileOpen(false)}
      >
        <form onSubmit={handleSaveProfile} className="field" style={{ gap: '14px' }}>
          <div className="field">
            <span className="field-label">Correo electrónico</span>
            <p className="field-hint">{profile.email}</p>
          </div>

          {profile.entidades?.nombre && (
            <div className="field">
              <span className="field-label">Entidad asignada</span>
              <p className="field-hint">{profile.entidades.nombre}</p>
            </div>
          )}

          <div className="field">
            <label htmlFor="profile-nombre" className="field-label">
              Nombre visible
            </label>
            <input
              id="profile-nombre"
              name="nombre"
              type="text"
              required
              autoComplete="name"
              className="field-input"
              value={nombreInput}
              onChange={(e) => setNombreInput(e.target.value)}
              placeholder="Tu nombre completo…"
            />
          </div>

          <div className="field">
            <label htmlFor="profile-telefono" className="field-label">
              Teléfono de contacto
            </label>
            <input
              id="profile-telefono"
              name="telefono"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              className="field-input tabular-nums"
              value={telefonoInput}
              onChange={(e) => setTelefonoInput(e.target.value)}
              placeholder="600 123 456…"
            />
            {profile.rol === 'repartidor' && (
              <span className="field-hint">
                Las clínicas y laboratorios usarán este número para llamarte directamente.
              </span>
            )}
          </div>

          {profileError && (
            <div className="alert alert-error" role="alert" aria-live="polite">
              {profileError}
            </div>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setProfileOpen(false)}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={savingProfile || !isOnline}
            >
              {savingProfile ? 'Guardando…' : 'Guardar cambios'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Cambiar Contraseña */}
      <Modal
        open={passwordOpen}
        titleId="modal-password-title"
        title="Cambiar contraseña"
        onClose={() => setPasswordOpen(false)}
      >
        <form onSubmit={handleChangePassword} className="field" style={{ gap: '14px' }}>
          <div className="field">
            <label htmlFor="pwd-current" className="field-label">
              Contraseña actual
            </label>
            <input
              id="pwd-current"
              name="currentPassword"
              type="password"
              required
              autoComplete="current-password"
              className="field-input"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Introduce tu contraseña actual…"
            />
          </div>

          <div className="field">
            <label htmlFor="pwd-new" className="field-label">
              Nueva contraseña
            </label>
            <input
              id="pwd-new"
              name="newPassword"
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
              className="field-input"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Mínimo 6 caracteres…"
            />
          </div>

          <div className="field">
            <label htmlFor="pwd-confirm" className="field-label">
              Confirmar nueva contraseña
            </label>
            <input
              id="pwd-confirm"
              name="confirmPassword"
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
              className="field-input"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repite la nueva contraseña…"
            />
          </div>

          {passwordError && (
            <div className="alert alert-error" role="alert" aria-live="polite">
              {passwordError}
            </div>
          )}

          {passwordSuccess && (
            <div className="alert alert-info" role="status" aria-live="polite">
              {passwordSuccess}
            </div>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setPasswordOpen(false)}
            >
              Cerrar
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={savingPassword || !isOnline}
            >
              {savingPassword ? 'Guardando…' : 'Actualizar contraseña'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Recuperación de Contraseña */}
      <Modal
        open={recoveryOpen}
        titleId="modal-recovery-title"
        title="Recuperación de contraseña"
        onClose={() => setRecoveryOpen(false)}
      >
        <div className="field" style={{ gap: '14px' }}>
          <p className="field-hint" style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
            Te enviaremos un enlace seguro a tu correo electrónico para restablecer tu contraseña de
            acceso.
          </p>

          <div className="field">
            <span className="field-label">Correo de la cuenta</span>
            <p className="field-hint">{profile.email}</p>
          </div>

          {recoveryError && (
            <div className="alert alert-error" role="alert" aria-live="polite">
              {recoveryError}
            </div>
          )}

          {recoverySuccess && (
            <div className="alert alert-info" role="status" aria-live="polite">
              {recoverySuccess}
            </div>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setRecoveryOpen(false)}
            >
              Cerrar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleSendRecoveryEmail}
              disabled={sendingRecovery || !isOnline}
            >
              {sendingRecovery ? 'Enviando…' : 'Enviar enlace de recuperación'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
