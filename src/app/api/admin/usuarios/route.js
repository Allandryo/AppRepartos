import { NextResponse } from 'next/server';
import { requireApiAuth } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

const VALID_ROLES = ['admin', 'repartidor', 'clinica', 'laboratorio'];

export async function GET() {
  const { errorResponse } = await requireApiAuth(['admin']);
  if (errorResponse) return errorResponse;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('profiles')
    .select(
      'id, email, nombre, rol, entidad_id, telefono, activo, created_at, entidades:entidad_id(id, nombre, tipo, activo)'
    )
    .order('activo', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) {
    return NextResponse.json({ error: 'Error al listar usuarios.' }, { status: 500 });
  }

  return NextResponse.json({ usuarios: data });
}

export async function POST(request) {
  const { errorResponse } = await requireApiAuth(['admin']);
  if (errorResponse) return errorResponse;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const nombre = typeof body.nombre === 'string' ? body.nombre.trim() : '';
  const rol = body.rol;
  const entidadId = body.entidad_id || null;
  const telefono =
    typeof body.telefono === 'string' && body.telefono.trim() ? body.telefono.trim() : null;

  if (!email || !nombre || !VALID_ROLES.includes(rol)) {
    return NextResponse.json(
      { error: 'Email, nombre y rol válido son obligatorios.' },
      { status: 400 }
    );
  }
  if (password.length < 8) {
    return NextResponse.json(
      { error: 'La contraseña debe tener al menos 8 caracteres.' },
      { status: 400 }
    );
  }

  const admin = createAdminClient();

  if (rol === 'clinica' || rol === 'laboratorio') {
    if (!entidadId) {
      return NextResponse.json(
        { error: `Debes seleccionar una entidad de tipo ${rol}.` },
        { status: 400 }
      );
    }
    const { data: ent } = await admin
      .from('entidades')
      .select('id, tipo, activo')
      .eq('id', entidadId)
      .maybeSingle();
    if (!ent || ent.tipo !== rol) {
      return NextResponse.json(
        { error: `La entidad seleccionada no existe o no es de tipo ${rol}.` },
        { status: 400 }
      );
    }
  } else if (entidadId !== null) {
    return NextResponse.json(
      { error: 'Los roles admin y repartidor no deben asociarse a una entidad.' },
      { status: 400 }
    );
  }

  const { data: createdAuth, error: authErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { nombre },
  });

  if (authErr || !createdAuth?.user) {
    return NextResponse.json(
      { error: `No se pudo crear el acceso Auth: ${authErr?.message || 'error desconocido'}` },
      { status: 400 }
    );
  }

  const newUserId = createdAuth.user.id;

  const { data: profile, error: profileErr } = await admin
    .from('profiles')
    .insert({
      id: newUserId,
      email,
      nombre,
      rol,
      entidad_id: rol === 'clinica' || rol === 'laboratorio' ? entidadId : null,
      telefono,
      activo: true,
    })
    .select(
      'id, email, nombre, rol, entidad_id, telefono, activo, created_at, entidades:entidad_id(id, nombre, tipo, activo)'
    )
    .single();

  if (profileErr) {
    // Rollback compensatorio en auth.users
    await admin.auth.admin.deleteUser(newUserId);
    return NextResponse.json(
      { error: `No se pudo crear el perfil (Auth revertido): ${profileErr.message}` },
      { status: 400 }
    );
  }

  return NextResponse.json({ usuario: profile }, { status: 201 });
}

export async function PATCH(request) {
  const { profile: currentAdmin, errorResponse } = await requireApiAuth(['admin']);
  if (errorResponse) return errorResponse;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  const { id } = body;
  if (!id) {
    return NextResponse.json({ error: 'El id del usuario es obligatorio.' }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: existing, error: lookupError } = await admin
    .from('profiles')
    .select('id, email, nombre, rol, entidad_id, telefono, activo')
    .eq('id', id)
    .maybeSingle();

  if (lookupError || !existing) {
    return NextResponse.json({ error: 'Usuario no encontrado.' }, { status: 404 });
  }

  if (id === currentAdmin.id) {
    if (body.activo === false) {
      return NextResponse.json(
        { error: 'No puedes desactivar tu propia cuenta de administrador.' },
        { status: 400 }
      );
    }
    if (body.rol && body.rol !== existing.rol) {
      return NextResponse.json(
        { error: 'No puedes degradar ni cambiar tu propio rol de administrador.' },
        { status: 400 }
      );
    }
  }

  if (body.entidad_id !== undefined && body.entidad_id !== existing.entidad_id) {
    return NextResponse.json(
      { error: 'La entidad asociada a un usuario es inmutable tras su creación.' },
      { status: 400 }
    );
  }

  const profileUpdates = {};
  if (body.nombre !== undefined) {
    const val = String(body.nombre).trim();
    if (!val) return NextResponse.json({ error: 'El nombre no puede estar vacío.' }, { status: 400 });
    profileUpdates.nombre = val;
  }
  if (body.telefono !== undefined) {
    profileUpdates.telefono =
      body.telefono === null || String(body.telefono).trim() === ''
        ? null
        : String(body.telefono).trim();
  }
  if (body.rol !== undefined && body.rol !== existing.rol) {
    if (!VALID_ROLES.includes(body.rol)) {
      return NextResponse.json({ error: 'Rol inválido.' }, { status: 400 });
    }
    // entidad_id es inmutable: solo admin <-> repartidor es compatible sin cambiar entidad_id
    if (
      existing.entidad_id !== null ||
      body.rol === 'clinica' ||
      body.rol === 'laboratorio'
    ) {
      return NextResponse.json(
        {
          error:
            'No se puede cambiar a o desde un rol con entidad fija porque entidad_id es inmutable.',
        },
        { status: 400 }
      );
    }
    profileUpdates.rol = body.rol;
  }
  if (typeof body.activo === 'boolean') {
    profileUpdates.activo = body.activo;
  }

  const authUpdates = {};
  if (typeof body.activo === 'boolean' && body.activo !== existing.activo) {
    authUpdates.ban_duration = body.activo ? 'none' : '876000h';
  }
  if (typeof body.password === 'string' && body.password.length > 0) {
    if (body.password.length < 8) {
      return NextResponse.json(
        { error: 'La nueva contraseña debe tener al menos 8 caracteres.' },
        { status: 400 }
      );
    }
    authUpdates.password = body.password;
  }

  if (Object.keys(profileUpdates).length === 0 && Object.keys(authUpdates).length === 0) {
    return NextResponse.json({ error: 'No hay cambios válidos para aplicar.' }, { status: 400 });
  }

  if (Object.keys(authUpdates).length > 0) {
    const { error: authErr } = await admin.auth.admin.updateUserById(id, authUpdates);
    if (authErr) {
      return NextResponse.json(
        { error: `No se pudo sincronizar el usuario en Auth: ${authErr.message}` },
        { status: 400 }
      );
    }
  }

  let updated = existing;
  if (Object.keys(profileUpdates).length > 0) {
    const { data, error: profErr } = await admin
      .from('profiles')
      .update(profileUpdates)
      .eq('id', id)
      .select(
        'id, email, nombre, rol, entidad_id, telefono, activo, created_at, entidades:entidad_id(id, nombre, tipo, activo)'
      )
      .single();

    if (profErr) {
      // Compensar ban_duration si habíamos cambiado el estado activo en Auth
      if (authUpdates.ban_duration !== undefined) {
        await admin.auth.admin.updateUserById(id, {
          ban_duration: existing.activo ? 'none' : '876000h',
        });
      }
      return NextResponse.json(
        { error: `No se pudo actualizar el perfil: ${profErr.message}` },
        { status: 400 }
      );
    }
    updated = data;
  } else {
    const { data } = await admin
      .from('profiles')
      .select(
        'id, email, nombre, rol, entidad_id, telefono, activo, created_at, entidades:entidad_id(id, nombre, tipo, activo)'
      )
      .eq('id', id)
      .single();
    if (data) updated = data;
  }

  return NextResponse.json({ usuario: updated });
}
