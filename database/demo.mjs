// Dados de DEMONSTRAÇÃO (fictícios) para experimentar o sistema. Nunca usar numa base com dados reais.
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { emTransaccao } from './ligacao.mjs';
import { migrar } from './migrate.mjs';
import { semear } from './seed.mjs';

const senha = process.env.DEMO_PASSWORD || 'Demo-' + randomBytes(6).toString('hex') + '-9';

await emTransaccao(async (c) => {
  await migrar(c);
  await semear(c);
  const um = async (sql, p) => (await c.query(sql, p)).rows[0];
  if (await um('SELECT 1 FROM estudantes LIMIT 1')) throw new Error('A base já tem alunos: a demonstração não é carregada.');
  const hash = await bcrypt.hash(senha, 12);
  const conta = async (login, nome, perfil) => {
    const u = await um('INSERT INTO usuarios (nome,login,senha_hash,deve_mudar_senha) VALUES ($1,$2,$3,false) RETURNING id', [nome, login, hash]);
    await c.query('INSERT INTO usuario_perfis SELECT $1, id FROM perfis WHERE codigo=$2', [u.id, perfil]);
    return u.id;
  };
  for (const p of ['direccao', 'secretaria', 'pedagogica', 'tesouraria']) await conta(`${p}.demo`, `${p[0].toUpperCase()}${p.slice(1)} (demonstração)`, p);

  const ano = (await um(`INSERT INTO anos_lectivos (designacao,data_inicio,data_fim,estado) VALUES ('2026/2027','2026-09-01','2027-07-31','actual') RETURNING id`)).id;
  await c.query(`INSERT INTO periodos_academicos (ano_lectivo_id,numero,data_inicio,data_fim) VALUES
    ($1,1,'2026-09-01','2026-12-23'), ($1,2,'2027-01-05','2027-04-02'), ($1,3,'2027-04-12','2027-07-30')`, [ano]);
  await c.query(`INSERT INTO periodos_matricula (ano_lectivo_id,tipo,data_inicio,data_fim) VALUES ($1,'matricula',current_date-30,current_date+60)`, [ano]);

  const salas = [];
  for (const n of [1, 2]) salas.push((await um('INSERT INTO salas (nome,capacidade) VALUES ($1,45) RETURNING id', [`Sala ${n}`])).id);
  const profs = [];
  for (let i = 1; i <= 6; i++) {
    const u = await conta(`professor${i}.demo`, `Professor Demonstração ${i}`, 'professor');
    const f = await um(`INSERT INTO funcionarios (numero,nome,cargo_id,usuario_id) SELECT $1,$2,id,$3 FROM cargos WHERE nome='Professor' RETURNING id`, [`PD${i}`, `Professor Demonstração ${i}`, u]);
    profs.push((await um('INSERT INTO professores (funcionario_id,especialidade) VALUES ($1,$2) RETURNING id', [f.id, 'Demonstração'])).id);
  }

  let numero = 0;
  for (const [k, [codigo, classe, turno]] of [['7A', '7ª Classe', 'Manhã'], ['10A-CFB', '10ª Classe CFB', 'Tarde']].entries()) {
    const t = await um(
      `INSERT INTO turmas (codigo,ano_lectivo_id,classe_id,turno_id,sala_id,director_id,capacidade)
       SELECT $1,$2,c.id,tu.id,$3,$4,40 FROM classes c, turnos tu WHERE c.nome=$5 AND tu.nome=$6 RETURNING id, classe_id`,
      [codigo, ano, salas[k], profs[k], classe, turno]);
    const plano = (await c.query('SELECT disciplina_id FROM classe_disciplinas WHERE classe_id=$1 ORDER BY id', [t.classe_id])).rows;
    const atrs = [];
    for (const [i, d] of plano.entries()) {
      atrs.push(await um('INSERT INTO atribuicoes (turma_id,disciplina_id,professor_id) VALUES ($1,$2,$3) RETURNING id, disciplina_id', [t.id, d.disciplina_id, profs[(i + k) % 6]]));
    }
    const matriculas = [];
    for (let i = 1; i <= 12; i++) {
      numero++;
      const e = await um(`INSERT INTO estudantes (nome,sexo,data_nascimento,endereco) VALUES ($1,$2,$3,'Morada de demonstração') RETURNING id, numero_processo`,
        [`Aluno Demonstração ${String(numero).padStart(2, '0')}`, i % 2 ? 'F' : 'M', `${k ? 2010 : 2013}-0${(i % 9) + 1}-15`]);
      const m = await um(`INSERT INTO matriculas (estudante_id,ano_lectivo_id,classe_id,turma_id,estado) VALUES ($1,$2,$3,$4,'confirmada') RETURNING id`, [e.id, ano, t.classe_id, t.id]);
      matriculas.push(m.id);
      if (numero === 1) {
        const ua = await conta(e.numero_processo.toLowerCase(), 'Aluno Demonstração 01', 'aluno');
        await c.query('UPDATE estudantes SET usuario_id=$2 WHERE id=$1', [e.id, ua]);
        const ue = await conta('encarregado.demo', 'Encarregado Demonstração', 'encarregado');
        const enc = await um(`INSERT INTO encarregados (nome,telefone,usuario_id) VALUES ('Encarregado Demonstração','900000000',$1) RETURNING id`, [ue]);
        await c.query(`INSERT INTO estudante_encarregados VALUES ($1,$2,'Encarregado',true)`, [e.id, enc.id]);
      }
    }
    // Notas do I trimestre nas três primeiras disciplinas (a primeira já publicada).
    for (const [d, a] of atrs.slice(0, 3).entries()) {
      for (const [i, m] of matriculas.entries()) {
        for (const [j, comp] of ['MAC', 'NPP', 'NPT'].entries()) {
          await c.query('INSERT INTO notas (matricula_id,disciplina_id,trimestre,componente,valor) VALUES ($1,$2,1,$3,$4)', [m, a.disciplina_id, comp, 7 + ((i * 5 + d * 3 + j) % 11)]);
        }
      }
      await c.query(`INSERT INTO pautas (turma_id,disciplina_id,trimestre,estado,publicada_em) VALUES ($1,$2,1,$3,$4)`,
        [t.id, a.disciplina_id, ['publicada', 'submetida', 'rascunho'][d], d === 0 ? new Date() : null]);
    }
    // Horário: preenche por ordem, sem conflitos.
    let dia = 1, tempo = 1;
    for (const a of atrs.slice(0, 6)) {
      for (let n = 0; n < 2; n++) {
        await c.query('INSERT INTO horarios (atribuicao_id,dia,tempo,turma_id,professor_id,turno_id,ano_lectivo_id) VALUES ($1,$2,$3,0,0,0,0)', [a.id, dia, tempo]);
        dia++;
        if (dia > 5) { dia = 1; tempo++; }
      }
    }
  }
  const tipo = (await um(`INSERT INTO tipos_cobranca (nome,valor) VALUES ('Emolumento de matrícula (demonstração)',2000) RETURNING id`)).id;
  await c.query(`INSERT INTO cobrancas (estudante_id,ano_lectivo_id,tipo_cobranca_id,referencia,valor,vencimento) SELECT estudante_id,$1,$2,'2026/2027',2000,current_date+15 FROM matriculas`, [ano, tipo]);
  await c.query(`INSERT INTO comunicados (titulo,conteudo,publico) VALUES ('Bem-vindos ao SIGE-DAN','Este é um comunicado de demonstração.','todos')`);
});

console.log('Demonstração carregada.');
console.log('Utilizadores: direccao.demo, secretaria.demo, pedagogica.demo, tesouraria.demo, professor1.demo … professor6.demo, p000001 (aluno), encarregado.demo');
console.log(process.env.DEMO_PASSWORD ? 'Palavra-passe: a definida em DEMO_PASSWORD.' : `Palavra-passe de todos: ${senha}`);
