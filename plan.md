# Especificación y Plan de Implementación: App de Gestión de Repartos Dentales

Aplicación web progresiva (PWA) para gestionar la logística y facturación de un repartidor autónomo que transporta prótesis dentales entre laboratorios y clínicas dentales.

---

## 1. Problema, Objetivo y Alcance

- **Contexto:** El repartidor trabaja bajo demanda. Cuando los laboratorios terminan las prótesis (o cuando las clínicas solicitan devoluciones o pruebas hacia un laboratorio), avisan para su recogida y entrega. Actualmente el control es manual, lo que provoca olvidos, viajes sin cobrar y errores de conteo.
- **Objetivo:** Centralizar los avisos de recogida en tiempo real mediante una cola operativa filtrable por estado, enviar notificaciones Web Push al móvil sin depender de aplicaciones externas, facilitar la llamada directa al repartidor y automatizar el conteo histórico inmutable de viajes por clínica para calcular el importe mensual a facturar.
- **Fuera de alcance (Non-Goals):**
  - Pasarela de pago online.
  - Rastreo GPS en vivo del repartidor.
  - Cola de escrituras offline (solo resincronización de lectura al recuperar conexión; si el usuario está sin conexión, los botones de mutación muestran aviso y se deshabilitan).

---

## 2. Stack Tecnológico y Alternativas Consideradas

### Stack seleccionado
- **Frontend:** Next.js 15 (App Router, JavaScript/React) con directorio `src/`.
- **Estilos:** **CSS puro (`src/app/globals.css` + CSS Modules `*.module.css`)**. No usar Tailwind CSS ni librerías de utilidad similares. Diseño responsive mediante Flexbox, CSS Grid y Media Queries (`@media`).
- **PWA:** `public/manifest.json` y Service Worker (`public/sw.js`) para instalación en modo *standalone* (Android/iOS). En iOS 16.4+ se muestra un aviso guiado para añadir a la pantalla de inicio antes de solicitar permiso de notificaciones.
- **Backend y Base de Datos:** Supabase (PostgreSQL + Auth con contraseñas hasheadas con bcrypt + Realtime sobre `envios`).
- **Autorización y Mutaciones:** Todas las mutaciones (`POST`/`PATCH`/`DELETE`) se ejecutan exclusivamente en **Next.js API Routes** autenticadas mediante `@supabase/ssr` (`supabase.auth.getUser()`), verificando `profiles.activo = true`, `rol` y propiedad, y escribiendo en PostgreSQL mediante `service_role`. Las políticas RLS en PostgreSQL se limitan a lectura (`SELECT`) y suscripción Realtime, complementadas con restricciones `CHECK`, claves foráneas e invariantes de integridad en base de datos.
- **Notificaciones Push:** **Web Push API** (`web-push` con claves VAPID) ejecutada como efecto secundario *best-effort* tras el commit en BD (con `Promise.allSettled` y timeout por petición de 3 s), más alerta visual y sonora (Web Audio API) en la app vía Supabase Realtime y resincronización al volver a primer plano (`visibilitychange` / `online`).
- **Despliegue:** Vercel (HTTPS obligatorio para PWA y Web Push).

### Alternativas Consideradas
1. **Mutaciones directas desde cliente vía PostgREST + triggers monolíticos vs. Next.js API Routes autenticadas:**
   - *Descartado:* Escrituras directas desde cliente con triggers `BEFORE INSERT OR UPDATE` de lista blanca por columna, paso de `motivo` mediante `set_config` y excepciones parciales de `service_role`. Duplica lógica entre SQL y servidor, complica `auth.uid()` cuando interviene `service_role` y dificulta la auditoría.
   - *Elegido:* API Routes como única frontera de escritura, manteniendo RLS simple para `SELECT`/Realtime y restricciones estructurales en PostgreSQL.
2. **Web Push API (VAPID) vs. Bot de Telegram/WhatsApp o FCM:**
   - *Descartado:* Bots externos (dependen de apps de terceros, fuera del objetivo) y Firebase Cloud Messaging (añade SDK y consola adicional frente a Web Push estándar).
   - *Elegido:* Web Push nativo desacoplado del commit en BD para evitar timeouts en Vercel.
3. **Estado inicial `pendiente` + Kanban complejo vs. Estado inicial `listo` + cola filtrable:**
   - *Descartado:* Mantener un estado previo `pendiente` ("en preparación") y vistas duales Kanban/tabla en CSS puro multiplica columnas, permisos condicionales y CSS sin aportar valor operativo al repartidor autónomo.
   - *Elegido:* Las clínicas y laboratorios publican el aviso cuando el envío está `listo` para recoger (`listo -> recogido -> entregado` + `cancelado`), en una única cola responsive filtrable por estado.
4. **CSS Modules puro vs. Tailwind CSS:**
   - *Elegido:* CSS puro por requisito del proyecto, viable y mantenible al simplificar la UI a una cola única filtrable.

---

## 3. Roles de Usuario, Permisos y Modelo de Lectura

El sistema cuenta con **4 roles diferenciados**, sin borrado físico de usuarios ni entidades (`activo = false` para baja lógica). Todas las API Routes y políticas RLS exigen `profiles.activo = true`.

1. **`admin` (Administrador y propietario):**
   - Gestiona altas, edición y bajas lógicas/reactivaciones de entidades y usuarios vía API Routes (sincronizando `auth.users` con compensación si falla `profiles`; nunca puede auto-desactivarse ni degradar su propio `rol`).
   - Configura `tarifa_por_viaje` en cada `clinica`, corrige `tarifa_aplicada` (con `motivo` obligatorio registrado en `envios_tarifa_audit`) y puede operar recogidas/entregas si actúa también como repartidor único.
   - Acceso global de lectura, historial y facturación.
2. **`repartidor` (Operativa en móvil):**
   - Recibe notificaciones Web Push cuando se crea un envío en `listo`.
   - Visualiza la cola en tiempo real (`listo`, `recogido` propios y ventana reciente de `entregado`/`cancelado`), con dirección de origen/destino (enlace a mapa) y teléfono de contacto.
   - Toma envíos (`listo -> recogido`, transición atómica `WHERE estado = 'listo'`, asignando `repartidor_id = user.id`) y los completa (`recogido -> entregado`, exigiendo `repartidor_id = user.id`). Si modifica `tarifa_aplicada` antes de `entregado`, debe indicar `motivo` y queda registrado en `envios_tarifa_audit`.
   - Consulta su panel de liquidación mensual por clínica.
3. **`laboratorio` (Emisor/receptor de prótesis):**
   - Crea avisos con `sentido = 'lab_a_clinica'` (inician en `estado = 'listo'`) hacia una clínica activa, pudiendo editar `descripcion_protesis` y `es_urgente` o cancelar (`-> cancelado`) mientras `estado = 'listo'`.
   - Ve únicamente envíos donde participa su `entidad_id`, **sin acceso a `tarifa_por_viaje` ni `tarifa_aplicada`** (la API proyecta los envíos de `laboratorio` excluyendo `tarifa_aplicada`).
   - Dispone del **botón de llamada directa** al repartidor mediante `GET /api/repartidor/telefono`.
4. **`clinica` (Solicitante de recogidas y cliente facturado):**
   - Crea solicitudes con `sentido = 'clinica_a_lab'` (inician en `estado = 'listo'`) hacia un laboratorio activo, pudiendo editar `descripcion_protesis` y `es_urgente` o cancelar (`-> cancelado`) mientras `estado = 'listo'`.
   - Ve únicamente envíos donde participa su `entidad_id` (incluyendo `tarifa_aplicada`), su contador histórico y el importe acumulado del mes.
   - Dispone del **botón de llamada directa** mediante `GET /api/repartidor/telefono`.

### Matriz de Acceso (Lectura RLS + Mutaciones vía API)

| Tabla | `admin` | `repartidor` | `laboratorio` | `clinica` |
| :--- | :--- | :--- | :--- | :--- |
| `profiles` | Lectura global; gestión vía API | Lectura propia; edición de `nombre` y `telefono` vía API | Lectura propia; edición de `nombre` y `telefono` vía API | Lectura propia; edición de `nombre` y `telefono` vía API |
| `entidades` | Lectura global; gestión vía API | Lectura de activas y referenciadas en sus `envios` | Lectura de su entidad y `clinica`s activas o referenciadas | Lectura de su entidad y `laboratorio`s activos o referenciados |
| `envios` | Lectura global; ajuste de tarifa vía API | Lectura de `listo` y sus `recogido`/`entregado`/`cancelado`; transiciones vía API | Lectura de sus `envios` (sin columna `tarifa_aplicada` en API/vista); alta/edición/cancelación en `listo` vía API | Lectura de sus `envios`; alta/edición/cancelación en `listo` vía API |
| `envios_tarifa_audit` | Lectura global; inserción vía API | Sin lectura directa; inserción vía API si ajusta tarifa con `motivo` | Sin acceso | Sin acceso |
| `push_subscriptions` | Sin acceso (salvo si opera como repartidor) | CRUD propio vía API (`UNIQUE (user_id, endpoint)`) | Sin acceso | Sin acceso |

*(Nota: para evitar que `laboratorio` lea `tarifa_aplicada` vía cliente Supabase/Realtime, la columna `tarifa_aplicada` tiene `REVOKE SELECT (tarifa_aplicada) ON envios FROM authenticated` o se consulta exclusivamente mediante una vista/API filtrada por rol, recibiendo Realtime solo el `id`/evento para refrescar vía API).*

---

## 4. Requisitos Funcionales Clave

- **Cola operativa en tiempo real:** Vista principal filtrable por estado (`Listo para recoger`, `Recogido / En tránsito`, `Entregado`, `Cancelado`). Las pestañas/secciones `Entregado` y `Cancelado` en la vista operativa muestran los **últimos 7 días en `Europe/Madrid`** (según `delivered_at` / `cancelled_at`), quedando el historial completo paginado (25 por página) en la vista de historial/facturación (`admin`, `repartidor`, `clinica`, e historial sin importes para `laboratorio`).
- **Flujo de estados:**
  - `listo` (estado inicial al crear el aviso) -> `recogido` -> `entregado`.
  - Cancelación (`cancelado`): permitida únicamente mientras `estado = 'listo'` por el rol creador según `sentido` (o por `admin`), registrando `cancelled_at`, `motivo_cancelacion` (opcional) y limpiando `tarifa_aplicada = NULL`.
  - Carrera en `listo -> recogido`: la actualización exige `WHERE id = $1 AND estado = 'listo'`; si afecta a `0` filas, la API devuelve `409 Conflict` y el cliente refresca la cola mostrando un aviso.
- **Notificaciones Web Push y llamada directa:**
  - Al crear un envío (`POST /api/envios`), tras el `INSERT` en BD, el servidor envía Web Push (payload genérico `{ title, body, envioId }` sin datos clínicos sensibles en pantalla de bloqueo) a todas las `push_subscriptions` de usuarios activos con rol `repartidor`, purgando respuestas `404`/`410` e ignorando errores transitorios sin revertir el envío creado.
  - Al cerrar sesión en un dispositivo, el cliente llama a `DELETE /api/push/subscriptions` para borrar la suscripción de ese navegador.
  - `GET /api/repartidor/telefono?envioId=...`: si `envioId` está en `recogido` con `repartidor_id` asignado, devuelve su `telefono`; en caso contrario devuelve el del primer `repartidor` activo con `telefono IS NOT NULL` (o `null` si no hay ninguno, en cuyo caso la UI oculta o deshabilita el botón de llamada).
- **Tarifas, auditoría y facturación:**
  - Al crear una entidad `clinica`, `tarifa_por_viaje` es obligatoria (`>= 0`).
  - Al pasar a `entregado`, la API congela `tarifa_aplicada = COALESCE(tarifa_aplicada, entidad_clinica.tarifa_por_viaje)` y registra `delivered_at = now()`.
  - Cualquier ajuste manual de `tarifa_aplicada` (por `repartidor` en `recogido` o por `admin` tras/antes de la entrega, nunca en `cancelado`) exige `motivo` no vacío e inserta una fila en `envios_tarifa_audit` con `corregida_por = user.id`.
  - La facturación mensual (`Europe/Madrid`) calcula los límites UTC exactos de inicio y fin de mes (`[start_utc, end_utc)`) para filtrar `delivered_at >= start_utc AND delivered_at < end_utc` (consulta sargable) sobre `estado = 'entregado'`, sumando `SUM(tarifa_aplicada)` por `clinica_id` (mostrando también clínicas activas con `0` viajes si se desea, con total `0.00`).

---

## 5. Modelo de Datos (PostgreSQL / Supabase)

Todas las tablas usan `id UUID PRIMARY KEY DEFAULT gen_random_uuid()` (salvo `profiles.id` vinculado a `auth.users(id)`), tipos `TEXT` con restricciones `CHECK` y `ON DELETE RESTRICT` en claves foráneas de negocio.

- **`entidades`:** `id` (`UUID PK`), `nombre` (`TEXT NOT NULL`), `tipo` (`TEXT NOT NULL CHECK (tipo IN ('clinica', 'laboratorio'))`, inmutable vía trigger), `direccion` (`TEXT NOT NULL`), `telefono` (`TEXT NOT NULL`), `tarifa_por_viaje` (`NUMERIC(10,2)`, `CHECK ((tipo <> 'clinica' AND tarifa_por_viaje IS NULL) OR (tipo = 'clinica' AND tarifa_por_viaje >= 0))`), `activo` (`BOOLEAN NOT NULL DEFAULT true`), `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT now()`).
- **`profiles`:** `id` (`UUID PK REFERENCES auth.users(id)`), `email` (`TEXT NOT NULL UNIQUE`), `nombre` (`TEXT NOT NULL`), `rol` (`TEXT NOT NULL CHECK (rol IN ('admin', 'repartidor', 'clinica', 'laboratorio'))`), `entidad_id` (`UUID REFERENCES entidades(id)`, inmutable vía trigger tras creación; `NULL` para `admin`/`repartidor`, `NOT NULL` para `clinica`/`laboratorio`), `telefono` (`TEXT`), `activo` (`BOOLEAN NOT NULL DEFAULT true`), `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT now()`).
- **`envios`:** `id` (`UUID PK`), `laboratorio_id` (`UUID NOT NULL REFERENCES entidades(id)`), `clinica_id` (`UUID NOT NULL REFERENCES entidades(id)`), `sentido` (`TEXT NOT NULL CHECK (sentido IN ('lab_a_clinica', 'clinica_a_lab'))`), `created_by` (`UUID NOT NULL REFERENCES profiles(id)`), `repartidor_id` (`UUID REFERENCES profiles(id)`), `descripcion_protesis` (`TEXT NOT NULL`), `estado` (`TEXT NOT NULL DEFAULT 'listo' CHECK (estado IN ('listo', 'recogido', 'entregado', 'cancelado'))`), `es_urgente` (`BOOLEAN NOT NULL DEFAULT false`), `tarifa_aplicada` (`NUMERIC(10,2) CHECK (tarifa_aplicada >= 0)`), `motivo_cancelacion` (`TEXT`), `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT now()`), `picked_up_at` (`TIMESTAMPTZ`), `delivered_at` (`TIMESTAMPTZ`), `cancelled_at` (`TIMESTAMPTZ`), con `CHECK (estado <> 'entregado' OR tarifa_aplicada IS NOT NULL)` y `CHECK (estado <> 'cancelado' OR tarifa_aplicada IS NULL)`.
- **`envios_tarifa_audit`:** `id` (`UUID PK`), `envio_id` (`UUID NOT NULL REFERENCES envios(id)`), `tarifa_anterior` (`NUMERIC(10,2)`), `tarifa_nueva` (`NUMERIC(10,2) NOT NULL CHECK (tarifa_nueva >= 0)`), `corregida_por` (`UUID NOT NULL REFERENCES profiles(id)`), `corregida_at` (`TIMESTAMPTZ NOT NULL DEFAULT now()`), `motivo` (`TEXT NOT NULL CHECK (length(trim(motivo)) > 0)`).
- **`push_subscriptions`:** `id` (`UUID PK`), `user_id` (`UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE`), `endpoint` (`TEXT NOT NULL`), `p256dh` (`TEXT NOT NULL`), `auth` (`TEXT NOT NULL`), `user_agent` (`TEXT`), `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT now()`), `updated_at` (`TIMESTAMPTZ NOT NULL DEFAULT now()`), `UNIQUE (user_id, endpoint)`.
- **Índices:**
  - `idx_envios_estado_delivered` en `envios(estado, delivered_at DESC)`
  - `idx_envios_estado_cancelled` en `envios(estado, cancelled_at DESC)`
  - `idx_envios_clinica_facturacion` en `envios(clinica_id, estado, delivered_at)`
  - `idx_envios_laboratorio_estado` en `envios(laboratorio_id, estado, created_at DESC)`

---

## 6. Riesgos y Mitigaciones

1. **Suspensión de WebSockets y Web Push en iOS Safari PWA:** iOS suspende WebSockets en segundo plano y exige instalación previa en pantalla de inicio (16.4+) para Web Push. *Mitigación:* aviso guiado de instalación en iOS, resincronización automática en `visibilitychange`/`online` y alerta visual/sonora dentro de la app.
2. **Timeouts en Vercel al enviar Web Push:** Un endpoint push lento puede superar los 10 s de Vercel Hobby. *Mitigación:* ejecutar el commit en PostgreSQL primero, despachar `web-push` en paralelo con `Promise.allSettled` y timeout de 3 s por suscripción, sin fallar la respuesta HTTP `201` si un envío push falla.
3. **Suscripciones huérfanas y privacidad en pantalla de bloqueo:** Si expira la sesión sin logout explícito, el navegador seguiría recibiendo avisos. *Mitigación:* payload genérico sin detalles médicos/prótesis, limpieza `404`/`410` automática y revalidación de suscripción al iniciar sesión.
4. **Desincronización `auth.users` ↔ `profiles` en altas/bajas:** *Mitigación:* en API Routes de administración, crear/actualizar `auth.users` y ejecutar rollback compensatorio si falla la escritura en `profiles`.

---

## 7. Plan de Implementación Accionable

### Dependencias y Variables de Entorno
- **Paquetes (`package.json`):** `next` (`^15.0.0`), `react` (`^19.0.0`), `react-dom` (`^19.0.0`), `@supabase/supabase-js` (`^2.45.0`), `@supabase/ssr` (`^0.5.0`), `web-push` (`^3.6.7`). Dev/Test: `vitest`, `@playwright/test`, `eslint`, `eslint-config-next`.
- **Variables de entorno (`.env.local` y Vercel):**
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
  - `SUPABASE_SERVICE_ROLE_KEY`
  - `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
  - `VAPID_PRIVATE_KEY`
  - `VAPID_SUBJECT` (p. ej. `mailto:admin@repartos.local`)
  - `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NOMBRE` (solo para bootstrap inicial)

### Alcance de Archivos a Crear
- **Base de datos y bootstrap:** `supabase/migrations/0001_init.sql`, `scripts/seed-admin.mjs`.
- **Configuración Next.js y PWA:** `package.json`, `next.config.mjs` (cabecera `Cache-Control: no-cache` para `/sw.js`), `jsconfig.json`, `public/manifest.json`, `public/sw.js`, `public/icons/icon-192.png`, `public/icons/icon-512.png`.
- **Infraestructura y estilos:** `src/app/globals.css`, `src/app/layout.js`, `src/middleware.js`, `src/lib/supabase/client.js`, `src/lib/supabase/server.js`, `src/lib/supabase/admin.js`, `src/lib/auth.js`, `src/lib/push.js`, `src/lib/dates.js`.
- **API Routes:**
  - `src/app/api/health/route.js` (`GET`)
  - `src/app/api/admin/entidades/route.js` (`GET`, `POST`, `PATCH`)
  - `src/app/api/admin/usuarios/route.js` (`GET`, `POST`, `PATCH`)
  - `src/app/api/repartidor/telefono/route.js` (`GET`)
  - `src/app/api/envios/route.js` (`GET`, `POST`)
  - `src/app/api/envios/[id]/route.js` (`PATCH` para edición en `listo`, transición `recogido`/`entregado`/`cancelado` y ajuste de tarifa)
  - `src/app/api/push/subscriptions/route.js` (`POST`, `DELETE`)
  - `src/app/api/facturacion/route.js` (`GET`)
- **Páginas UI y CSS Modules:**
  - `src/app/login/page.js` (+ `login.module.css`)
  - `src/app/page.js` (cola operativa, + `board.module.css`)
  - `src/app/admin/page.js` (entidades, tarifas, usuarios, + `admin.module.css`)
  - `src/app/facturacion/page.js` (liquidación mensual e historial paginado, + `facturacion.module.css`)
- **Pruebas:** `tests/unit/dates-and-billing.test.js`, `tests/e2e/permisos-y-flujo.spec.js`, `playwright.config.mjs`.

### Fases de Implementación y Verificación

1. **Fase 1 — Esquema SQL, Triggers, RLS y Bootstrap Admin:**
   - Crear `supabase/migrations/0001_init.sql` (tablas, `CHECK`, índices, triggers de inmutabilidad `entidades.tipo` y `profiles.entidad_id`, RLS de lectura, `REVOKE SELECT (tarifa_aplicada)` o vista segura, y `ALTER PUBLICATION supabase_realtime ADD TABLE envios;`) y `scripts/seed-admin.mjs`.
   - *Verificación:* `supabase db reset` (o ejecución SQL en proyecto Supabase) + `node scripts/seed-admin.mjs`.
2. **Fase 2 — Proyecto Base Next.js + PWA:**
   - Inicializar `package.json`, `next.config.mjs`, `globals.css`, `layout.js`, `manifest.json` y `sw.js` (caché de shell mínimo y manejadores `push` / `notificationclick` abriendo `/`).
   - *Verificación:* `npm run build && npm run lint`.
3. **Fase 3 — Autenticación, Middleware y Panel `admin`:**
   - Implementar `src/middleware.js` (redirige no autenticados a `/login`; restringe `/admin` a `rol = 'admin'`), `src/lib/auth.js` y rutas `/api/admin/entidades` y `/api/admin/usuarios` (alta/edición/ban/unban con compensación).
   - *Verificación:* `npm run build` y prueba manual/API de alta de clínica, laboratorio, usuario y bloqueo lógico.
4. **Fase 4 — Cola Operativa en Tiempo Real y Llamada Directa:**
   - Implementar `/api/envios`, `/api/envios/[id]`, `/api/repartidor/telefono`, página principal `/` con suscripción Realtime, resincronización `visibilitychange`/`online`, filtro por estado (7 días para `entregado`/`cancelado` en `Europe/Madrid`) y manejo de `409 Conflict`.
   - *Verificación:* `npm run build` y prueba de flujo `listo -> recogido -> entregado` y cancelación.
5. **Fase 5 — Web Push (VAPID) y Respaldo en App:**
   - Implementar `/api/push/subscriptions` (`POST`/`DELETE` en logout), despacho `web-push` *best-effort* en `POST /api/envios` con purga `404`/`410`, guía iOS 16.4+ y alerta sonora con Web Audio API.
   - *Verificación:* `npm run build` y prueba de suscripción/envío/limpieza.
6. **Fase 6 — Facturación Mensual, Pruebas End-to-End y Despliegue en Vercel:**
   - Implementar `/api/facturacion` y `/facturacion` (límites UTC de `Europe/Madrid`, paginación de 25 filas), tests unitarios (`vitest`) y E2E (`playwright`: permisos por rol, ocultación de tarifa a `laboratorio`, carrera `listo -> recogido`, auditoría de tarifa, cálculo mensual DST).
   - *Verificación:* `npm test && npx playwright test && npm run build`, configuración de variables en Vercel y despliegue HTTPS.
