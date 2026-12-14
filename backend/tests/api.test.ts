// Testes de aceitação (secção 11 do plano) contra um PostgreSQL real.
// TEST_DATABASE_URL tem de apontar para uma base de dados DESCARTÁVEL: o esquema "public" é apagado.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const URL_TESTE = process.env.TEST_DATABASE_URL;
if (!URL_TESTE) throw new Error('Defina TEST_DATABASE_URL com uma base de dados descartável.');
process.env.DATABASE_URL = URL_TESTE;
process.env.DATABASE_URL_UNPOOLED = URL_TESTE;
process.env.EXIGIR_2FA = '0';

let base = '', servidor: any, pool: any, totp: (s: string) => string;

class Cliente {
  cookie = '';
  async pedir(metodo: string, url: string, corpo?: unknown, cabecalhos: Record<string, string> = { 'x-requested-with': 'sige' }) {
    const r = await fetch(base + url, { method: metodo, headers: { ...cabecalhos, cookie: this.cookie, ...(corpo ? { 'content-type': 'application/json' } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
    const c = r.headers.get('set-cookie');
    if (c) this.cookie = c.split(';')[0];
    const tipo = r.headers.get('content-type') ?? '';
    return { estado: r.status, corpo: tipo.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) as any };
  }
  async ok(metodo: string, url: string, corpo?: unknown) {
    const r = await this.pedir(metodo, url, corpo);
    assert.ok(r.estado < 300, `${metodo} ${url} → ${r.estado} ${JSON.stringify(r.corpo).slice(0, 300)}`);
    return r.corpo;
  }
  async falha(estado: number, metodo: string, url: string, corpo?: unknown) {
    const r = await this.pedir(metodo, url, corpo);
    assert.equal(r.estado, estado, `${metodo} ${url} → ${r.estado} ${JSON.stringify(r.corpo).slice(0, 300)}`);
    return r.corpo;
  }
}

const admin = new Cliente(), direccao = new Cliente(), secretaria = new Cliente(), pedagogica = new Cliente(),
  prof1 = new Cliente(), prof2 = new Cliente(), tesouraria = new Cliente(), aluno = new Cliente();
const ids: any = {};
const hoje = new Date().toISOString().slice(0, 10);
const dia = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

async function entrar(c: Cliente, login: string, senha: string) {
  await c.ok('POST', '/auth/entrar', { login, senha });
}
/** Entra com a palavra-passe temporária e muda-a (obrigatório). */
async function activar(c: Cliente, login: string, temporaria: string) {
  await entrar(c, login, temporaria);
  await c.ok('POST', '/auth/mudar-senha', { actual: temporaria, nova: 'Palavra-Passe-2026' });
}

before(async () => {
  const limpar = new pg.Client({ connectionString: URL_TESTE });
  await limpar.connect();
  await limpar.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await limpar.end();
  const { emTransaccao } = await import('../../database/ligacao.mjs' as string);
  const { migrar } = await import('../../database/migrate.mjs' as string);
  const { semear } = await import('../../database/seed.mjs' as string);
  await emTransaccao(async (c: any) => { await migrar(c); await semear(c, { ADMIN_PASSWORD: 'Admin-Inicial-2026' }); });
  const app = (await import('../src/app.js')).default;
  pool = (await import('../src/db.js')).pool;
  totp = (await import('../src/auth.js')).totp;
  servidor = app.listen(0);
  base = `http://127.0.0.1:${servidor.address().port}/api`;
});
after(async () => { servidor?.close(); await pool?.end(); });

test('autenticação: CSRF, mudança obrigatória de palavra-passe e bloqueio', async () => {
  assert.equal((await admin.pedir('POST', '/auth/entrar', { login: 'admin', senha: 'x' }, {})).estado, 403);
  await admin.falha(401, 'GET', '/alunos');
  await entrar(admin, 'admin', 'Admin-Inicial-2026');
  assert.equal((await admin.falha(403, 'GET', '/alunos')).codigo, 'MUDAR_SENHA');
  await admin.ok('POST', '/auth/mudar-senha', { actual: 'Admin-Inicial-2026', nova: 'Palavra-Passe-2026' });

  for (const [c, login, perfil] of [[direccao, 'direccao', 'direccao'], [secretaria, 'secretaria', 'secretaria'], [pedagogica, 'pedagogica', 'pedagogica'], [tesouraria, 'tesouraria', 'tesouraria']] as const) {
    const u = await admin.ok('POST', '/utilizadores', { nome: login, login, perfis: [perfil] });
    await activar(c, login, u.senhaTemporaria);
  }
  const vitima = await admin.ok('POST', '/utilizadores', { nome: 'Bloqueio', login: 'bloqueio', perfis: ['secretaria'] });
  const x = new Cliente();
  for (let i = 0; i < 5; i++) await x.falha(401, 'POST', '/auth/entrar', { login: 'bloqueio', senha: 'errada' });
  await x.falha(423, 'POST', '/auth/entrar', { login: 'bloqueio', senha: vitima.senhaTemporaria });
});

test('preparação: ano lectivo, turmas, professores e alunos', async () => {
  const ano = await admin.ok('POST', '/anos', { designacao: 'Teste', data_inicio: dia(-90), data_fim: dia(270) });
  ids.ano = ano.id;
  await admin.ok('POST', `/anos/${ano.id}/actual`);
  await pedagogica.ok('POST', '/periodos', { ano_lectivo_id: ano.id, numero: 1, data_inicio: dia(-90), data_fim: dia(30) });
  await secretaria.ok('POST', '/periodos-matricula', { ano_lectivo_id: ano.id, tipo: 'matricula', data_inicio: dia(-5), data_fim: dia(5) });

  const classes = (await pedagogica.ok('GET', '/classes?limite=100')).itens;
  ids.c7 = classes.find((c: any) => c.nivel === 7).id;
  ids.c8 = classes.find((c: any) => c.nivel === 8).id;
  const discs = (await pedagogica.ok('GET', '/disciplinas?limite=100')).itens;
  ids.lp = discs.find((d: any) => d.codigo === 'LP').id;
  ids.mat = discs.find((d: any) => d.codigo === 'MAT').id;
  // Plano reduzido a duas disciplinas para o teste.
  for (const p of (await pedagogica.ok('GET', `/plano?classe=${ids.c7}&limite=100`)).itens) {
    if (![ids.lp, ids.mat].includes(p.disciplina_id)) await pedagogica.ok('DELETE', `/plano/${p.id}`);
  }
  const turno = (await pedagogica.ok('GET', '/turnos')).itens[0].id;
  const sala = await pedagogica.ok('POST', '/salas', { nome: 'Sala 1', capacidade: 40 });
  ids.turma = (await pedagogica.ok('POST', '/turmas', { codigo: '7A', ano_lectivo_id: ano.id, classe_id: ids.c7, turno_id: turno, sala_id: sala.id, capacidade: 2 })).id;
  ids.turma8 = (await pedagogica.ok('POST', '/turmas', { codigo: '8A', ano_lectivo_id: ano.id, classe_id: ids.c8, turno_id: turno, capacidade: 30 })).id;

  for (const [i, c, disc] of [[1, prof1, ids.lp], [2, prof2, ids.mat]] as const) {
    const f = await secretaria.ok('POST', '/funcionarios', { numero: `F00${i}`, nome: `Professor ${i}` });
    const p = await secretaria.ok('POST', '/professores', { funcionario_id: f.id });
    const conta = await admin.ok('POST', '/contas', { tipo: 'funcionario', id: f.id, perfis: ['professor'] });
    await activar(c, conta.login, conta.senhaTemporaria);
    ids[`atr${i}`] = (await pedagogica.ok('POST', '/atribuicoes', { turma_id: ids.turma, disciplina_id: disc, professor_id: p.id })).id;
    ids[`prof${i}`] = p.id;
  }
  ids.alunos = [];
  for (const nome of ['Aluno Um', 'Aluno Dois', 'Aluno Três']) {
    ids.alunos.push((await secretaria.ok('POST', '/alunos', { nome, sexo: 'M', data_nascimento: '2013-05-01' })).id);
  }
  assert.equal((await secretaria.falha(409, 'POST', '/alunos', { nome: 'aluno um', sexo: 'M', data_nascimento: '2013-05-01' })).codigo, 'DUPLICADO');
});

test('matrículas: duplicada, turma errada ou cheia são recusadas', async () => {
  const [a, b, c] = ids.alunos;
  const nova = (estudante_id: number, extra = {}) => ({ estudante_id, ano_lectivo_id: ids.ano, classe_id: ids.c7, turma_id: ids.turma, ...extra });
  await secretaria.falha(409, 'POST', '/matriculas', nova(a, { turma_id: ids.turma8 }));
  ids.m1 = (await secretaria.ok('POST', '/matriculas', nova(a))).id;
  await secretaria.falha(409, 'POST', '/matriculas', nova(a, { turma_id: null }));
  ids.m2 = (await secretaria.ok('POST', '/matriculas', nova(b))).id;
  assert.match((await secretaria.falha(409, 'POST', '/matriculas', nova(c))).erro, /vagas/);
  await secretaria.falha(403, 'POST', '/matriculas', nova(c, { turma_id: null, excepcao: true, motivo: 'x' }));
  assert.equal((await secretaria.ok('POST', `/matriculas/${ids.m1}/confirmar`)).estado, 'condicional');
  const d = (await secretaria.ok('GET', `/matriculas/${ids.m1}`)).documentos.map((x: any) => ({ tipo: x.tipo, entregue: true }));
  await secretaria.ok('PUT', `/matriculas/${ids.m1}/documentos`, { documentos: d });
  assert.equal((await secretaria.ok('POST', `/matriculas/${ids.m1}/confirmar`)).estado, 'confirmada');
});

test('notas: professor só na sua turma e dentro da escala', async () => {
  await prof1.falha(403, 'GET', `/avaliacao/grelha?atribuicao=${ids.atr2}&trimestre=1`);
  const nota = (valor: number) => ({ atribuicao_id: ids.atr1, trimestre: 1, notas: [{ matricula_id: ids.m1, componente: 'MAC', valor }] });
  await prof1.falha(400, 'PUT', '/avaliacao/grelha', nota(21));
  await prof2.falha(403, 'PUT', '/avaliacao/grelha', nota(10));
  // Turma onde não lecciona: nem alunos, nem assiduidade.
  await prof1.falha(403, 'GET', `/turmas/${ids.turma8}/alunos`);
  await prof1.falha(403, 'GET', `/presencas/resumo?turma=${ids.turma8}`);
  await secretaria.falha(403, 'PUT', '/avaliacao/grelha', nota(10));
  await prof1.falha(409, 'POST', '/avaliacao/pautas', { atribuicao_id: ids.atr1, trimestre: 1, accao: 'submeter' });
});

test('pautas: fluxo completo, médias, bloqueio e rectificação auditada', async () => {
  for (const tri of [1, 2, 3]) {
    for (const [c, atr, v1, v2] of [[prof1, ids.atr1, 14, 8], [prof2, ids.atr2, 12, 9]] as const) {
      const notas = [[ids.m1, v1], [ids.m2, v2]].flatMap(([m, v]) => ['MAC', 'NPP', 'NPT'].map((componente) => ({ matricula_id: m, componente, valor: v })));
      await c.ok('PUT', '/avaliacao/grelha', { atribuicao_id: atr, trimestre: tri, notas });
      await c.ok('POST', '/avaliacao/pautas', { atribuicao_id: atr, trimestre: tri, accao: 'submeter' });
      await c.falha(403, 'POST', '/avaliacao/pautas', { atribuicao_id: atr, trimestre: tri, accao: 'verificar' });
      await pedagogica.ok('POST', '/avaliacao/pautas', { atribuicao_id: atr, trimestre: tri, accao: 'verificar' });
      await direccao.ok('POST', '/avaliacao/pautas', { atribuicao_id: atr, trimestre: tri, accao: 'validar' });
      await direccao.ok('POST', '/avaliacao/pautas', { atribuicao_id: atr, trimestre: tri, accao: 'publicar' });
    }
  }
  const alterar = { atribuicao_id: ids.atr1, trimestre: 1, notas: [{ matricula_id: ids.m1, componente: 'MAC', valor: 20 }] };
  await prof1.falha(409, 'PUT', '/avaliacao/grelha', alterar);
  await assert.rejects(pool.query('UPDATE notas SET valor=20 WHERE matricula_id=$1', [ids.m1]), /bloqueada/);

  await direccao.ok('POST', '/avaliacao/pauta-final', {}).catch(() => {});
  assert.equal((await pedagogica.ok('POST', '/avaliacao/pauta-final', { turma_id: ids.turma })).gravados, 2);
  const final = await pedagogica.ok('GET', `/avaliacao/pauta-final?turma=${ids.turma}`);
  const por = (m: number) => final.alunos.find((a: any) => a.matricula_id === m);
  assert.equal(por(ids.m1).situacao, 'transita');
  assert.equal(por(ids.m1).media, 13);
  assert.equal(por(ids.m2).situacao, 'nao_transita');

  const rect = { atribuicao_id: ids.atr1, trimestre: 1, matricula_id: ids.m1, componente: 'MAC', valor: 17 };
  await prof1.falha(403, 'POST', '/avaliacao/rectificar', { ...rect, motivo: 'erro' });
  await direccao.falha(400, 'POST', '/avaliacao/rectificar', rect);
  await direccao.ok('POST', '/avaliacao/rectificar', { ...rect, motivo: 'Erro de transcrição' });
  const h = await direccao.ok('GET', `/avaliacao/pautas/historico?atribuicao=${ids.atr1}&trimestre=1`);
  assert.equal(h[0].accao, 'rectificar');
  assert.equal(h[0].versao, 2);
  const log = await direccao.ok('GET', '/auditoria?entidade=notas');
  assert.ok(log.itens.some((l: any) => l.acao === 'UPDATE' && l.antes.valor === 14 && l.depois.valor === 17));
});

test('presenças, alerta de faltas e horários sem conflito', async () => {
  for (let t = 1; t <= 4; t++) {
    await prof1.ok('PUT', '/presencas/aula', { atribuicao_id: ids.atr1, data: hoje, tempo: t, presencas: [{ matricula_id: ids.m2, estado: 'falta' }, { matricula_id: ids.m1, estado: 'presente' }] });
  }
  await prof1.falha(400, 'PUT', '/presencas/aula', { atribuicao_id: ids.atr1, data: dia(3), tempo: 1, presencas: [{ matricula_id: ids.m1, estado: 'presente' }] });
  const aula = await prof1.ok('GET', `/presencas/aula?atribuicao=${ids.atr1}&data=${hoje}&tempo=1`);
  await pedagogica.ok('POST', '/presencas/justificar', { aula_id: aula.aula.id, matricula_id: ids.m2, justificacao: 'Atestado' });
  assert.equal((await pedagogica.ok('GET', `/presencas/faltas?turma=${ids.turma}`)).length, 4);

  await pedagogica.ok('POST', '/horarios', { atribuicao_id: ids.atr1, dia: 1, tempo: 1 });
  assert.match((await pedagogica.falha(409, 'POST', '/horarios', { atribuicao_id: ids.atr2, dia: 1, tempo: 1 })).erro, /turma/);
  await pedagogica.falha(400, 'POST', '/horarios', { atribuicao_id: ids.atr2, dia: 1, tempo: 7 });
  const g = await pedagogica.ok('POST', '/horarios/gerar', { turma_id: ids.turma, substituir: true });
  assert.equal(g.colocados, 10);
});

test('documentos, PDF, verificação pública e portal', async () => {
  const d = await secretaria.ok('POST', '/documentos', { estudante_id: ids.alunos[0], tipo: 'declaracao_notas' });
  assert.equal(d.estado, 'pendente');
  await secretaria.falha(403, 'POST', `/documentos/${d.id}/validar`);
  await direccao.ok('POST', `/documentos/${d.id}/validar`);
  assert.equal((await secretaria.ok('GET', `/documentos/${d.id}/pdf`)).subarray(0, 4).toString(), '%PDF');
  const codigo = (await secretaria.ok('GET', '/documentos'))[0].codigo_verificacao;
  assert.equal((await new Cliente().ok('GET', `/publico/verificar/${codigo}`)).estado, 'validado');
  await secretaria.falha(409, 'POST', '/documentos', { estudante_id: ids.alunos[0], tipo: 'certificado' });

  const conta = await secretaria.ok('POST', '/contas', { tipo: 'estudante', id: ids.alunos[0] });
  await activar(aluno, conta.login, conta.senhaTemporaria);
  await aluno.falha(403, 'GET', '/alunos');
  await aluno.falha(403, 'GET', `/portal/alunos/${ids.alunos[1]}`);
  const portal = await aluno.ok('GET', `/portal/alunos/${ids.alunos[0]}`);
  assert.equal(portal.notas.length, 2);
  await aluno.ok('POST', `/portal/alunos/${ids.alunos[0]}/pedidos`, { disciplina_id: ids.lp, trimestre: 1, tipo: 'reapreciacao', motivo: 'Rever a prova' });
  const enc = await secretaria.ok('POST', `/alunos/${ids.alunos[0]}/encarregados`, { novo: { nome: 'Encarregado Teste', telefone: '923000000' }, parentesco: 'Pai', principal: true });
  assert.ok(enc.ok);
});

test('financeiro: cobrança, pagamento, excesso e anulação', async () => {
  const tipo = await tesouraria.ok('POST', '/financeiro/tipos', { nome: 'Emolumento', valor: 1000 });
  await tesouraria.ok('POST', '/financeiro/descontos', { estudante_id: ids.alunos[1], percentagem: 100, motivo: 'Isenção' });
  const g = await tesouraria.ok('POST', '/financeiro/cobrancas/gerar', { tipo_cobranca_id: tipo.id, ano_lectivo_id: ids.ano, referencia: '2026', vencimento: dia(10) });
  assert.equal(g.criadas, 2);
  const c = (await tesouraria.ok('GET', '/financeiro/cobrancas?estado=pendente')).itens[0];
  await tesouraria.falha(409, 'POST', '/financeiro/pagamentos', { cobranca_id: c.id, valor: 2000, metodo: 'numerario' });
  const p = await tesouraria.ok('POST', '/financeiro/pagamentos', { cobranca_id: c.id, valor: 400, metodo: 'tpa' });
  assert.equal((await tesouraria.ok('GET', '/financeiro/cobrancas?estado=parcial')).itens[0].divida, 600);
  assert.equal((await tesouraria.ok('GET', `/financeiro/pagamentos/${p.id}/recibo.pdf`)).subarray(0, 4).toString(), '%PDF');
  await tesouraria.ok('POST', `/financeiro/pagamentos/${p.id}/anular`, { motivo: 'Erro' });
  await assert.rejects(pool.query('DELETE FROM pagamentos'), /não pode ser eliminado/);
});

test('todas as consultas, relatórios e exportações respondem', async () => {
  const get: [Cliente, string[]][] = [
    [admin, ['/auth/eu', '/painel', '/utilizadores', '/perfis', '/escola', '/anos', '/cursos', '/classes', '/turnos', '/salas', '/disciplinas', '/plano', '/turmas', `/turmas/${ids.turma}/alunos`, '/atribuicoes', '/departamentos', '/cargos', '/funcionarios', '/professores']],
    [secretaria, ['/painel', '/alunos?q=Um', `/alunos/${ids.alunos[0]}`, '/encarregados', '/matriculas', '/periodos-matricula', '/inscricoes', `/matriculas/${ids.m1}/comprovativo.pdf`, `/inscricoes/lista.pdf?ano=${ids.ano}&classe=${ids.c7}`, '/arquivo', '/comunicados', '/notificacoes', '/relatorios']],
    [pedagogica, ['/avaliacao/atribuicoes', `/avaliacao/pauta?turma=${ids.turma}&trimestre=1`, `/avaliacao/pauta?turma=${ids.turma}&trimestre=1&formato=pdf`, `/avaliacao/pauta-final?turma=${ids.turma}&formato=xlsx`, `/avaliacao/pauta-final?turma=${ids.turma}&formato=pdf`,
      `/avaliacao/mini-pauta?atribuicao=${ids.atr1}&trimestre=1&formato=pdf`, `/avaliacao/exames?turma=${ids.turma}`, `/avaliacao/regras?ano=${ids.ano}&classe=${ids.c7}`, '/avaliacao/pedidos', `/presencas/resumo?turma=${ids.turma}`, `/presencas/resumo?turma=${ids.turma}&formato=pdf`,
      `/horarios?turma=${ids.turma}`, `/horarios?professor=${ids.prof1}`, `/horarios/pdf?turma=${ids.turma}`, '/relatorios/aproveitamento', '/relatorios/aproveitamento?formato=xlsx', '/relatorios/alunos_por_turma?formato=pdf', '/relatorios/matriculas', '/relatorios/transferencias', '/relatorios/funcionarios', '/relatorios/assiduidade?formato=xlsx']],
    [tesouraria, ['/painel', '/financeiro/tipos', '/financeiro/descontos', '/financeiro/pagamentos', '/relatorios/receitas', '/relatorios/movimentos?formato=pdf', '/relatorios/dividas?formato=xlsx']],
    [direccao, ['/painel', '/auditoria', '/documentos']],
    [prof1, ['/painel', '/alunos', '/turmas', '/atribuicoes', '/horarios', '/avaliacao/atribuicoes', '/comunicados']],
  ];
  for (const [c, urls] of get) for (const u of urls) await c.ok('GET', u);
  await secretaria.ok('POST', '/comunicados', { titulo: 'Aviso', conteudo: 'Reunião', publico: 'turma', turma_id: ids.turma });
  assert.equal((await aluno.ok('GET', '/comunicados')).length, 1);
});

test('mini-pauta: exportar e importar Excel', async () => {
  const xlsx = await prof1.ok('GET', `/avaliacao/mini-pauta?atribuicao=${ids.atr1}&trimestre=1&formato=xlsx`);
  // Pauta publicada: a importação é recusada.
  await prof1.falha(409, 'POST', '/avaliacao/grelha/importar', { atribuicao_id: ids.atr1, trimestre: 1, nome: 'm.xlsx', conteudo: xlsx.toString('base64') });
});

test('2FA: activação e exigência do código', async () => {
  const s = await tesouraria.ok('POST', '/auth/2fa/iniciar');
  await tesouraria.ok('POST', '/auth/2fa/confirmar', { codigo: totp(s.segredo) });
  const x = new Cliente();
  assert.equal((await x.falha(401, 'POST', '/auth/entrar', { login: 'tesouraria', senha: 'Palavra-Passe-2026' })).codigo, '2FA');
  await x.ok('POST', '/auth/entrar', { login: 'tesouraria', senha: 'Palavra-Passe-2026', codigo: totp(s.segredo) });
});

test('ano encerrado: apenas consulta, dados completos', async () => {
  await direccao.ok('POST', `/anos/${ids.ano}/encerrar`);
  await secretaria.falha(409, 'POST', '/matriculas', { estudante_id: ids.alunos[2], ano_lectivo_id: ids.ano, classe_id: ids.c7, excepcao: false });
  await secretaria.falha(409, 'POST', `/matriculas/${ids.m2}/anular`, { motivo: 'x' });
  await assert.rejects(pool.query('UPDATE turmas SET capacidade=50 WHERE id=$1', [ids.turma]), /encerrado/);
  assert.equal((await pedagogica.ok('GET', `/avaliacao/pauta-final?turma=${ids.turma}`)).alunos.length, 2);
});
