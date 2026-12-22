import { normalizeSignInEmail } from './accountStore.js';

// Sends one email through the provider the site already uses for sign-in codes
// (STUDIO_EMAIL_PROVIDER). Throws when it was not accepted. Never logs content.
const base64 = bytes => {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
};

export function emailSender(env, fetchImpl = globalThis.fetch) {
  const resend = env?.STUDIO_EMAIL_PROVIDER === 'resend';
  return async ({ to, subject, text, html = null, replyTo = null, photo = null }) => {
    const from = normalizeSignInEmail(env?.STUDIO_EMAIL_FROM);
    if (!from || !env.STUDIO_EMAIL_API_TOKEN || (!resend && !env.STUDIO_EMAIL_ACCOUNT_ID)) throw new Error('Email is not set up.');
    const endpoint = resend ? 'https://api.resend.com/emails'
      : `https://api.cloudflare.com/client/v4/accounts/${env.STUDIO_EMAIL_ACCOUNT_ID}/email/sending/send`;
    const post = async withPhoto => {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(8_000),
        headers: { authorization: `Bearer ${env.STUDIO_EMAIL_API_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from, to, subject, text,
          ...(html ? { html } : {}),
          ...(replyTo ? { reply_to: replyTo } : {}),
          ...(withPhoto ? { attachments: [resend
            ? { content: base64(photo), filename: 'photo.jpg' }
            : { content: base64(photo), filename: 'photo.jpg', type: 'image/jpeg', disposition: 'attachment' }] } : {}),
        }),
      });
      if (!response.ok) return false;
      const answer = await response.json().catch(() => ({}));
      return resend ? typeof answer.id === 'string' && answer.id.length > 0
        : answer.success === true && [...(answer.result?.queued || []), ...(answer.result?.delivered || [])].includes(to);
    };
    // A provider that refuses the photo must not cost the maker the message:
    // the photo is in Studio as well.
    if (await post(Boolean(photo)) || (photo && await post(false))) return;
    throw new Error('Email delivery was not accepted.');
  };
}
