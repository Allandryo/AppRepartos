'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import Modal from '@/components/Modal';
import styles from './AppShell.module.css';

const ROLE_LABELS = {
  admin: 'Admin',
  repartidor: 'Repartidor',
  laboratorio: 'Lab',
  clinica: 'Clínica',
};

export default function AppShell({ profile: initialProfile, children, onOnlineChange }) {
  const pathname = usePathname();
  const router = useRouter();
  const [profile, setProfile] = useState(initialProfile);
  const [isOnline, setIsOnline] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);

  const [profileOpen, setProfileOpen] = useState(false);
  const [nombreInput, setNombreInput] = useState(initialProfile?.nombre || '');
  const [telefonoInput, setTelefonoInput] = useState(initialProfile?.telefono || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');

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

  async function handleLogout() {
    setLoggingOut(true);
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

          <div className={styles.userControls}>
            <button
              type="button"
              className={styles.profileBtn}
              onClick={() => {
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
              className="btn btn-secondary btn-sm"
              onClick={handleLogout}
              disabled={loggingOut}
            >
              {loggingOut ? 'Saliendo…' : 'Salir'}
            </button>
          </div>
        </div>
      </header>

      {!isOnline && (
        <div className={styles.offlineBanner} role="status" aria-live="polite">
          Sin conexión a internet. Los cambios están deshabilitados hasta recuperar la red.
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
    </div>
  );
}
