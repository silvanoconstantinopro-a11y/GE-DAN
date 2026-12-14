import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { um } from '../db.js';

export interface Coluna { t: string; w?: number; a?: 'c' | 'd' }
export type Bloco =
  | { p: string; centro?: boolean; negrito?: boolean; tamanho?: number }
  | { colunas: Coluna[]; linhas: unknown[][]; destaque?: (valor: unknown, linha: number, coluna: number) => boolean }
  | { assinaturas: string[] }
  | { espaco: number };

/** As fontes base do PDF só cobrem o alfabeto latino (WinAnsi). */
const limpar = (v: unknown) => String(v ?? '').replace(/[^\x20-\x7E\xA0-\xFF–—‘’“”•…€]/g, '?');

function partir(texto: string, fonte: PDFFont, tam: number, largura: number) {
  const linhas: string[] = [];
  for (const paragrafo of String(texto ?? '').split('\n')) {
    let actual = '';
    for (let palavra of limpar(paragrafo).split(/\s+/)) {
      while (fonte.widthOfTextAtSize(palavra, tam) > largura && palavra.length > 1) {
        let n = palavra.length - 1;
        while (n > 1 && fonte.widthOfTextAtSize(palavra.slice(0, n), tam) > largura) n--;
        if (actual) { linhas.push(actual); actual = ''; }
        linhas.push(palavra.slice(0, n));
        palavra = palavra.slice(n);
      }
      const junto = actual ? `${actual} ${palavra}` : palavra;
      if (fonte.widthOfTextAtSize(junto, tam) <= largura) actual = junto;
      else { linhas.push(actual); actual = palavra; }
    }
    linhas.push(actual);
  }
  return linhas;
}

export async function gerarPdf(o: { titulo: string; blocos: Bloco[]; paisagem?: boolean; numero?: string; codigo?: string; marca?: string }) {
  const escola = (await um('SELECT * FROM escola WHERE id=1'))!;
  const doc = await PDFDocument.create();
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const forte = await doc.embedFont(StandardFonts.HelveticaBold);
  const [L, A] = o.paisagem ? [841.89, 595.28] : [595.28, 841.89];
  const M = 42, util = L - 2 * M;
  let pag!: PDFPage, y = 0;

  const escrever = (t: string, x: number, yy: number, tam = 10, f = normal, cor = rgb(0.08, 0.1, 0.14)) =>
    pag.drawText(t, { x, y: yy, size: tam, font: f, color: cor });
  const centrar = (t: string, tam: number, f: PDFFont) => { escrever(t, (L - f.widthOfTextAtSize(t, tam)) / 2, y, tam, f); y -= tam + 4; };
  const novaPagina = () => { pag = doc.addPage([L, A]); y = A - M; };
  const garantir = (h: number) => { if (y - h < M + 20) { novaPagina(); return true; } return false; };

  novaPagina();
  if (escola.logotipo) {
    const img = escola.logotipo_mime === 'image/png' ? await doc.embedPng(escola.logotipo) : await doc.embedJpg(escola.logotipo);
    const k = 52 / img.height;
    pag.drawImage(img, { x: (L - img.width * k) / 2, y: y - 52, width: img.width * k, height: 52 });
    y -= 66;
  }
  centrar('REPÚBLICA DE ANGOLA', 9, normal);
  centrar(limpar(escola.nome).toUpperCase(), 12, forte);
  const morada = [escola.endereco, escola.municipio, escola.provincia, escola.telefone].filter(Boolean).join(' · ');
  if (morada) centrar(limpar(morada), 8, normal);
  y -= 14;
  centrar(limpar(o.titulo).toUpperCase(), 14, forte);
  if (o.numero) centrar(`N.º ${o.numero}`, 9, normal);
  y -= 10;

  for (const b of o.blocos) {
    if ('espaco' in b) y -= b.espaco;
    else if ('p' in b) {
      const tam = b.tamanho ?? 10.5, f = b.negrito ? forte : normal;
      for (const linha of partir(b.p, f, tam, util)) {
        garantir(tam + 6);
        escrever(linha, b.centro ? (L - f.widthOfTextAtSize(linha, tam)) / 2 : M, y - tam, tam, f);
        y -= tam + 6;
      }
      y -= 4;
    } else if ('colunas' in b) {
      const tam = b.colunas.length > 12 ? 7 : 8.5;
      const total = b.colunas.reduce((s, c) => s + (c.w ?? 1), 0);
      const larg = b.colunas.map((c) => ((c.w ?? 1) / total) * util);
      const linhaTabela = (valores: unknown[], n: number) => {
        const cabecalho = n < 0;
        const celulas = valores.map((v, i) => {
          const f = cabecalho || b.destaque?.(v, n, i) ? forte : normal;
          return { f, l: partir(String(v ?? ''), f, tam, larg[i] - 6), vermelho: !cabecalho && f === forte };
        });
        const h = Math.max(...celulas.map((c) => c.l.length)) * (tam + 2) + 6;
        if (!cabecalho && garantir(h)) linhaTabela(b.colunas.map((c) => c.t), -1);
        let x = M;
        celulas.forEach((c, i) => {
          pag.drawRectangle({ x, y: y - h, width: larg[i], height: h, borderColor: rgb(0.6, 0.63, 0.68), borderWidth: 0.5, color: cabecalho ? rgb(0.91, 0.93, 0.96) : undefined });
          c.l.forEach((t, k) => {
            const w = c.f.widthOfTextAtSize(t, tam);
            const a = b.colunas[i].a;
            const tx = a === 'c' || cabecalho ? x + (larg[i] - w) / 2 : a === 'd' ? x + larg[i] - w - 3 : x + 3;
            escrever(t, tx, y - (tam + 2) * (k + 1) - 1, tam, c.f, c.vermelho ? rgb(0.75, 0.05, 0.05) : undefined);
          });
          x += larg[i];
        });
        y -= h;
      };
      garantir(48);
      linhaTabela(b.colunas.map((c) => c.t), -1);
      b.linhas.forEach((l, i) => linhaTabela(l, i));
      y -= 10;
    } else {
      garantir(80);
      y -= 34;
      const w = util / b.assinaturas.length;
      b.assinaturas.forEach((nome, i) => {
        const x = M + i * w;
        pag.drawLine({ start: { x: x + 14, y }, end: { x: x + w - 14, y }, thickness: 0.7 });
        partir(nome, normal, 9, w - 20).forEach((t, k) => escrever(t, x + (w - normal.widthOfTextAtSize(t, 9)) / 2, y - 12 - k * 11, 9));
      });
      y -= 40;
    }
  }

  const paginas = doc.getPages();
  paginas.forEach((p, i) => {
    pag = p;
    const hoje = new Date().toLocaleDateString('pt-PT', { timeZone: 'Africa/Luanda' });
    escrever(limpar(`Emitido pelo SIGE-DAN em ${hoje}${o.codigo ? ` · Código de verificação: ${o.codigo}` : ''}`), M, 24, 8);
    escrever(`${i + 1}/${paginas.length}`, L - M - 20, 24, 8);
    if (o.marca) p.drawText(limpar(o.marca), { x: L * 0.14, y: A * 0.28, size: 40, font: forte, rotate: degrees(40), color: rgb(0.8, 0.1, 0.1), opacity: 0.18 });
  });
  return doc.save();
}
