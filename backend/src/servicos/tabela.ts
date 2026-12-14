import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { Erro } from '../erros.js';
import { enviar } from './ficheiros.js';
import { gerarPdf, type Coluna } from './pdf.js';

export const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function gerarExcel(titulo: string, colunas: string[], linhas: unknown[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(titulo.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31));
  ws.addRow(colunas).font = { bold: true };
  for (const l of linhas) {
    // Texto que começa por = + - @ é prefixado para não ser lido como fórmula.
    ws.addRow(l.map((v) => (typeof v === 'string' && /^[=+\-@]/.test(v) ? `'${v}` : v ?? '')));
  }
  colunas.forEach((c, i) => (ws.getColumn(i + 1).width = Math.min(45, Math.max(9, c.length + 2, ...linhas.map((l) => String(l[i] ?? '').length + 2)))));
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Lê a primeira folha como lista de objectos, usando a primeira linha como cabeçalho. */
export async function lerExcel(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any).catch(() => { throw new Erro(400, 'Não foi possível ler o ficheiro Excel.'); });
  const ws = wb.worksheets[0];
  if (!ws) throw new Erro(400, 'O ficheiro não tem folhas.');
  const cab: string[] = [];
  ws.getRow(1).eachCell((c, i) => (cab[i] = String(c.value ?? '').trim()));
  const linhas: Record<string, unknown>[] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const o: Record<string, unknown> = {};
    cab.forEach((k, i) => {
      const v: any = row.getCell(i).value;
      o[k] = v && typeof v === 'object' ? (v.result ?? v.text ?? null) : v;
    });
    linhas.push(o);
  });
  return linhas;
}

/** Responde com a mesma tabela em JSON, Excel ou PDF. */
export async function responderTabela(res: Response, formato: unknown, titulo: string, colunas: Coluna[], linhas: unknown[][], extra: { destaque?: (v: unknown, l: number, c: number) => boolean; subtitulo?: string; assinaturas?: string[] } = {}) {
  if (formato === 'xlsx') return enviar(res, await gerarExcel(titulo, colunas.map((c) => c.t), linhas), MIME_XLSX, `${titulo}.xlsx`);
  if (formato === 'pdf') {
    const pdf = await gerarPdf({
      titulo, paisagem: colunas.length > 6,
      blocos: [
        ...(extra.subtitulo ? [{ p: extra.subtitulo, centro: true }] : []),
        { colunas, linhas, destaque: extra.destaque },
        ...(extra.assinaturas ? [{ assinaturas: extra.assinaturas }] : []),
      ],
    });
    return enviar(res, pdf, 'application/pdf', `${titulo}.pdf`);
  }
  res.json({ titulo, colunas: colunas.map((c) => c.t), linhas });
}
