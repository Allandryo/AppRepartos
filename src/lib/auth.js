import { NextResponse } from 'next/server';
import { createClient as createServerSupabase } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Obtiene el usuario autenticado vía @supabase/ssr y valida su perfil activo en BD.
 * Usar exclusivamente en API Routes y Server Components.
 */
export async function getAuthenticatedProfile() {
  const supabase = await createServerSupabase();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { user: null, profile: null, reason: 'unauthenticated' };
  }

  const admin = createAdminClient();
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select(
      'id, email, nombre, rol, entidad_id, telefono, activo, created_at, entidades:entidad_id(id, nombre, tipo, direccion, telefono, activo)'
    )
    .eq('id', user.id)
    .maybeSingle();

  if (profileError || !profile) {
    return { user, profile: null, reason: 'missing_profile' };
  }

  if (!profile.activo) {
    return { user, profile, reason: 'inactive' };
  }

  return { user, profile, reason: null };
}

/**
 * Valida sesión activa y pertenencia a `allowedRoles` para API Routes.
 */
export async function requireApiAuth(allowedRoles = null) {
  const { user, profile, reason } = await getAuthenticatedProfile();

  if (reason === 'unauthenticated' || !user) {
    return {
      user: null,
      profile: null,
      errorResponse: NextResponse.json(
        { error: 'Sesión no iniciada. Inicia sesión para continuar.' },
        { status: 401 }
      ),
    };
  }

  if (!profile || reason === 'inactive' || reason === 'missing_profile') {
    return {
      user,
      profile: null,
      errorResponse: NextResponse.json(
        { error: 'Tu usuario está desactivado o no tiene perfil asignado.' },
        { status: 403 }
      ),
    };
  }

  if (Array.isArray(allowedRoles) && !allowedRoles.includes(profile.rol)) {
    return {
      user,
      profile,
      errorResponse: NextResponse.json(
        { error: 'No tienes permisos para realizar esta acción.' },
        { status: 403 }
      ),
    };
  }

  return { user, profile, errorResponse: null };
}

/**
 * Elimina cualquier campo de tarifa cuando el consumidor es un laboratorio.
 */
export function sanitizeEnvioForRole(envio, rol) {
  if (!envio || typeof envio !== 'object') return envio;
  if (rol === 'laboratorio') {
    const { tarifa_aplicada: _omitted, ...rest } = envio;
    if (rest.clinica && typeof rest.clinica === 'object') {
      const { tarifa_por_viaje: _omittedFee, ...clinicaRest } = rest.clinica;
      rest.clinica = clinicaRest;
    }
    return rest;
  }
  return envio;
}
