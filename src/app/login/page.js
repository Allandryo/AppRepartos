'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import styles from './login.module.css';

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const emailRef = useRef(null);

  const [mode, setMode] = useState('login'); // 'login' | 'recovery'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  useEffect(() => {
    const errParam = searchParams.get('error');
    if (errParam === 'inactivo') {
      setError('Tu cuenta ha sido desactivada. Contacta con el administrador.');
    } else if (errParam === 'recovery') {
      setError('El enlace de recuperación ha caducado o no es válido. Solicita uno nuevo.');
    }
  }, [searchParams]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setInfo('');

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !password) {
      setError('Introduce tu correo y contraseña para entrar.');
      emailRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const supabase = createClient();
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });

      if (signInErr) {
        setError('Credenciales incorrectas o cuenta deshabilitada. Verifica tus datos.');
        return;
      }

      // Verificar que el perfil sigue activo
      const profileRes = await fetch('/api/profile');
      if (!profileRes.ok) {
        const json = await profileRes.json().catch(() => ({}));
        await supabase.auth.signOut().catch(() => {});
        setError(json.error || 'Tu usuario no tiene acceso activo.');
        return;
      }

      router.push('/');
      router.refresh();
    } catch {
      setError('No se pudo conectar con el servidor de autenticación.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRecoverySubmit(e) {
    e.preventDefault();
    setError('');
    setInfo('');

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail) {
      setError('Introduce tu correo electrónico para enviarte el enlace de recuperación.');
      emailRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const supabase = createClient();
      const redirectTo = `${window.location.origin}/auth/callback?next=/reset-password`;
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(trimmedEmail, {
        redirectTo,
      });

      if (resetErr) {
        setError(resetErr.message || 'No se pudo enviar el correo de recuperación.');
        return;
      }

      setInfo(
        'Si el correo existe en el sistema, recibirás un enlace para restablecer tu contraseña.'
      );
    } catch {
      setError('No se pudo conectar con el servidor de autenticación.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main id="main-content" className={styles.page}>
      <section className={styles.card} aria-labelledby="login-title">
        <div className={styles.brandHeader}>
          <div className={styles.brandBadge} aria-hidden="true">
            RD
          </div>
          <div>
            <h1 id="login-title" translate="no">
              Repartos Dentales
            </h1>
            <p className={styles.subtitle}>
              {mode === 'recovery'
                ? 'Recuperación de contraseña'
                : 'Acceso para laboratorios, clínicas y repartidor'}
            </p>
          </div>
        </div>

        {mode === 'login' ? (
          <form className={styles.form} onSubmit={handleSubmit} noValidate>
            <div className="field">
              <label htmlFor="login-email" className="field-label">
                Correo electrónico
              </label>
              <input
                ref={emailRef}
                id="login-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                spellCheck={false}
                required
                className="field-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="usuario@clinica.es…"
              />
            </div>

            <div className="field">
              <label htmlFor="login-password" className="field-label">
                Contraseña
              </label>
              <input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                className="field-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Tu contraseña…"
              />
            </div>

            {error && (
              <div className="alert alert-error" role="alert" aria-live="polite">
                {error}
              </div>
            )}

            <button
              type="submit"
              className={`btn btn-primary ${styles.submitBtn}`}
              disabled={submitting}
            >
              {submitting ? 'Iniciando sesión…' : 'Entrar'}
            </button>

            <button
              type="button"
              className={styles.linkBtn}
              onClick={() => {
                setError('');
                setInfo('');
                setMode('recovery');
              }}
            >
              ¿Olvidaste tu contraseña?
            </button>
          </form>
        ) : (
          <form className={styles.form} onSubmit={handleRecoverySubmit} noValidate>
            <div className="field">
              <label htmlFor="recovery-email" className="field-label">
                Correo electrónico
              </label>
              <input
                ref={emailRef}
                id="recovery-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                spellCheck={false}
                required
                className="field-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="usuario@clinica.es…"
              />
            </div>

            {error && (
              <div className="alert alert-error" role="alert" aria-live="polite">
                {error}
              </div>
            )}

            {info && (
              <div className="alert alert-info" role="status" aria-live="polite">
                {info}
              </div>
            )}

            <button
              type="submit"
              className={`btn btn-primary ${styles.submitBtn}`}
              disabled={submitting}
            >
              {submitting ? 'Enviando enlace…' : 'Enviar enlace de recuperación'}
            </button>

            <button
              type="button"
              className={styles.linkBtn}
              onClick={() => {
                setError('');
                setInfo('');
                setMode('login');
              }}
            >
              Volver a iniciar sesión
            </button>
          </form>
        )}

        <p className={styles.footerNote}>
          Las altas de nuevas cuentas se gestionan desde el panel de administración.
        </p>
      </section>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
