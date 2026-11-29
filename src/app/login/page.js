'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import styles from './login.module.css';

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const emailRef = useRef(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (searchParams.get('error') === 'inactivo') {
      setError('Tu cuenta ha sido desactivada. Contacta con el administrador.');
    }
  }, [searchParams]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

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
            <p className={styles.subtitle}>Acceso para laboratorios, clínicas y repartidor</p>
          </div>
        </div>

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
        </form>

        <p className={styles.footerNote}>
          Las altas y restablecimientos de acceso se gestionan desde el panel de administración.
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
