// Dados de base (idempotente): perfis, permissões, classes, disciplinas e administrador.
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { emTransaccao } from './ligacao.mjs';

const P = (s) => s.split(' ');
export const PERFIS = {
  superadmin: ['Administrador do sistema', true, P('usuarios:ver usuarios:editar configuracoes:ver configuracoes:editar auditoria:ver alunos:ver estrutura:ver estrutura:editar pessoal:ver comunicados:ver')],
  direccao: ['Direcção', true, P('usuarios:ver configuracoes:ver auditoria:ver alunos:ver matriculas:ver matriculas:validar estrutura:ver pessoal:ver notas:ver pautas:ver pautas:validar presencas:ver documentos:ver documentos:validar arquivo:ver financeiro:ver comunicados:ver comunicados:editar relatorios:ver')],
  secretaria: ['Secretaria', false, P('alunos:ver alunos:editar matriculas:ver matriculas:editar estrutura:ver pessoal:ver pessoal:editar notas:ver pautas:ver presencas:ver documentos:ver documentos:editar arquivo:ver arquivo:editar financeiro:ver comunicados:ver comunicados:editar relatorios:ver')],
  pedagogica: ['Área pedagógica', false, P('alunos:ver matriculas:ver estrutura:ver estrutura:editar pessoal:ver notas:ver notas:validar pautas:ver pautas:editar presencas:ver presencas:validar documentos:ver arquivo:ver comunicados:ver comunicados:editar relatorios:ver')],
  professor: ['Professor', false, P('alunos:ver estrutura:ver notas:ver notas:editar presencas:ver presencas:editar pautas:ver comunicados:ver')],
  tesouraria: ['Tesouraria', false, P('alunos:ver matriculas:ver estrutura:ver financeiro:ver financeiro:editar relatorios:ver comunicados:ver')],
  aluno: ['Aluno', false, P('portal:ver')],
  encarregado: ['Encarregado de educação', false, P('portal:ver')],
};

const DISCIPLINAS = {
  LP: 'Língua Portuguesa', MAT: 'Matemática', EM: 'Estudo do Meio', CN: 'Ciências da Natureza', ING: 'Inglês',
  FIS: 'Física', QUI: 'Química', BIO: 'Biologia', GEO: 'Geografia', HIS: 'História', GEL: 'Geologia',
  EMC: 'Educação Moral e Cívica', EF: 'Educação Física', EVP: 'Educação Visual e Plástica', INF: 'Informática',
  FIL: 'Filosofia', ECO: 'Economia', DIR: 'Direito', EMP: 'Empreendedorismo',
};
const CURSOS = { CFB: 'Ciências Físicas e Biológicas', CEJ: 'Ciências Económicas e Jurídicas', CH: 'Ciências Humanas' };

// Plano curricular inicial ("sigla:tempos", * = específica). Ponto de partida, a validar pela Área Pedagógica.
const PLANO = {
  primario1: 'LP:8 MAT:7 EM:4 EVP:2 EF:2 EMC:1',
  primario3: 'LP:7 MAT:6 CN:3 HIS:2 GEO:2 EMC:2 EVP:2 EF:2',
  secundario1: 'LP:5 MAT:5 ING:3 FIS:2 QUI:2 BIO:2 GEO:2 HIS:2 EMC:1 EF:2 EVP:2',
  CFB: 'LP:4 MAT:5* ING:3 FIS:4* QUI:4* BIO:4* GEL:2 INF:2 FIL:2 EF:2 EMP:2',
  CEJ: 'LP:4 MAT:5* ING:3 ECO:4* DIR:4* HIS:3 GEO:3 INF:2 FIL:2 EF:2 EMP:2',
  CH: 'LP:5 MAT:3 ING:4 HIS:5* GEO:5* FIL:4* INF:2 EF:2 EMP:2',
};

export async function semear(c, env = process.env) {
  const um = async (sql, p) => (await c.query(sql, p)).rows[0];
  await c.query('INSERT INTO escola (id) VALUES (1) ON CONFLICT DO NOTHING');

  for (const codigo of new Set(Object.values(PERFIS).flatMap((p) => p[2]))) {
    await c.query('INSERT INTO permissoes (codigo, descricao) VALUES ($1,$1) ON CONFLICT DO NOTHING', [codigo]);
  }
  for (const [codigo, [nome, exige, perms]] of Object.entries(PERFIS)) {
    const novo = await um('INSERT INTO perfis (codigo,nome,exige_2fa) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id', [codigo, nome, exige]);
    // Só na criação, para não desfazer ajustes feitos pela escola.
    if (novo) await c.query('INSERT INTO perfil_permissoes SELECT $1, id FROM permissoes WHERE codigo = ANY($2)', [novo.id, perms]);
  }

  if (!(await um('SELECT 1 FROM classes LIMIT 1'))) {
    for (const [sigla, nome] of Object.entries(DISCIPLINAS)) {
      await c.query('INSERT INTO disciplinas (codigo,nome) VALUES ($1,$2) ON CONFLICT DO NOTHING', [sigla, nome]);
    }
    const plano = async (classe, texto) => {
      for (const item of texto.split(' ')) {
        const [sigla, t] = item.split(':');
        await c.query('INSERT INTO classe_disciplinas (classe_id,disciplina_id,tempos_semanais,especifica) SELECT $1,id,$2,$3 FROM disciplinas WHERE codigo=$4',
          [classe, parseInt(t, 10), t.endsWith('*'), sigla]);
      }
    };
    const classe = async (nome, nivel, ciclo, curso = null) =>
      (await um('INSERT INTO classes (nome,nivel,ciclo,curso_id) VALUES ($1,$2,$3,$4) RETURNING id', [nome, nivel, ciclo, curso])).id;

    await classe('Iniciação', 0, 'pre');
    const ciclos = [null, 'primario1', 'primario1', 'primario2', 'primario2', 'primario3', 'primario3', 'secundario1', 'secundario1', 'secundario1'];
    for (let n = 1; n <= 9; n++) {
      const id = await classe(`${n}ª Classe`, n, ciclos[n]);
      await plano(id, PLANO[ciclos[n] === 'primario2' ? 'primario1' : ciclos[n]]);
    }
    for (const [sigla, nome] of Object.entries(CURSOS)) {
      const curso = (await um('INSERT INTO cursos (codigo,nome) VALUES ($1,$2) RETURNING id', [sigla, nome])).id;
      for (let n = 10; n <= 12; n++) await plano(await classe(`${n}ª Classe ${sigla}`, n, 'secundario2', curso), PLANO[sigla]);
    }
    await c.query(`INSERT INTO turnos (nome,hora_inicio) VALUES ('Manhã','07:30'),('Tarde','13:00'),('Noite','18:00') ON CONFLICT DO NOTHING`);
    await c.query(`INSERT INTO departamentos (nome) VALUES ('Direcção'),('Secretaria'),('Pedagógico'),('Finanças'),('Apoio') ON CONFLICT DO NOTHING`);
    await c.query(`INSERT INTO cargos (nome) VALUES ('Director'),('Subdirector Pedagógico'),('Secretário'),('Professor'),('Tesoureiro'),('Auxiliar') ON CONFLICT DO NOTHING`);
  }

  // Primeiro administrador: a palavra-passe vem sempre do ambiente.
  if (!(await um(`SELECT 1 FROM usuario_perfis up JOIN perfis p ON p.id=up.perfil_id WHERE p.codigo='superadmin'`))) {
    const senha = env.ADMIN_PASSWORD;
    if (!senha || senha.length < 10) {
      console.warn('AVISO: defina ADMIN_PASSWORD (mínimo 10 caracteres) e volte a executar para criar o administrador.');
      return;
    }
    const login = (env.ADMIN_LOGIN || 'admin').toLowerCase();
    const u = await um('INSERT INTO usuarios (nome,login,email,senha_hash) VALUES ($1,$2,$3,$4) RETURNING id',
      [env.ADMIN_NOME || 'Administrador', login, env.ADMIN_EMAIL || null, await bcrypt.hash(senha, 12)]);
    await c.query(`INSERT INTO usuario_perfis SELECT $1, id FROM perfis WHERE codigo='superadmin'`, [u.id]);
    console.log(`Administrador criado: ${login}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await emTransaccao(semear);
