import crypto from 'crypto';

export const config = {
  api: {
    bodyParser: false, // Needed so we can verify Paddle's raw-body signature
  },
};

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function verifyPaddleSignature(rawBody, signatureHeader, secretKey) {
  if (!signatureHeader || !secretKey) return false;
  const parts = {};
  const h1Signatures = [];
  for (const item of signatureHeader.split(';')) {
    const [k, v] = item.split('=');
    if (k === 'ts') parts.ts = v;
    if (k === 'h1') h1Signatures.push(v);
  }
  if (!parts.ts || h1Signatures.length === 0) return false;

  const signedPayload = `${parts.ts}:${rawBody}`;
  const expected = crypto
    .createHmac('sha256', secretKey)
    .update(signedPayload)
    .digest('hex');

  return h1Signatures.some((sig) => {
    try {
      return crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'));
    } catch {
      return false;
    }
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const rawBody = await readRawBody(req);
    const sigHeader = req.headers['paddle-signature'];
    const webhookSecret = process.env.PADDLE_WEBHOOK_SECRET;

    if (!verifyPaddleSignature(rawBody, sigHeader, webhookSecret)) {
      return res.status(401).json({ error: 'Invalid Paddle signature' });
    }

    const event = JSON.parse(rawBody);
    const eventType = event.event_type;
    const data = event.data || {};
    const userId = data.custom_data?.user_id;

    if (!userId) {
      return res.status(200).json({ ok: true, note: 'No user_id in custom_data' });
    }

    const supabaseUrl = process.env.SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    let plan = null;
    let subscriptionStatus = null;

    if (['subscription.activated', 'subscription.created', 'transaction.completed'].includes(eventType)) {
      plan = 'pro';
      subscriptionStatus = 'active';
    } else if (['subscription.canceled', 'subscription.past_due'].includes(eventType)) {
      plan = 'free';
      subscriptionStatus = eventType.split('.')[1];
    }

    if (plan) {
      await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          plan,
          subscription_status: subscriptionStatus,
          paddle_customer_id: data.customer_id || null,
          updated_at: new Date().toISOString(),
        }),
      });
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
