-- Migración inicial: App de Gestión de Repartos Dentales
-- Todas las mutaciones se realizan vía Next.js API Routes con service_role.
-- RLS y privilegios de columna aseguran lectura filtrada por rol y Realtime seguro.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. TABLAS Y RESTRICCIONES ESTRUCTURALES
-- ============================================================================

CREATE TABLE public.entidades (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre TEXT NOT NULL CHECK (length(trim(nombre)) > 0),
  tipo TEXT NOT NULL CHECK (tipo IN ('clinica', 'laboratorio')),
  direccion TEXT NOT NULL CHECK (length(trim(direccion)) > 0),
  telefono TEXT NOT NULL CHECK (length(trim(telefono)) > 0),
  tarifa_por_viaje NUMERIC(10, 2),
  activo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_entidades_tarifa_por_tipo CHECK (
    (tipo <> 'clinica' AND tarifa_por_viaje IS NULL)
    OR (tipo = 'clinica' AND tarifa_por_viaje IS NOT NULL AND tarifa_por_viaje >= 0)
  )
);

CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  email TEXT NOT NULL UNIQUE CHECK (length(trim(email)) > 0),
  nombre TEXT NOT NULL CHECK (length(trim(nombre)) > 0),
  rol TEXT NOT NULL CHECK (rol IN ('admin', 'repartidor', 'clinica', 'laboratorio')),
  entidad_id UUID REFERENCES public.entidades(id) ON DELETE RESTRICT,
  telefono TEXT,
  activo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_profiles_entidad_por_rol CHECK (
    (rol IN ('admin', 'repartidor') AND entidad_id IS NULL)
    OR (rol IN ('clinica', 'laboratorio') AND entidad_id IS NOT NULL)
  )
);

CREATE TABLE public.envios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  laboratorio_id UUID NOT NULL REFERENCES public.entidades(id) ON DELETE RESTRICT,
  clinica_id UUID NOT NULL REFERENCES public.entidades(id) ON DELETE RESTRICT,
  sentido TEXT NOT NULL CHECK (sentido IN ('lab_a_clinica', 'clinica_a_lab')),
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  repartidor_id UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  descripcion_protesis TEXT NOT NULL CHECK (length(trim(descripcion_protesis)) > 0),
  estado TEXT NOT NULL DEFAULT 'listo' CHECK (estado IN ('listo', 'recogido', 'entregado', 'cancelado')),
  es_urgente BOOLEAN NOT NULL DEFAULT false,
  tarifa_aplicada NUMERIC(10, 2) CHECK (tarifa_aplicada >= 0),
  motivo_cancelacion TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  picked_up_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  CONSTRAINT chk_envios_entregado_tarifa CHECK (estado <> 'entregado' OR tarifa_aplicada IS NOT NULL),
  CONSTRAINT chk_envios_cancelado_sin_tarifa CHECK (estado <> 'cancelado' OR tarifa_aplicada IS NULL),
  CONSTRAINT chk_envios_entidades_distintas CHECK (laboratorio_id <> clinica_id)
);

CREATE TABLE public.envios_tarifa_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  envio_id UUID NOT NULL REFERENCES public.envios(id) ON DELETE RESTRICT,
  tarifa_anterior NUMERIC(10, 2),
  tarifa_nueva NUMERIC(10, 2) NOT NULL CHECK (tarifa_nueva >= 0),
  corregida_por UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  corregida_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  motivo TEXT NOT NULL CHECK (length(trim(motivo)) > 0)
);

CREATE TABLE public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL CHECK (length(trim(endpoint)) > 0),
  p256dh TEXT NOT NULL CHECK (length(trim(p256dh)) > 0),
  auth TEXT NOT NULL CHECK (length(trim(auth)) > 0),
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_push_subscriptions_user_endpoint UNIQUE (user_id, endpoint)
);

-- ============================================================================
-- 2. ÍNDICES
-- ============================================================================

CREATE INDEX idx_envios_estado_delivered
  ON public.envios (estado, delivered_at DESC);

CREATE INDEX idx_envios_estado_cancelled
  ON public.envios (estado, cancelled_at DESC);

CREATE INDEX idx_envios_clinica_facturacion
  ON public.envios (clinica_id, estado, delivered_at);

CREATE INDEX idx_envios_laboratorio_estado
  ON public.envios (laboratorio_id, estado, created_at DESC);

-- ============================================================================
-- 3. TRIGGERS DE INMUTABILIDAD E INTEGRIDAD REFERENCIAL
-- ============================================================================

CREATE OR REPLACE FUNCTION public.trg_entidades_tipo_inmutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.tipo IS DISTINCT FROM OLD.tipo THEN
    RAISE EXCEPTION 'entidades.tipo es inmutable tras su creación';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER entidades_tipo_inmutable
  BEFORE UPDATE ON public.entidades
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_entidades_tipo_inmutable();

CREATE OR REPLACE FUNCTION public.trg_profiles_integridad()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_tipo TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.entidad_id IS DISTINCT FROM OLD.entidad_id THEN
    RAISE EXCEPTION 'profiles.entidad_id es inmutable tras su creación';
  END IF;

  IF NEW.entidad_id IS NOT NULL THEN
    SELECT tipo INTO v_tipo FROM public.entidades WHERE id = NEW.entidad_id;
    IF v_tipo IS NULL OR v_tipo <> NEW.rol THEN
      RAISE EXCEPTION 'El rol (%) debe coincidir con el tipo de entidad (%)', NEW.rol, COALESCE(v_tipo, 'NULL');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_integridad
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_profiles_integridad();

CREATE OR REPLACE FUNCTION public.trg_envios_integridad_entidades()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_lab_tipo TEXT;
  v_cli_tipo TEXT;
BEGIN
  SELECT tipo INTO v_lab_tipo FROM public.entidades WHERE id = NEW.laboratorio_id;
  SELECT tipo INTO v_cli_tipo FROM public.entidades WHERE id = NEW.clinica_id;

  IF v_lab_tipo IS DISTINCT FROM 'laboratorio' THEN
    RAISE EXCEPTION 'laboratorio_id debe corresponder a una entidad de tipo laboratorio';
  END IF;
  IF v_cli_tipo IS DISTINCT FROM 'clinica' THEN
    RAISE EXCEPTION 'clinica_id debe corresponder a una entidad de tipo clinica';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER envios_integridad_entidades
  BEFORE INSERT OR UPDATE OF laboratorio_id, clinica_id ON public.envios
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_envios_integridad_entidades();

CREATE OR REPLACE FUNCTION public.trg_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER push_subscriptions_updated_at
  BEFORE UPDATE ON public.push_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_touch_updated_at();

-- ============================================================================
-- 4. FUNCIONES AUXILIARES PARA RLS (NO RECURSIVAS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.current_active_profile()
RETURNS TABLE (
  rol TEXT,
  entidad_id UUID,
  activo BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.rol, p.entidad_id, p.activo
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND p.activo = true
  LIMIT 1;
$$;

-- ============================================================================
-- 5. POLÍTICAS RLS (LECTURA ÚNICAMENTE PARA authenticated)
-- ============================================================================

ALTER TABLE public.entidades ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.envios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.envios_tarifa_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

-- PROFILES
CREATE POLICY profiles_select_self_or_admin
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (
    (id = auth.uid() AND activo = true)
    OR EXISTS (
      SELECT 1 FROM public.current_active_profile() cp
      WHERE cp.rol = 'admin'
    )
  );

-- ENTIDADES
CREATE POLICY entidades_select_by_role
  ON public.entidades
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.current_active_profile() cp
      WHERE
        cp.rol = 'admin'
        OR (
          cp.rol = 'repartidor'
          AND (
            entidades.activo = true
            OR EXISTS (
              SELECT 1 FROM public.envios e
              WHERE (e.repartidor_id = auth.uid() OR e.estado = 'listo')
                AND (e.clinica_id = entidades.id OR e.laboratorio_id = entidades.id)
            )
          )
        )
        OR (
          cp.rol = 'laboratorio'
          AND (
            entidades.id = cp.entidad_id
            OR (
              entidades.tipo = 'clinica'
              AND (
                entidades.activo = true
                OR EXISTS (
                  SELECT 1 FROM public.envios e
                  WHERE e.laboratorio_id = cp.entidad_id
                    AND e.clinica_id = entidades.id
                )
              )
            )
          )
        )
        OR (
          cp.rol = 'clinica'
          AND (
            entidades.id = cp.entidad_id
            OR (
              entidades.tipo = 'laboratorio'
              AND (
                entidades.activo = true
                OR EXISTS (
                  SELECT 1 FROM public.envios e
                  WHERE e.clinica_id = cp.entidad_id
                    AND e.laboratorio_id = entidades.id
                )
              )
            )
          )
        )
    )
  );

-- ENVIOS
CREATE POLICY envios_select_by_role
  ON public.envios
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.current_active_profile() cp
      WHERE
        cp.rol = 'admin'
        OR (
          cp.rol = 'repartidor'
          AND (envios.estado = 'listo' OR envios.repartidor_id = auth.uid())
        )
        OR (
          cp.rol = 'laboratorio'
          AND envios.laboratorio_id = cp.entidad_id
        )
        OR (
          cp.rol = 'clinica'
          AND envios.clinica_id = cp.entidad_id
        )
    )
  );

-- ENVIOS_TARIFA_AUDIT
CREATE POLICY envios_tarifa_audit_select_admin
  ON public.envios_tarifa_audit
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.current_active_profile() cp
      WHERE cp.rol = 'admin'
    )
  );

-- PUSH_SUBSCRIPTIONS
CREATE POLICY push_subscriptions_select_own
  ON public.push_subscriptions
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.current_active_profile() cp
      WHERE cp.rol IN ('repartidor', 'admin')
    )
  );

-- ============================================================================
-- 6. PRIVILEGIOS DE COLUMNA Y REALTIME
-- ============================================================================

-- Evitar que clientes autenticados (especialmente laboratorio) lean tarifa_aplicada vía PostgREST.
-- Las lecturas completas/filtradas por rol se sirven desde Next.js API Routes.
REVOKE ALL ON TABLE public.entidades FROM anon, authenticated;
REVOKE ALL ON TABLE public.profiles FROM anon, authenticated;
REVOKE ALL ON TABLE public.envios FROM anon, authenticated;
REVOKE ALL ON TABLE public.envios_tarifa_audit FROM anon, authenticated;
REVOKE ALL ON TABLE public.push_subscriptions FROM anon, authenticated;

GRANT SELECT ON TABLE public.entidades TO authenticated;
GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT SELECT (
  id,
  laboratorio_id,
  clinica_id,
  sentido,
  created_by,
  repartidor_id,
  descripcion_protesis,
  estado,
  es_urgente,
  motivo_cancelacion,
  created_at,
  picked_up_at,
  delivered_at,
  cancelled_at
) ON TABLE public.envios TO authenticated;
GRANT SELECT ON TABLE public.envios_tarifa_audit TO authenticated;
GRANT SELECT ON TABLE public.push_subscriptions TO authenticated;

-- Publicación Realtime sobre envios
ALTER PUBLICATION supabase_realtime ADD TABLE public.envios;
