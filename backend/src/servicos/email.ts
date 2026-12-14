/** E-mail opcional através do Resend. Sem configuração, devolve false. */
export async function enviarEmail(para: string, assunto: string, texto: string) {
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  if (!RESEND_API_KEY || !EMAIL_FROM) return false;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: EMAIL_FROM, to: [para], subject: assunto, text: texto }),
  }).catch(() => null);
  return !!r?.ok;
}
