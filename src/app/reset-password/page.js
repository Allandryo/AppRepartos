'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import styles from '@/app/login/login.module.css';

function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [ready, setReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    let active = true;
    const supabase = createClient();

    async function init() {
      const code = searchParams.get('code');
      if (code) {
        const { error: exchErr } = await supabase.auth.exchangeCodeForSession(code);
        if (exchErr && active) {
          setError('El enlace de recuperación ha caducado o no es válido.');
        }
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (active) {
        setHasSession(Boolean(session));
        setReady(true);
      }
    }

    init();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') {
        setHasSession(Boolean(session));
        setReady(true);
      }
    });

    return () => {
      active = false;
      subscription?.unsubscribe();
    };
  }, [searchParams]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (newPassword.length < 6) {
      setError('La contraseña debe tener al menos 6 caracteres.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }

    setSubmitting(true);
    try {
      const supabase = createClient();
      const { error: updateErr } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (updateErr) {
        setError(updateErr.message || 'No se pudo restablecer la contraseña.');
        return;
      }

      setSuccess('Contraseña restablecida correctamente. Redirigiendo…');
      setTimeout(() => {
        router.push('/');
        router.refresh();
      }, 1200);
    } catch {
      setError('Error de conexión al guardar la nueva contraseña.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main id="main-content" className={styles.page}>
      <section className={styles.card} aria-labelledby="reset-title">
        <div className={styles.brandHeader}>
          <div className={styles.brandBadge} aria-hidden="true">
            RD
          </div>
          <div>
            <h1 id="reset-title">Restablecer contraseña</h1>
            <p className={styles.subtitle}>Elige una nueva contraseña para tu cuenta</p>
          </div>
        </div>

        {!ready ? (
          <p className={styles.subtitle}>Verificando enlace de recuperación…</p>
        ) : !hasSession ? (
          <div className="field" style={{ gap: '14px' }}>
            <div className="alert alert-error" role="alert">
              {error || 'No hay una sesión de recuperación activa. Solicita un nuevo enlace.'}
            </div>
            <Link href="/login" className={`btn btn-primary ${styles.submitBtn}`}>
              Ir al inicio de sesión
            </Link>
          </div>
        ) : (
          <form className={styles.form} onSubmit={handleSubmit} noValidate>
            <div className="field">
              <label htmlFor="reset-password" className="field-label">
                Nueva contraseña
              </label>
              <input
                id="reset-password"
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
              <label htmlFor="reset-confirm" className="field-label">
                Confirmar nueva contraseña
              </label>
              <input
                id="reset-confirm"
                name="confirmPassword"
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                className="field-input"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repite la contraseña…"
              />
            </div>

            {error && (
              <div className="alert alert-error" role="alert" aria-live="polite">
                {error}
              </div>
            )}

            {success && (
              <div className="alert alert-info" role="status" aria-live="polite">
                {success}
              </div>
            )}

            <button
              type="submit"
              className={`btn btn-primary ${styles.submitBtn}`}
              disabled={submitting}
            >
              {submitting ? 'Guardando…' : 'Guardar nueva contraseña'}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordForm />
    </Suspense>
  );
}
