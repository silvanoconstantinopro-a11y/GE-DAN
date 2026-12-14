import { Router } from 'express';
import { z } from 'zod';
import { exigir, soProfessor } from '../auth.js';
import { id, inteiro } from '../crud.js';
import { q, tx, um, type Db } from '../db.js';
import { Erro, naoEncontrado } from '../erros.js';
import { enviar } from '../servicos/ficheiros.js';
import { gerarPdf } from '../servicos/pdf.js';

const r = Router();
export const DIAS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

export function lerHorario(filtro: 'turma' | 'professor', valor: number, db?: Db) {
  const col = filtro === 'turma' ? 'h.turma_id' : 'h.professor_id';
  return q(
    `SELECT h.id, h.dia, h.tempo, h.atribuicao_id, d.codigo AS sigla, d.nome AS disciplina, t.codigo AS turma, s.nome AS sala,
            f.nome AS professor, tu.nome AS turno, to_char(tu.hora_inicio + make_interval(mins => (h.tempo-1)*(tu.duracao_tempo+tu.intervalo_minutos)), 'HH24:MI') AS hora
       FROM horarios h JOIN atribuicoes a ON a.id=h.atribuicao_id JOIN disciplinas d ON d.id=a.disciplina_id JOIN turmas t ON t.id=h.turma_id
       JOIN turnos tu ON tu.id=h.turno_id LEFT JOIN salas s ON s.id=h.sala_id JOIN professores p ON p.id=h.professor_id
       JOIN funcionarios f ON f.id=p.funcionario_id JOIN anos_lectivos an ON an.id=h.ano_lectivo_id
      WHERE ${col}=$1 ${filtro === 'professor' ? `AND an.estado='actual'` : ''} ORDER BY tu.hora_inicio, h.tempo, h.dia`, [valor], db);
}

const alvo = (query: any, professorId: number | null, soProf: boolean): ['turma' | 'professor', number] => {
  if (query.turma) return ['turma', id.parse(query.turma)];
  if (soProf) return ['professor', professorId!];
  return ['professor', id.parse(query.professor)];
};

r.get('/', exigir('estrutura:ver'), async (req, res) => {
  res.json(await lerHorario(...alvo(req.query, req.u.professorId, soProfessor(req.u))));
});

r.post('/', exigir('estrutura:editar'), async (req, res) => {
  const b = z.object({ atribuicao_id: id, dia: inteiro(1, 6), tempo: inteiro(1, 6) }).parse(req.body);
  await tx(req.u.id, (c) => c.query(
    `INSERT INTO horarios (atribuicao_id,dia,tempo,turma_id,professor_id,turno_id,ano_lectivo_id) VALUES ($1,$2,$3,0,0,0,0)`, [b.atribuicao_id, b.dia, b.tempo]));
  res.status(201).json({ ok: true });
});
r.delete('/:id', exigir('estrutura:editar'), async (req, res) => {
  const x = await tx(req.u.id, (c) => c.query('DELETE FROM horarios WHERE id=$1', [id.parse(req.params.id)]));
  if (!x.rowCount) throw naoEncontrado();
  res.json({ ok: true });
});

/** Geração assistida: distribui os tempos semanais de cada disciplina sem criar conflitos. */
r.post('/gerar', exigir('estrutura:editar'), async (req, res) => {
  const b = z.object({ turma_id: id, substituir: z.boolean().default(false) }).parse(req.body);
  const resultado = await tx(req.u.id, async (c) => {
    const turma = await um('SELECT * FROM turmas WHERE id=$1 FOR UPDATE', [b.turma_id], c);
    if (!turma) throw naoEncontrado();
    if (b.substituir) await c.query('DELETE FROM horarios WHERE turma_id=$1', [b.turma_id]);
    const atrs = await q(
      `SELECT a.id, a.professor_id, d.codigo, cd.tempos_semanais, (SELECT count(*) FROM horarios h WHERE h.atribuicao_id=a.id) AS feitos
         FROM atribuicoes a JOIN disciplinas d ON d.id=a.disciplina_id JOIN classe_disciplinas cd ON cd.classe_id=$2 AND cd.disciplina_id=a.disciplina_id
        WHERE a.turma_id=$1 ORDER BY cd.tempos_semanais DESC`, [b.turma_id, turma.classe_id], c);
    if (!atrs.length) throw new Erro(409, 'Atribua primeiro os professores às disciplinas da turma.');
    const ocupados = await q('SELECT dia,tempo,turma_id,professor_id,sala_id,turno_id FROM horarios WHERE ano_lectivo_id=$1', [turma.ano_lectivo_id], c);
    const livre = (prof: number, dia: number, tempo: number) => !ocupados.some((o) => o.dia === dia && o.tempo === tempo &&
      (o.turma_id === turma.id || (o.turno_id === turma.turno_id && (o.professor_id === prof || (turma.sala_id && o.sala_id === turma.sala_id)))));
    const porColocar: string[] = [];
    let colocados = 0;
    for (const a of atrs) {
      const porDia = [0, 0, 0, 0, 0];
      for (let n = a.feitos; n < a.tempos_semanais; n++) {
        // Prefere os dias em que a disciplina aparece menos e os primeiros tempos.
        const opcoes = [1, 2, 3, 4, 5].flatMap((dia) => [1, 2, 3, 4, 5, 6].map((tempo) => ({ dia, tempo })))
          .filter((o) => porDia[o.dia - 1] < 2 && livre(a.professor_id, o.dia, o.tempo))
          .sort((x, y) => porDia[x.dia - 1] - porDia[y.dia - 1] || x.tempo - y.tempo || x.dia - y.dia);
        if (!opcoes.length) { porColocar.push(`${a.codigo} (${a.tempos_semanais - n})`); break; }
        const o = opcoes[0];
        await c.query('INSERT INTO horarios (atribuicao_id,dia,tempo,turma_id,professor_id,turno_id,ano_lectivo_id) VALUES ($1,$2,$3,0,0,0,0)', [a.id, o.dia, o.tempo]);
        ocupados.push({ ...o, turma_id: turma.id, professor_id: a.professor_id, sala_id: turma.sala_id, turno_id: turma.turno_id });
        porDia[o.dia - 1]++;
        colocados++;
      }
    }
    return { colocados, porColocar };
  });
  res.json(resultado);
});

r.get('/pdf', exigir('estrutura:ver'), async (req, res) => {
  const [tipo, valor] = alvo(req.query, req.u.professorId, soProfessor(req.u));
  const h = await lerHorario(tipo, valor);
  const nome = h[0] ? (tipo === 'turma' ? h[0].turma : h[0].professor) : '';
  const dias = h.some((x) => x.dia === 6) ? 6 : 5;
  const linhas = [...new Set(h.map((x) => `${x.turno}|${x.tempo}|${x.hora}`))].map((k) => {
    const [turno, tempo, hora] = k.split('|');
    return [`${tempo}.º · ${hora}`, ...DIAS.slice(0, dias).map((_, i) => h.filter((x) => x.dia === i + 1 && String(x.tempo) === tempo && x.turno === turno)
      .map((x) => `${x.sigla} ${tipo === 'turma' ? x.professor : x.turma}${x.sala ? ' · ' + x.sala : ''}`).join(' / '))];
  });
  const pdf = await gerarPdf({ titulo: `Horário ${nome}`, paisagem: true, blocos: [{ colunas: [{ t: 'Tempo', w: 1 }, ...DIAS.slice(0, dias).map((t) => ({ t, w: 2, a: 'c' as const }))], linhas }] });
  enviar(res, pdf, 'application/pdf', `horario-${nome}.pdf`);
});
export default r;
