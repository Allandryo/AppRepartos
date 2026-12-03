'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { formatEuro } from '@/lib/dates';
import AppShell from '@/components/AppShell';
import Modal from '@/components/Modal';
import styles from '@/app/admin/admin.module.css';

export default function AdminClient({ profile }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = searchParams.get('tab');
  const initialTab = rawTab === 'usuarios' ? 'usuarios' : 'entidades';

  const [tab, setTab] = useState(initialTab);
  const [entidades, setEntidades] = useState([]);
  const [usuarios, setUsuarios] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(true);
  const [feedback, setFeedback] = useState(null);

  // Modales Entidad
  const [entidadModalOpen, setEntidadModalOpen] = useState(false);
  const [editingEntidad, setEditingEntidad] = useState(null);
  const [entTipo, setEntTipo] = useState('clinica');
  const [entNombre, setEntNombre] = useState('');
  const [entDireccion, setEntDireccion] = useState('');
  const [entTelefono, setEntTelefono] = useState('');
  const [entTarifa, setEntTarifa] = useState('');

  // Modales Usuario
  const [usuarioModalOpen, setUsuarioModalOpen] = useState(false);
  const [editingUsuario, setEditingUsuario] = useState(null);
  const [usrEmail, setUsrEmail] = useState('');
  const [usrPassword, setUsrPassword] = useState('');
  const [usrNombre, setUsrNombre] = useState('');
  const [usrTelefono, setUsrTelefono] = useState('');
  const [usrRol, setUsrRol] = useState('clinica');
  const [usrEntidadId, setUsrEntidadId] = useState('');

  // Modal confirmación baja/reactivación
  const [confirmToggle, setConfirmToggle] = useState(null); // { kind: 'entidad'|'usuario', item }

  const [modalError, setModalError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'usuarios' || t === 'entidades') {
      setTab(t);
    }
  }, [searchParams]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [entRes, usrRes] = await Promise.all([
        fetch('/api/admin/entidades', { cache: 'no-store' }),
        fetch('/api/admin/usuarios', { cache: 'no-store' }),
      ]);
      const entJson = await entRes.json();
      const usrJson = await usrRes.json();
      if (entRes.ok) setEntidades(entJson.entidades || []);
      if (usrRes.ok) setUsuarios(usrJson.usuarios || []);
      if (!entRes.ok || !usrRes.ok) {
        setFeedback({
          type: 'error',
          text: entJson.error || usrJson.error || 'Error cargando datos de administración.',
        });
      }
    } catch {
      setFeedback({ type: 'error', text: 'Error de conexión al cargar administración.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function handleSelectTab(nextTab) {
    setTab(nextTab);
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', nextTab);
    router.replace(`/admin?${params.toString()}`, { scroll: false });
  }

  function openNewEntidad() {
    setModalError('');
    setEditingEntidad(null);
    setEntTipo('clinica');
    setEntNombre('');
    setEntDireccion('');
    setEntTelefono('');
    setEntTarifa('');
    setEntidadModalOpen(true);
  }

  function openEditEntidad(ent) {
    setModalError('');
    setEditingEntidad(ent);
    setEntTipo(ent.tipo);
    setEntNombre(ent.nombre);
    setEntDireccion(ent.direccion);
    setEntTelefono(ent.telefono);
    setEntTarifa(
      ent.tarifa_por_protesis !== null && ent.tarifa_por_protesis !== undefined
        ? String(ent.tarifa_por_protesis)
        : ''
    );
    setEntidadModalOpen(true);
  }

  async function handleEntidadSubmit(e) {
    e.preventDefault();
    setModalError('');
    setSubmitting(true);

    try {
      const payload = {
        nombre: entNombre.trim(),
        direccion: entDireccion.trim(),
        telefono: entTelefono.trim(),
      };
      if (!editingEntidad) {
        payload.tipo = entTipo;
      } else {
        payload.id = editingEntidad.id;
      }
      if (entTipo === 'laboratorio') {
        payload.tarifa_por_protesis = entTarifa;
      }

      const res = await fetch('/api/admin/entidades', {
        method: editingEntidad ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setModalError(json.error || 'No se pudo guardar la entidad.');
        return;
      }

      setEntidadModalOpen(false);
      setFeedback({
        type: 'info',
        text: editingEntidad ? 'Entidad actualizada.' : 'Entidad creada correctamente.',
      });
      await loadData();
    } catch {
      setModalError('Error de red al guardar entidad.');
    } finally {
      setSubmitting(false);
    }
  }

  const matchingEntitiesForRol = useMemo(() => {
    if (usrRol !== 'clinica' && usrRol !== 'laboratorio') return [];
    return entidades.filter((e) => e.tipo === usrRol && e.activo);
  }, [entidades, usrRol]);

  function openNewUsuario() {
    setModalError('');
    setEditingUsuario(null);
    setUsrEmail('');
    setUsrPassword('');
    setUsrNombre('');
    setUsrTelefono('');
    setUsrRol('clinica');
    const firstClinica = entidades.find((e) => e.tipo === 'clinica' && e.activo);
    setUsrEntidadId(firstClinica?.id || '');
    setUsuarioModalOpen(true);
  }

  function openEditUsuario(u) {
    setModalError('');
    setEditingUsuario(u);
    setUsrEmail(u.email);
    setUsrPassword('');
    setUsrNombre(u.nombre);
    setUsrTelefono(u.telefono || '');
    setUsrRol(u.rol);
    setUsrEntidadId(u.entidad_id || '');
    setUsuarioModalOpen(true);
  }

  async function handleUsuarioSubmit(e) {
    e.preventDefault();
    setModalError('');
    setSubmitting(true);

    try {
      const payload = editingUsuario
        ? {
            id: editingUsuario.id,
            nombre: usrNombre.trim(),
            telefono: usrTelefono.trim(),
            ...(usrPassword ? { password: usrPassword } : {}),
            ...(editingUsuario.entidad_id === null &&
            (usrRol === 'admin' || usrRol === 'repartidor')
              ? { rol: usrRol }
              : {}),
          }
        : {
            email: usrEmail.trim().toLowerCase(),
            password: usrPassword,
            nombre: usrNombre.trim(),
            telefono: usrTelefono.trim() || null,
            rol: usrRol,
            entidad_id: usrRol === 'clinica' || usrRol === 'laboratorio' ? usrEntidadId : null,
          };

      const res = await fetch('/api/admin/usuarios', {
        method: editingUsuario ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setModalError(json.error || 'No se pudo guardar el usuario.');
        return;
      }

      setUsuarioModalOpen(false);
      setFeedback({
        type: 'info',
        text: editingUsuario ? 'Usuario actualizado.' : 'Usuario creado correctamente.',
      });
      await loadData();
    } catch {
      setModalError('Error de red al guardar el usuario.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmToggle() {
    if (!confirmToggle) return;
    setSubmitting(true);
    setModalError('');
    try {
      const { kind, item } = confirmToggle;
      const url = kind === 'entidad' ? '/api/admin/entidades' : '/api/admin/usuarios';
      const res = await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, activo: !item.activo }),
      });
      const json = await res.json();
      if (!res.ok) {
        setModalError(json.error || 'No se pudo cambiar el estado.');
        return;
      }
      setConfirmToggle(null);
      setFeedback({
        type: 'info',
        text: `${item.nombre} ${!item.activo ? 'reactivado' : 'dado de baja'}.`,
      });
      await loadData();
    } catch {
      setModalError('Error de red al actualizar estado.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AppShell profile={profile} onOnlineChange={setIsOnline}>
      <div className={styles.container}>
        <div className={styles.topBar}>
          <div>
            <h1>Administración</h1>
            <p className={styles.subtitle}>
              Gestión de clínicas, laboratorios, tarifas por prótesis y usuarios del sistema.
            </p>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={!isOnline}
            onClick={tab === 'entidades' ? openNewEntidad : openNewUsuario}
          >
            {tab === 'entidades' ? 'Nueva entidad' : 'Nuevo usuario'}
          </button>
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

        <div className={styles.tabs} role="tablist" aria-label="Secciones de administración">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'entidades'}
            className={`${styles.tabBtn} ${tab === 'entidades' ? styles.tabBtnActive : ''}`}
            onClick={() => handleSelectTab('entidades')}
          >
            Entidades ({entidades.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'usuarios'}
            className={`${styles.tabBtn} ${tab === 'usuarios' ? styles.tabBtnActive : ''}`}
            onClick={() => handleSelectTab('usuarios')}
          >
            Usuarios ({usuarios.length})
          </button>
        </div>

        {loading ? (
          <p className="field-hint" aria-live="polite">
            Cargando datos…
          </p>
        ) : tab === 'entidades' ? (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Tipo</th>
                  <th>Dirección</th>
                  <th>Teléfono</th>
                  <th>Tarifa por prótesis</th>
                  <th>Estado</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {entidades.length === 0 ? (
                  <tr>
                    <td colSpan={7}>No hay clínicas ni laboratorios registrados todavía.</td>
                  </tr>
                ) : (
                  entidades.map((ent) => (
                    <tr key={ent.id}>
                      <td data-label="Nombre">
                        <strong>{ent.nombre}</strong>
                      </td>
                      <td data-label="Tipo">
                        {ent.tipo === 'clinica' ? 'Clínica' : 'Laboratorio'}
                      </td>
                      <td data-label="Dirección">{ent.direccion}</td>
                      <td data-label="Teléfono" className="tabular-nums">
                        {ent.telefono}
                      </td>
                      <td data-label="Tarifa por prótesis" className="tabular-nums">
                        {ent.tipo === 'laboratorio' ? (ent.tarifa_por_protesis == null ? 'Pendiente' : formatEuro(ent.tarifa_por_protesis)) : '—'}
                      </td>
                      <td data-label="Estado">
                        <span
                          className={`badge ${
                            ent.activo ? styles.statusActive : styles.statusInactive
                          }`}
                        >
                          {ent.activo ? 'Activa' : 'Inactiva'}
                        </span>
                      </td>
                      <td data-label="Acciones">
                        <div className={styles.cellActions}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={!isOnline}
                            onClick={() => openEditEntidad(ent)}
                          >
                            {ent.tipo === 'laboratorio' ? 'Editar datos y tarifa' : 'Editar'}
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${ent.activo ? 'btn-danger' : 'btn-primary'}`}
                            disabled={!isOnline}
                            onClick={() => {
                              setModalError('');
                              setConfirmToggle({ kind: 'entidad', item: ent });
                            }}
                          >
                            {ent.activo ? 'Desactivar' : 'Reactivar'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Correo</th>
                  <th>Rol</th>
                  <th>Entidad</th>
                  <th>Teléfono</th>
                  <th>Estado</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {usuarios.length === 0 ? (
                  <tr>
                    <td colSpan={7}>No hay usuarios registrados.</td>
                  </tr>
                ) : (
                  usuarios.map((u) => {
                    const isSelf = u.id === profile.id;
                    return (
                      <tr key={u.id}>
                        <td data-label="Nombre">
                          <strong>{u.nombre}</strong>
                        </td>
                        <td data-label="Correo">{u.email}</td>
                        <td data-label="Rol">{u.rol}</td>
                        <td data-label="Entidad">{u.entidades?.nombre || '—'}</td>
                        <td data-label="Teléfono" className="tabular-nums">
                          {u.telefono || '—'}
                        </td>
                        <td data-label="Estado">
                          <span
                            className={`badge ${
                              u.activo ? styles.statusActive : styles.statusInactive
                            }`}
                          >
                            {u.activo ? 'Activo' : 'Inactivo'}
                          </span>
                        </td>
                        <td data-label="Acciones">
                          <div className={styles.cellActions}>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={!isOnline}
                              onClick={() => openEditUsuario(u)}
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              className={`btn btn-sm ${u.activo ? 'btn-danger' : 'btn-primary'}`}
                              disabled={!isOnline || isSelf}
                              title={isSelf ? 'No puedes desactivar tu propia cuenta' : undefined}
                              onClick={() => {
                                setModalError('');
                                setConfirmToggle({ kind: 'usuario', item: u });
                              }}
                            >
                              {u.activo ? 'Desactivar' : 'Reactivar'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal: Entidad */}
      <Modal
        open={entidadModalOpen}
        titleId="modal-entidad-title"
        title={editingEntidad ? 'Editar entidad' : 'Nueva entidad'}
        onClose={() => setEntidadModalOpen(false)}
      >
        <form onSubmit={handleEntidadSubmit} className="field" style={{ gap: '14px' }}>
          <div className="field">
            <label htmlFor="ent-tipo" className="field-label">
              Tipo de entidad
            </label>
            <select
              id="ent-tipo"
              name="tipo"
              className="field-select"
              value={entTipo}
              disabled={Boolean(editingEntidad)}
              onChange={(e) => setEntTipo(e.target.value)}
            >
              <option value="clinica">Clínica dental</option>
              <option value="laboratorio">Laboratorio dental</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="ent-nombre" className="field-label">
              Nombre
            </label>
            <input
              id="ent-nombre"
              name="nombre"
              type="text"
              required
              autoComplete="off"
              className="field-input"
              value={entNombre}
              onChange={(e) => setEntNombre(e.target.value)}
              placeholder="Ej. Clínica Sonrisa Norte…"
            />
          </div>

          <div className="field">
            <label htmlFor="ent-dir" className="field-label">
              Dirección
            </label>
            <input
              id="ent-dir"
              name="direccion"
              type="text"
              required
              autoComplete="off"
              className="field-input"
              value={entDireccion}
              onChange={(e) => setEntDireccion(e.target.value)}
              placeholder="Calle Mayor 12, Madrid…"
            />
          </div>

          <div className="field">
            <label htmlFor="ent-tel" className="field-label">
              Teléfono
            </label>
            <input
              id="ent-tel"
              name="telefono"
              type="tel"
              inputMode="tel"
              required
              autoComplete="off"
              className="field-input tabular-nums"
              value={entTelefono}
              onChange={(e) => setEntTelefono(e.target.value)}
              placeholder="910 000 111…"
            />
          </div>

          {entTipo === 'laboratorio' && (
            <div className="field">
              <label htmlFor="ent-tarifa" className="field-label">
                Tarifa por prótesis (EUR)
              </label>
              <input
                id="ent-tarifa"
                name="tarifa_por_protesis"
                type="number"
                step="0.01"
                max="9999999.99"
                min="0"
                required
                inputMode="decimal"
                className="field-input tabular-nums"
                value={entTarifa}
                onChange={(e) => setEntTarifa(e.target.value)}
                placeholder="8.50…"
              />
            </div>
          )}

          {modalError && (
            <div className="alert alert-error" role="alert" aria-live="polite">
              {modalError}
            </div>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setEntidadModalOpen(false)}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || !isOnline}
            >
              {submitting ? 'Guardando…' : 'Guardar entidad'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Usuario */}
      <Modal
        open={usuarioModalOpen}
        titleId="modal-usuario-title"
        title={editingUsuario ? 'Editar usuario' : 'Nuevo usuario'}
        onClose={() => setUsuarioModalOpen(false)}
      >
        <form onSubmit={handleUsuarioSubmit} className="field" style={{ gap: '14px' }}>
          <div className="field">
            <label htmlFor="usr-email" className="field-label">
              Correo electrónico
            </label>
            <input
              id="usr-email"
              name="email"
              type="email"
              spellCheck={false}
              autoComplete="off"
              required
              disabled={Boolean(editingUsuario)}
              className="field-input"
              value={usrEmail}
              onChange={(e) => setUsrEmail(e.target.value)}
              placeholder="usuario@clinica.es…"
            />
          </div>

          <div className="field">
            <label htmlFor="usr-nombre" className="field-label">
              Nombre completo
            </label>
            <input
              id="usr-nombre"
              name="nombre"
              type="text"
              required
              autoComplete="off"
              className="field-input"
              value={usrNombre}
              onChange={(e) => setUsrNombre(e.target.value)}
              placeholder="María López…"
            />
          </div>

          <div className="field">
            <label htmlFor="usr-rol" className="field-label">
              Rol
            </label>
            <select
              id="usr-rol"
              name="rol"
              className="field-select"
              value={usrRol}
              disabled={
                Boolean(editingUsuario) &&
                (editingUsuario.id === profile.id || editingUsuario.entidad_id !== null)
              }
              onChange={(e) => {
                const nextRol = e.target.value;
                setUsrRol(nextRol);
                if (nextRol === 'clinica' || nextRol === 'laboratorio') {
                  const firstMatch = entidades.find((ent) => ent.tipo === nextRol && ent.activo);
                  setUsrEntidadId(firstMatch?.id || '');
                } else {
                  setUsrEntidadId('');
                }
              }}
            >
              <option value="clinica">Clínica</option>
              <option value="laboratorio">Laboratorio</option>
              <option value="repartidor">Repartidor</option>
              <option value="admin">Administrador</option>
            </select>
          </div>

          {!editingUsuario && (usrRol === 'clinica' || usrRol === 'laboratorio') && (
            <div className="field">
              <label htmlFor="usr-entidad" className="field-label">
                {usrRol === 'clinica' ? 'Clínica asignada' : 'Laboratorio asignado'}
              </label>
              <select
                id="usr-entidad"
                name="entidad_id"
                required
                className="field-select"
                value={usrEntidadId}
                onChange={(e) => setUsrEntidadId(e.target.value)}
              >
                <option value="">Selecciona entidad…</option>
                {matchingEntitiesForRol.map((ent) => (
                  <option key={ent.id} value={ent.id}>
                    {ent.nombre}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="field">
            <label htmlFor="usr-tel" className="field-label">
              Teléfono (opcional)
            </label>
            <input
              id="usr-tel"
              name="telefono"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              className="field-input tabular-nums"
              value={usrTelefono}
              onChange={(e) => setUsrTelefono(e.target.value)}
              placeholder="600 111 222…"
            />
          </div>

          <div className="field">
            <label htmlFor="usr-pass" className="field-label">
              {editingUsuario ? 'Nueva contraseña (opcional)' : 'Contraseña inicial'}
            </label>
            <input
              id="usr-pass"
              name="password"
              type="password"
              autoComplete="new-password"
              required={!editingUsuario}
              minLength={8}
              className="field-input"
              value={usrPassword}
              onChange={(e) => setUsrPassword(e.target.value)}
              placeholder="Mínimo 8 caracteres…"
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
              onClick={() => setUsuarioModalOpen(false)}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || !isOnline}
            >
              {submitting ? 'Guardando…' : 'Guardar usuario'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Confirmar baja/reactivación */}
      <Modal
        open={Boolean(confirmToggle)}
        titleId="modal-toggle-title"
        title={confirmToggle?.item.activo ? 'Confirmar baja lógica' : 'Confirmar reactivación'}
        onClose={() => setConfirmToggle(null)}
      >
        <p className="subtitle">
          {confirmToggle?.item.activo
            ? `¿Seguro que deseas desactivar a “${confirmToggle.item.nombre}”? Conservará su historial pero no podrá operar.`
            : `¿Seguro que deseas reactivar a “${confirmToggle?.item.nombre}”?`}
        </p>

        {modalError && (
          <div className="alert alert-error" role="alert" aria-live="polite">
            {modalError}
          </div>
        )}

        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setConfirmToggle(null)}
          >
            Cancelar
          </button>
          <button
            type="button"
            className={`btn ${confirmToggle?.item.activo ? 'btn-danger' : 'btn-primary'}`}
            disabled={submitting || !isOnline}
            onClick={handleConfirmToggle}
          >
            {submitting
              ? 'Aplicando…'
              : confirmToggle?.item.activo
                ? 'Confirmar baja'
                : 'Confirmar reactivación'}
          </button>
        </div>
      </Modal>
    </AppShell>
  );
}
