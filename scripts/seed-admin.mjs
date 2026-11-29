#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

loadEnvLocal();

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.env.SEED_ADMIN_EMAIL;
const password = process.env.SEED_ADMIN_PASSWORD;
const nombre = process.env.SEED_ADMIN_NOMBRE || 'Administrador';

if (!supabaseUrl || !serviceRoleKey || !email || !password) {
  console.error(
    'Faltan variables requeridas: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD'
  );
  process.exit(1);
}

try {
  const parsedUrl = new URL(supabaseUrl);
  if (parsedUrl.pathname !== '/' && parsedUrl.pathname !== '') {
    console.error(
      `NEXT_PUBLIC_SUPABASE_URL no debe incluir ruta (${parsedUrl.pathname}). Usa solo el origen, p. ej.: https://tu-proyecto.supabase.co`
    );
    process.exit(1);
  }
} catch {
  console.error('NEXT_PUBLIC_SUPABASE_URL no es una URL válida (ej.: https://tu-proyecto.supabase.co).');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function main() {
  // Comprobar si el perfil ya existe por email
  const { data: existingProfile, error: profileLookupError } = await supabase
    .from('profiles')
    .select('id, email, rol, activo')
    .eq('email', email)
    .maybeSingle();

  if (profileLookupError) {
    throw new Error(`Error al consultar profiles: ${profileLookupError.message}`);
  }

  if (existingProfile) {
    const { error: authUpdateErr } = await supabase.auth.admin.updateUserById(
      existingProfile.id,
      { password, email_confirm: true, ban_duration: 'none' }
    );
    if (authUpdateErr) {
      throw new Error(`Error al actualizar usuario Auth: ${authUpdateErr.message}`);
    }

    const { error: profileUpdateErr } = await supabase
      .from('profiles')
      .update({ nombre, rol: 'admin', activo: true })
      .eq('id', existingProfile.id);

    if (profileUpdateErr) {
      throw new Error(`Error al actualizar perfil admin: ${profileUpdateErr.message}`);
    }

    console.log(`Administrador existente verificado/actualizado: ${email} (${existingProfile.id})`);
    return;
  }

  // Crear usuario en Auth
  const { data: created, error: createAuthError } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { nombre },
  });

  if (createAuthError || !created?.user) {
    throw new Error(`Error al crear usuario Auth: ${createAuthError?.message || 'desconocido'}`);
  }

  const userId = created.user.id;

  // Insertar perfil con rollback compensatorio si falla
  const { error: insertProfileError } = await supabase.from('profiles').insert({
    id: userId,
    email,
    nombre,
    rol: 'admin',
    entidad_id: null,
    telefono: null,
    activo: true,
  });

  if (insertProfileError) {
    await supabase.auth.admin.deleteUser(userId);
    throw new Error(
      `Error al crear perfil (Auth revertido): ${insertProfileError.message}`
    );
  }

  console.log(`Administrador inicial creado correctamente: ${email} (${userId})`);
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
