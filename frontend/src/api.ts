export class ErroApi extends Error {
  constructor(message: string, public estado: number, public codigo?: string, public dados?: any) { super(message); }
}

export async function api<T = any>(url: string, opcoes: { metodo?: string; corpo?: unknown } = {}): Promise<T> {
  const r = await fetch('/api' + url, {
    method: opcoes.metodo ?? 'GET',
    headers: { 'X-Requested-With': 'sige', ...(opcoes.corpo ? { 'Content-Type': 'application/json' } : {}) },
    body: opcoes.corpo ? JSON.stringify(opcoes.corpo) : undefined,
  }).catch(() => { throw new ErroApi('Sem ligação ao servidor.', 0); });
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && !url.startsWith('/auth/')) window.dispatchEvent(new Event('sessao-terminada'));
    throw new ErroApi(dados.erro ?? `Erro ${r.status}`, r.status, dados.codigo, dados.dados);
  }
  return dados as T;
}
export const post = (url: string, corpo: unknown = {}) => api(url, { metodo: 'POST', corpo });
export const put = (url: string, corpo: unknown) => api(url, { metodo: 'PUT', corpo });
export const apagar = (url: string) => api(url, { metodo: 'DELETE' });

/** Descarrega um ficheiro (PDF, Excel, arquivo) com a sessão actual. */
export async function baixar(url: string) {
  const r = await fetch('/api' + url);
  if (!r.ok) throw new ErroApi((await r.json().catch(() => ({}))).erro ?? 'Não foi possível descarregar.', r.status);
  const nome = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'ficheiro';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await r.blob());
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export const emBase64 = (f: File) => new Promise<string>((ok, falha) => {
  const l = new FileReader();
  l.onload = () => ok(String(l.result).split(',')[1]);
  l.onerror = falha;
  l.readAsDataURL(f);
});

export const dataPt = (d?: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—');
export const dataHora = (d?: string) => (d ? new Date(d).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const kz = (v: number) => v.toLocaleString('pt-PT', { minimumFractionDigits: 2 }) + ' Kz';
export const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Africa/Luanda' });
