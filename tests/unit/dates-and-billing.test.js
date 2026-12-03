import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  getMadridMonthUtcRange,
  getMadridDaysAgoUtcIso,
  getCurrentMadridYearMonth,
  madridWallTimeToUtc,
  formatEuro,
} from '@/lib/dates';
import { sanitizeEnvioForRole } from '@/lib/auth';

describe('dates & billing helpers (Europe/Madrid)', () => {
  it('calcula límites UTC exactos en cambio a horario de verano (marzo 2026)', () => {
    // Marzo 2026: inicia en CET (+01:00) y termina en CEST (+02:00, cambio el 29/03/2026)
    const range = getMadridMonthUtcRange('2026-03');
    expect(range.startUtc).toBe('2026-02-28T23:00:00.000Z');
    expect(range.endUtc).toBe('2026-03-31T22:00:00.000Z');
  });

  it('calcula límites UTC exactos en cambio a horario de invierno (octubre 2026)', () => {
    // Octubre 2026: inicia en CEST (+02:00) y termina en CET (+01:00, cambio el 25/10/2026)
    const range = getMadridMonthUtcRange('2026-10');
    expect(range.startUtc).toBe('2026-09-30T22:00:00.000Z');
    expect(range.endUtc).toBe('2026-10-31T23:00:00.000Z');
  });

  it('calcula correctamente el cruce de año en diciembre', () => {
    const range = getMadridMonthUtcRange('2026-12');
    expect(range.startUtc).toBe('2026-11-30T23:00:00.000Z');
    expect(range.endUtc).toBe('2026-12-31T23:00:00.000Z');
  });

  it('rechaza formatos de mes inválidos', () => {
    expect(() => getMadridMonthUtcRange('2026-13')).toThrow();
    expect(() => getMadridMonthUtcRange('noviembre')).toThrow();
  });

  it('calcula ventana de 7 días en Europe/Madrid a medianoche local', () => {
    // 27 nov 2026 15:00 UTC -> 20 nov 2026 00:00 Madrid (CET +01:00 -> 19 nov 23:00 UTC)
    const now = new Date('2026-11-27T15:00:00.000Z');
    expect(getMadridDaysAgoUtcIso(7, now)).toBe('2026-11-19T23:00:00.000Z');
  });

  it('obtiene YYYY-MM actual en Madrid aunque en UTC sea fin de mes a las 23:30', () => {
    // 31 dic 2026 23:30 UTC es 1 ene 2027 00:30 en Madrid
    const instant = new Date('2026-12-31T23:30:00.000Z');
    expect(getCurrentMadridYearMonth(instant)).toBe('2027-01');
  });

  it('convierte hora de pared en cambio DST', () => {
    const summer = madridWallTimeToUtc(2026, 7, 15, 0, 0, 0);
    expect(summer.toISOString()).toBe('2026-07-14T22:00:00.000Z');
  });

  it('formatea importes en EUR sin valores hardcodeados inconsistentes', () => {
    expect(formatEuro(12.5)).toContain('12,50');
    expect(formatEuro(null)).toBe('—');
  });
});

describe('sanitizeEnvioForRole', () => {
  const sampleEnvio = {
    id: 'env-1',
    estado: 'entregado',
    tarifa_aplicada: 14.5,
    laboratorio: { id: 'lab-1', nombre: 'Laboratorio A', tarifa_por_protesis: 14.5 },
  };

  it('elimina tarifa_aplicada y tarifa_por_protesis cuando el rol es clínica', () => {
    const sanitized = sanitizeEnvioForRole(sampleEnvio, 'clinica');
    expect(sanitized).not.toHaveProperty('tarifa_aplicada');
    expect(sanitized.laboratorio).not.toHaveProperty('tarifa_por_protesis');
  });

  it('conserva tarifa_aplicada para laboratorio, repartidor y admin', () => {
    expect(sanitizeEnvioForRole(sampleEnvio, 'laboratorio').tarifa_aplicada).toBe(14.5);
    expect(sanitizeEnvioForRole(sampleEnvio, 'repartidor').tarifa_aplicada).toBe(14.5);
    expect(sanitizeEnvioForRole(sampleEnvio, 'admin').tarifa_aplicada).toBe(14.5);
  });
});

// Pruebas de integración de handlers API con Supabase mockeado
const mockAuthState = {
  profile: null,
  errorResponse: null,
};
const mockQueries = [];

vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth');
  return {
    ...actual,
    requireApiAuth: vi.fn(async (allowedRoles) => {
      if (mockAuthState.errorResponse) return mockAuthState;
      if (Array.isArray(allowedRoles) && !allowedRoles.includes(mockAuthState.profile.rol)) {
        const { NextResponse } = await import('next/server');
        return {
          user: { id: mockAuthState.profile.id },
          profile: mockAuthState.profile,
          errorResponse: NextResponse.json({ error: 'Prohibido' }, { status: 403 }),
        };
      }
      return {
        user: { id: mockAuthState.profile.id },
        profile: mockAuthState.profile,
        errorResponse: null,
      };
    }),
  };
});

vi.mock('@/lib/push', () => ({
  notifyNewEnvioToCouriers: vi.fn(async () => ({ sent: 1, purged: 0 })),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table) => {
      const handler = mockQueries.shift();
      if (!handler) {
        throw new Error(`No hay mock definido para tabla ${table}`);
      }
      return handler(table);
    },
  }),
}));

describe('API handlers: permisos, carrera 409, tarifa congelada y auditoría', () => {
  beforeEach(() => {
    mockQueries.length = 0;
    mockAuthState.errorResponse = null;
    mockAuthState.profile = {
      id: 'user-1',
      rol: 'repartidor',
      entidad_id: null,
      activo: true,
    };
  });

  it.each([null, 0, 11, 1.5, '2'])('rechaza la cantidad inválida %s antes de crear un envío', async (cantidad) => {
    const { POST } = await import('@/app/api/envios/route');
    mockAuthState.profile.rol = 'admin';
    const response = await POST(new Request('http://localhost/api/envios', {
      method: 'POST',
      body: JSON.stringify({ descripcion_protesis: 'Prueba', cantidad_protesis: cantidad }),
    }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('entre 1 y 10');
  });

  it.each([[undefined, 1], [1, 1], [10, 10]])('guarda la cantidad %s como %s', async (cantidad, esperada) => {
    const { POST } = await import('@/app/api/envios/route');
    mockAuthState.profile.rol = 'admin';
    mockQueries.push(() => ({
      select: () => ({ in: async () => ({ data: [
        { id: 'lab', tipo: 'laboratorio', activo: true },
        { id: 'cli', tipo: 'clinica', activo: true },
      ] }) }),
    }));
    const insert = vi.fn((row) => ({
      select: () => ({ single: async () => ({ data: { id: 'envio', ...row } }) }),
    }));
    mockQueries.push(() => ({ insert }));
    const response = await POST(new Request('http://localhost/api/envios', {
      method: 'POST',
      body: JSON.stringify({ descripcion_protesis: 'Prueba', cantidad_protesis: cantidad,
        sentido: 'clinica_a_lab', laboratorio_id: 'lab', clinica_id: 'cli' }),
    }));
    expect(response.status).toBe(201);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ cantidad_protesis: esperada }));
  });

  it('devuelve 409 Conflict si otro repartidor ya recogió el envío (carrera listo -> recogido)', async () => {
    const { PATCH } = await import('@/app/api/envios/[id]/route');

    // 1. Lookup envío en estado listo
    mockQueries.push(() => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              id: 'env-race',
              estado: 'listo',
              laboratorio_id: 'lab-1',
              clinica_id: 'cli-1',
              sentido: 'lab_a_clinica',
            },
            error: null,
          }),
        }),
      }),
    }));

    // 2. Update atómico WHERE id = env-race AND estado = 'listo' afecta 0 filas
    mockQueries.push(() => ({
      update: () => ({
        eq: () => ({
          eq: () => ({
            select: async () => ({ data: [], error: null }),
          }),
        }),
      }),
    }));

    const req = new Request('http://localhost/api/envios/env-race', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'recoger' }),
    });

    const res = await PATCH(req, { params: Promise.resolve({ id: 'env-race' }) });
    expect(res.status).toBe(409);
  });

  it('exige motivo no vacío al ajustar tarifa y bloquea ajuste en envío cancelado', async () => {
    const { PATCH } = await import('@/app/api/envios/[id]/route');
    mockAuthState.profile = { id: 'adm-1', rol: 'admin', entidad_id: null, activo: true };

    // Envío cancelado
    mockQueries.push(() => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { id: 'env-can', estado: 'cancelado', tarifa_aplicada: null },
            error: null,
          }),
        }),
      }),
    }));

    const resCancel = await PATCH(
      new Request('http://localhost/api/envios/env-can', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ajustar_tarifa', tarifa_nueva: 15, motivo: 'Prueba' }),
      }),
      { params: Promise.resolve({ id: 'env-can' }) }
    );
    expect(resCancel.status).toBe(400);

    // Envío entregado sin motivo
    mockQueries.push(() => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { id: 'env-ent', estado: 'entregado', tarifa_aplicada: 10 },
            error: null,
          }),
        }),
      }),
    }));

    const resNoReason = await PATCH(
      new Request('http://localhost/api/envios/env-ent', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ajustar_tarifa', tarifa_nueva: 15, motivo: '   ' }),
      }),
      { params: Promise.resolve({ id: 'env-ent' }) }
    );
    expect(resNoReason.status).toBe(400);
  });

  it('impide a admin auto-desactivarse vía PATCH /api/admin/usuarios', async () => {
    const { PATCH } = await import('@/app/api/admin/usuarios/route');
    mockAuthState.profile = { id: 'adm-1', rol: 'admin', entidad_id: null, activo: true };

    mockQueries.push(() => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              id: 'adm-1',
              email: 'admin@repartos.local',
              nombre: 'Admin',
              rol: 'admin',
              entidad_id: null,
              activo: true,
            },
            error: null,
          }),
        }),
      }),
    }));

    const res = await PATCH(
      new Request('http://localhost/api/admin/usuarios', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'adm-1', activo: false }),
      })
    );
    expect(res.status).toBe(400);
  });
});
