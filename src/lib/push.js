import webpush from 'web-push';
import { createAdminClient } from '@/lib/supabase/admin';

let vapidConfigured = false;

function ensureVapidConfigured() {
  if (vapidConfigured) return true;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'mailto:admin@repartos.local';

  if (!publicKey || !privateKey) {
    return false;
  }

  if (subject.endsWith('.local')) {
    console.warn(
      'VAPID_SUBJECT usa un dominio .local; algunos servicios push (p. ej. Apple/iOS) pueden rechazarlo en producción.'
    );
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);
  vapidConfigured = true;
  return true;
}

function sendWithTimeout(subscription, payload, timeoutMs = 3000) {
  let timerId;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      const err = new Error('Web Push timeout');
      err.code = 'PUSH_TIMEOUT';
      reject(err);
    }, timeoutMs);
  });

  const pushPromise = webpush
    .sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: {
          p256dh: subscription.p256dh,
          auth: subscription.auth,
        },
      },
      payload,
      { timeout: timeoutMs }
    )
    .finally(() => {
      clearTimeout(timerId);
    });

  return Promise.race([pushPromise, timeoutPromise]);
}

/**
 * Envía Web Push best-effort a todos los repartidores activos tras el commit en BD.
 * Purga suscripciones 404/410 e ignora errores transitorios sin lanzar excepción.
 */
export async function notifyNewEnvioToCouriers({ envioId, esUrgente = false }) {
  if (!ensureVapidConfigured()) {
    return { sent: 0, purged: 0, skipped: 'missing_vapid' };
  }

  try {
    const admin = createAdminClient();
    const { data: couriers, error: courierError } = await admin
      .from('profiles')
      .select('id')
      .in('rol', ['repartidor', 'admin'])
      .eq('activo', true);

    if (courierError || !couriers || couriers.length === 0) {
      return { sent: 0, purged: 0 };
    }

    const courierIds = couriers.map((c) => c.id);
    const { data: subscriptions, error: subError } = await admin
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .in('user_id', courierIds);

    if (subError || !subscriptions || subscriptions.length === 0) {
      return { sent: 0, purged: 0 };
    }

    // Payload genérico sin detalles médicos/prótesis en pantalla de bloqueo
    const payload = JSON.stringify({
      title: esUrgente ? 'Aviso URGENTE de recogida' : 'Nuevo aviso de recogida',
      body: esUrgente
        ? 'Tienes un envío urgente listo para recoger.'
        : 'Hay un envío listo para recoger en la cola.',
      envioId,
      esUrgente: Boolean(esUrgente),
    });

    const results = await Promise.allSettled(
      subscriptions.map((sub) => sendWithTimeout(sub, payload, 3000))
    );

    const expiredIds = [];
    let sent = 0;

    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        sent += 1;
      } else {
        const statusCode = result.reason?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          expiredIds.push(subscriptions[index].id);
        } else {
          console.error('Error enviando Web Push:', {
            statusCode,
            message: result.reason?.message,
            body: result.reason?.body,
            endpoint: subscriptions[index]?.endpoint?.slice(0, 60),
          });
        }
      }
    });

    if (expiredIds.length > 0) {
      await admin.from('push_subscriptions').delete().in('id', expiredIds);
    }

    return { sent, purged: expiredIds.length };
  } catch (err) {
    console.error('Error best-effort en notifyNewEnvioToCouriers:', err);
    return { sent: 0, purged: 0, error: err.message };
  }
}
