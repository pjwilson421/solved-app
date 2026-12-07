import { validSession } from '../lib/session.js';
import { tokenFrom, verifyToken } from '../lib/supa.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST to start a conversation.' });
  }
  const origins = new Set(['https://www.solvedmedia.xyz', 'https://solvedmedia.xyz']);
  if (req.headers.host) origins.add('https://' + req.headers.host);
  if (!origins.has(req.headers.origin) || req.headers['sec-fetch-site'] === 'cross-site') {
    return res.status(403).json({ error: 'Start the conversation from SOLVED Studio.' });
  }
  const user = await verifyToken(tokenFrom(req.headers));
  const legacy = process.env.STUDIO_PASSWORD && process.env.STUDIO_SESSION_SECRET && validSession(req.headers.cookie);
  if (!user && !legacy) return res.status(401).json({ error: 'Sign in to start a conversation.' });
  if (!process.env.NUANCE_API_KEY) return res.status(503).json({ error: 'Nuance is not configured yet.' });
  try {
    const upstream = await fetch('https://api.nuancelabs.ai/session-tokens', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.NUANCE_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ end_user_id: user ? 'solved:' + user.id : 'solved:legacy-studio' }),
      signal: AbortSignal.timeout(15000),
    });
    if (!upstream.ok) {
      const messages = {
        401: 'Nuance rejected the server API key.',
        402: 'Your Nuance credits have run out.',
        403: 'Nuance account access is restricted. Check your Nuance dashboard.',
        409: 'Another Nuance conversation is active. End it before starting a new one.',
        429: 'Nuance is at its usage limit. Try again later.',
      };
      return res.status(upstream.status === 429 || upstream.status === 409 ? upstream.status : 502)
        .json({ error: messages[upstream.status] || 'Nuance could not start a conversation. Try again.' });
    }
    const data = await upstream.json();
    if (typeof data.token !== 'string' || !data.token.startsWith('st_')) throw new Error('Invalid session token');
    return res.status(200).json({ token: data.token, expires_at: data.expires_at });
  } catch {
    return res.status(502).json({ error: 'Could not reach Nuance. Please try again.' });
  }
}
