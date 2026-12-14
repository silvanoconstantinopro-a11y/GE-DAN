import type { Response } from 'express';
import { Erro } from '../erros.js';

const TIPOS: Record<string, [string, number[]]> = {
  'application/pdf': ['.pdf', [0x25, 0x50, 0x44, 0x46]],
  'image/png': ['.png', [0x89, 0x50, 0x4e, 0x47]],
  'image/jpeg': ['.jpg', [0xff, 0xd8, 0xff]],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx', [0x50, 0x4b, 0x03, 0x04]],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx', [0x50, 0x4b, 0x03, 0x04]],
};

/** Lê um ficheiro em base64 (ou data URL) e confirma o tipo pelo conteúdo e pela extensão. */
export function lerFicheiro(base64: string, nome: string, maxBytes: number, permitidos = Object.keys(TIPOS)) {
  const buf = Buffer.from(base64.replace(/^data:[^,]*,/, ''), 'base64');
  if (!buf.length) throw new Erro(400, 'Ficheiro vazio.');
  if (buf.length > maxBytes) throw new Erro(413, `O ficheiro excede ${Math.round(maxBytes / 1024)} KB.`);
  const ext = nome.toLowerCase().replace(/^.*(?=\.)/, '').replace('.jpeg', '.jpg');
  const mime = permitidos.find((m) => TIPOS[m][0] === ext && TIPOS[m][1].every((b, i) => buf[i] === b));
  if (!mime) throw new Erro(400, 'Tipo de ficheiro não permitido.');
  return { buf, mime };
}

export function enviar(res: Response, buf: Uint8Array, mime: string, nome: string) {
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', `attachment; filename="${nome.replace(/[^\w.\-]+/g, '_')}"`);
  res.send(Buffer.from(buf));
}
