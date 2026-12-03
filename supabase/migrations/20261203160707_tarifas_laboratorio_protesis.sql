-- Las tarifas de clínica anteriores quedan disponibles como referencia histórica.
ALTER TABLE public.entidades
  DROP CONSTRAINT chk_entidades_tarifa_por_tipo,
  ADD CONSTRAINT chk_tarifa_clinica_historica CHECK (
    tarifa_por_viaje IS NULL OR (tipo = 'clinica' AND tarifa_por_viaje >= 0)
  ),
  ADD COLUMN tarifa_por_protesis numeric(9,2) CHECK (
    tarifa_por_protesis IS NULL OR (tipo = 'laboratorio' AND tarifa_por_protesis >= 0)
  );

ALTER TABLE public.envios
  ADD COLUMN cantidad_protesis smallint NOT NULL DEFAULT 1
  CHECK (cantidad_protesis BETWEEN 1 AND 10);

REVOKE SELECT ON public.entidades FROM authenticated;
GRANT SELECT (id, nombre, tipo, direccion, telefono, activo, created_at)
  ON public.entidades TO authenticated;
GRANT SELECT (cantidad_protesis) ON public.envios TO authenticated;

-- El importe aplicado es el total del envío, incluidos los ajustes manuales.
CREATE FUNCTION public.entregar_envio(p_envio_id uuid, p_repartidor_id uuid)
RETURNS SETOF public.envios
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  importe numeric;
BEGIN
  SELECT coalesce(e.tarifa_aplicada, lab.tarifa_por_protesis * e.cantidad_protesis)
    INTO importe
    FROM public.envios e
    JOIN public.entidades lab ON lab.id = e.laboratorio_id
    WHERE e.id = p_envio_id AND e.estado = 'recogido'
      AND (p_repartidor_id IS NULL OR e.repartidor_id = p_repartidor_id)
    FOR UPDATE OF e;

  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF importe IS NULL THEN
    RAISE EXCEPTION 'Configura la tarifa por prótesis del laboratorio en Administración antes de completar la entrega.';
  END IF;

  RETURN QUERY
    UPDATE public.envios
    SET estado = 'entregado', delivered_at = now(), tarifa_aplicada = importe
    WHERE id = p_envio_id
    RETURNING *;
END;
$$;

CREATE FUNCTION public.resumen_envios_laboratorio(
  p_inicio timestamptz, p_fin timestamptz, p_laboratorio_id uuid, p_repartidor_id uuid
)
RETURNS TABLE (laboratorio_id uuid, laboratorio_nombre text, viajes bigint, importe numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT lab.id, lab.nombre, count(*), sum(e.tarifa_aplicada)
  FROM public.envios e
  JOIN public.entidades lab ON lab.id = e.laboratorio_id
  WHERE e.estado = 'entregado'
    AND e.delivered_at >= p_inicio AND e.delivered_at < p_fin
    AND (p_laboratorio_id IS NULL OR e.laboratorio_id = p_laboratorio_id)
    AND (p_repartidor_id IS NULL OR e.repartidor_id = p_repartidor_id)
  GROUP BY lab.id, lab.nombre;
$$;

REVOKE ALL ON FUNCTION public.entregar_envio(uuid, uuid),
  public.resumen_envios_laboratorio(timestamptz, timestamptz, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.entregar_envio(uuid, uuid),
  public.resumen_envios_laboratorio(timestamptz, timestamptz, uuid, uuid)
  TO service_role;
