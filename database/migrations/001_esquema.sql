-- SIGE-DAN · Esquema da base de dados (PostgreSQL 14+)
-- Nota (Lei n.º 22/11): não se recolhem dados de saúde nem de religião.

-- ========== Escola, utilizadores e acessos ==========
CREATE TABLE escola (
  id                int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  nome              text NOT NULL DEFAULT 'Escola Dr. António Agostinho Neto',
  nif               text,
  endereco          text,
  municipio         text,
  provincia         text,
  telefone          text,
  email             text,
  director          text,
  subdirector_pedagogico text,
  moeda             text NOT NULL DEFAULT 'Kz',
  logotipo          bytea,
  logotipo_mime     text
);

CREATE TABLE perfis (
  id        serial PRIMARY KEY,
  codigo    text NOT NULL UNIQUE,
  nome      text NOT NULL,
  exige_2fa boolean NOT NULL DEFAULT false
);
CREATE TABLE permissoes (
  id        serial PRIMARY KEY,
  codigo    text NOT NULL UNIQUE,
  descricao text NOT NULL
);
CREATE TABLE perfil_permissoes (
  perfil_id    int NOT NULL REFERENCES perfis ON DELETE CASCADE,
  permissao_id int NOT NULL REFERENCES permissoes ON DELETE CASCADE,
  PRIMARY KEY (perfil_id, permissao_id)
);
CREATE TABLE usuarios (
  id               serial PRIMARY KEY,
  nome             text NOT NULL,
  login            text NOT NULL,
  email            text,
  senha_hash       text NOT NULL,
  activo           boolean NOT NULL DEFAULT true,
  deve_mudar_senha boolean NOT NULL DEFAULT true,
  falhas_login     int NOT NULL DEFAULT 0,
  bloqueado_ate    timestamptz,
  totp_segredo     text,
  totp_activo      boolean NOT NULL DEFAULT false,
  ultimo_acesso    timestamptz,
  criado_em        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX usuarios_login_unico ON usuarios (lower(login));

CREATE TABLE usuario_perfis (
  usuario_id int NOT NULL REFERENCES usuarios ON DELETE CASCADE,
  perfil_id  int NOT NULL REFERENCES perfis,
  PRIMARY KEY (usuario_id, perfil_id)
);
CREATE TABLE sessoes (
  token_hash text PRIMARY KEY,
  usuario_id int NOT NULL REFERENCES usuarios ON DELETE CASCADE,
  criada_em  timestamptz NOT NULL DEFAULT now(),
  ultimo_uso timestamptz NOT NULL DEFAULT now(),
  expira_em  timestamptz NOT NULL,
  ip         text,
  agente     text
);
CREATE TABLE tokens_recuperacao (
  id          serial PRIMARY KEY,
  token_hash  text NOT NULL,
  usuario_id  int NOT NULL REFERENCES usuarios ON DELETE CASCADE,
  expira_em   timestamptz NOT NULL,
  tentativas  int NOT NULL DEFAULT 0,
  usado_em    timestamptz
);
CREATE TABLE tentativas_login (
  id        bigserial PRIMARY KEY,
  login     text NOT NULL,
  ip        text,
  sucesso   boolean NOT NULL,
  criada_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tentativas_login_ip ON tentativas_login (ip, criada_em);

CREATE TABLE logs_actividades (
  id          bigserial PRIMARY KEY,
  usuario_id  int,
  acao        text NOT NULL,
  entidade    text NOT NULL,
  entidade_id text,
  antes       jsonb,
  depois      jsonb,
  criado_em   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX logs_data ON logs_actividades (criado_em DESC);

-- ========== Estrutura académica ==========
CREATE TABLE anos_lectivos (
  id          serial PRIMARY KEY,
  designacao  text NOT NULL UNIQUE,
  data_inicio date NOT NULL,
  data_fim    date NOT NULL,
  estado      text NOT NULL DEFAULT 'planeado' CHECK (estado IN ('planeado','actual','encerrado')),
  CHECK (data_fim > data_inicio)
);
CREATE UNIQUE INDEX um_so_ano_actual ON anos_lectivos (estado) WHERE estado = 'actual';

CREATE TABLE periodos_academicos (
  id             serial PRIMARY KEY,
  ano_lectivo_id int NOT NULL REFERENCES anos_lectivos,
  numero         int NOT NULL CHECK (numero BETWEEN 1 AND 3),
  data_inicio    date NOT NULL,
  data_fim       date NOT NULL,
  UNIQUE (ano_lectivo_id, numero),
  CHECK (data_fim > data_inicio)
);
CREATE TABLE cursos (
  id     serial PRIMARY KEY,
  codigo text NOT NULL UNIQUE,
  nome   text NOT NULL,
  activo boolean NOT NULL DEFAULT true
);
CREATE TABLE classes (
  id       serial PRIMARY KEY,
  nome     text NOT NULL,
  nivel    int NOT NULL CHECK (nivel BETWEEN 0 AND 13),   -- 0 = Iniciação
  ciclo    text NOT NULL CHECK (ciclo IN ('pre','primario1','primario2','primario3','secundario1','secundario2')),
  curso_id int REFERENCES cursos,
  activo   boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX classes_nivel_curso ON classes (nivel, coalesce(curso_id, 0));

CREATE TABLE turnos (
  id               serial PRIMARY KEY,
  nome             text NOT NULL UNIQUE,
  hora_inicio      time NOT NULL,
  duracao_tempo    int NOT NULL DEFAULT 45 CHECK (duracao_tempo BETWEEN 20 AND 120),
  intervalo_minutos int NOT NULL DEFAULT 5 CHECK (intervalo_minutos BETWEEN 0 AND 60)
);
CREATE TABLE salas (
  id         serial PRIMARY KEY,
  nome       text NOT NULL UNIQUE,
  capacidade int NOT NULL CHECK (capacidade > 0),
  activo     boolean NOT NULL DEFAULT true
);
CREATE TABLE disciplinas (
  id     serial PRIMARY KEY,
  codigo text NOT NULL UNIQUE,
  nome   text NOT NULL,
  activo boolean NOT NULL DEFAULT true
);
CREATE TABLE classe_disciplinas (
  id              serial PRIMARY KEY,
  classe_id       int NOT NULL REFERENCES classes,
  disciplina_id   int NOT NULL REFERENCES disciplinas,
  tempos_semanais int NOT NULL DEFAULT 2 CHECK (tempos_semanais BETWEEN 1 AND 12),
  especifica      boolean NOT NULL DEFAULT false,
  UNIQUE (classe_id, disciplina_id)
);

-- ========== Pessoal ==========
CREATE TABLE departamentos (id serial PRIMARY KEY, nome text NOT NULL UNIQUE);
CREATE TABLE cargos        (id serial PRIMARY KEY, nome text NOT NULL UNIQUE);
CREATE TABLE funcionarios (
  id              serial PRIMARY KEY,
  numero          text NOT NULL UNIQUE,
  nome            text NOT NULL,
  bi              text,
  telefone        text,
  email           text,
  endereco        text,
  cargo_id        int REFERENCES cargos,
  departamento_id int REFERENCES departamentos,
  data_admissao   date,
  estado          text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo','licenca','suspenso','desligado')),
  usuario_id      int UNIQUE REFERENCES usuarios
);
CREATE TABLE professores (
  id             serial PRIMARY KEY,
  funcionario_id int NOT NULL UNIQUE REFERENCES funcionarios,
  formacao       text,
  especialidade  text
);

-- ========== Turmas ==========
CREATE TABLE turmas (
  id             serial PRIMARY KEY,
  codigo         text NOT NULL,
  ano_lectivo_id int NOT NULL REFERENCES anos_lectivos,
  classe_id      int NOT NULL REFERENCES classes,
  turno_id       int NOT NULL REFERENCES turnos,
  sala_id        int REFERENCES salas,
  director_id    int REFERENCES professores,
  capacidade     int NOT NULL CHECK (capacidade > 0),
  estado         text NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa','inactiva')),
  UNIQUE (ano_lectivo_id, codigo)
);
CREATE TABLE atribuicoes (
  id            serial PRIMARY KEY,
  turma_id      int NOT NULL REFERENCES turmas,
  disciplina_id int NOT NULL REFERENCES disciplinas,
  professor_id  int NOT NULL REFERENCES professores,
  UNIQUE (turma_id, disciplina_id)
);

-- ========== Alunos e encarregados ==========
CREATE SEQUENCE numero_processo_seq;
CREATE TABLE estudantes (
  id              serial PRIMARY KEY,
  numero_processo text NOT NULL UNIQUE DEFAULT to_char(nextval('numero_processo_seq'), '"P"FM000000'),
  nome            text NOT NULL,
  sexo            text NOT NULL CHECK (sexo IN ('M','F')),
  data_nascimento date NOT NULL,
  naturalidade    text,
  nacionalidade   text NOT NULL DEFAULT 'Angolana',
  bi              text,
  nome_pai        text,
  nome_mae        text,
  endereco        text,
  telefone        text,
  email           text,
  foto            bytea,
  foto_mime       text,
  estado          text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo','transferido','desistente','concluido','inactivo')),
  usuario_id      int UNIQUE REFERENCES usuarios,
  criado_em       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX estudantes_bi_unico ON estudantes (upper(bi)) WHERE bi IS NOT NULL;

CREATE TABLE encarregados (
  id         serial PRIMARY KEY,
  nome       text NOT NULL,
  bi         text,
  telefone   text NOT NULL,
  email      text,
  profissao  text,
  endereco   text,
  usuario_id int UNIQUE REFERENCES usuarios
);
CREATE TABLE estudante_encarregados (
  estudante_id   int NOT NULL REFERENCES estudantes,
  encarregado_id int NOT NULL REFERENCES encarregados,
  parentesco     text NOT NULL,
  principal      boolean NOT NULL DEFAULT false,
  PRIMARY KEY (estudante_id, encarregado_id)
);

-- ========== Matrículas ==========
CREATE TABLE periodos_matricula (
  id             serial PRIMARY KEY,
  ano_lectivo_id int NOT NULL REFERENCES anos_lectivos,
  tipo           text NOT NULL CHECK (tipo IN ('matricula','confirmacao')),
  data_inicio    date NOT NULL,
  data_fim       date NOT NULL,
  activo         boolean NOT NULL DEFAULT true,
  CHECK (data_fim >= data_inicio)
);
CREATE TABLE inscricoes (
  id                   serial PRIMARY KEY,
  ano_lectivo_id       int NOT NULL REFERENCES anos_lectivos,
  classe_id            int NOT NULL REFERENCES classes,
  nome                 text NOT NULL,
  sexo                 text NOT NULL CHECK (sexo IN ('M','F')),
  data_nascimento      date NOT NULL,
  bi                   text,
  encarregado_nome     text,
  encarregado_telefone text,
  nota_anterior        numeric(4,1) CHECK (nota_anterior BETWEEN 0 AND 20),
  estado               text NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente','admitido','nao_admitido','matriculado')),
  estudante_id         int REFERENCES estudantes,
  criada_em            timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE matriculas (
  id             serial PRIMARY KEY,
  estudante_id   int NOT NULL REFERENCES estudantes,
  ano_lectivo_id int NOT NULL REFERENCES anos_lectivos,
  classe_id      int NOT NULL REFERENCES classes,
  turma_id       int REFERENCES turmas,
  tipo           text NOT NULL DEFAULT 'nova' CHECK (tipo IN ('nova','confirmacao','transferencia')),
  estado         text NOT NULL DEFAULT 'pendente'
                 CHECK (estado IN ('pendente','confirmada','condicional','anulada','transferida','desistente')),
  excepcao       boolean NOT NULL DEFAULT false,
  motivo         text,
  data           date NOT NULL DEFAULT current_date,
  criado_por     int REFERENCES usuarios
);
-- RN-02: uma matrícula activa por aluno e ano lectivo
CREATE UNIQUE INDEX uma_matricula_activa ON matriculas (estudante_id, ano_lectivo_id)
  WHERE estado IN ('pendente','confirmada','condicional') AND NOT excepcao;
CREATE INDEX matriculas_turma ON matriculas (turma_id);

CREATE TABLE matricula_documentos (
  matricula_id int NOT NULL REFERENCES matriculas,
  tipo         text NOT NULL,
  entregue     boolean NOT NULL DEFAULT false,
  PRIMARY KEY (matricula_id, tipo)
);
CREATE TABLE transferencias (
  id               serial PRIMARY KEY,
  estudante_id     int NOT NULL REFERENCES estudantes,
  matricula_id     int REFERENCES matriculas,
  tipo             text NOT NULL CHECK (tipo IN ('entrada','saida','mudanca_turma','desistencia')),
  escola_externa   text,
  turma_origem_id  int REFERENCES turmas,
  turma_destino_id int REFERENCES turmas,
  motivo           text NOT NULL,
  data             date NOT NULL DEFAULT current_date,
  autorizado_por   int REFERENCES usuarios
);

-- ========== Avaliação ==========
CREATE TABLE regras_avaliacao (
  id             serial PRIMARY KEY,
  ano_lectivo_id int NOT NULL REFERENCES anos_lectivos,
  classe_id      int NOT NULL REFERENCES classes,
  config         jsonb NOT NULL,
  validada       boolean NOT NULL DEFAULT false,
  UNIQUE (ano_lectivo_id, classe_id)
);
CREATE TABLE notas (
  id             serial PRIMARY KEY,
  matricula_id   int NOT NULL REFERENCES matriculas,
  disciplina_id  int NOT NULL REFERENCES disciplinas,
  trimestre      int NOT NULL CHECK (trimestre BETWEEN 1 AND 3),
  componente     text NOT NULL,
  valor          numeric(4,2) CHECK (valor BETWEEN 0 AND 20),
  mencao         text CHECK (mencao IN ('Excelente','Bom','Suficiente','Insuficiente')),
  observacao     text,
  lancada_por    int REFERENCES usuarios,
  actualizada_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (matricula_id, disciplina_id, trimestre, componente),
  CHECK (valor IS NOT NULL OR mencao IS NOT NULL)
);
-- Exame nacional, recurso, extraordinário, equivalência, melhoria e reapreciação
CREATE TABLE exames_especiais (
  id            serial PRIMARY KEY,
  matricula_id  int NOT NULL REFERENCES matriculas,
  disciplina_id int NOT NULL REFERENCES disciplinas,
  tipo          text NOT NULL CHECK (tipo IN ('exame_nacional','recurso','extraordinario','equivalencia','melhoria','reapreciacao')),
  valor         numeric(4,2) NOT NULL CHECK (valor BETWEEN 0 AND 20),
  data          date NOT NULL DEFAULT current_date,
  observacao    text,
  registado_por int REFERENCES usuarios,
  UNIQUE (matricula_id, disciplina_id, tipo)
);
CREATE TABLE pedidos_revisao (
  id            serial PRIMARY KEY,
  matricula_id  int NOT NULL REFERENCES matriculas,
  disciplina_id int NOT NULL REFERENCES disciplinas,
  trimestre     int NOT NULL CHECK (trimestre BETWEEN 1 AND 3),
  tipo          text NOT NULL CHECK (tipo IN ('reapreciacao','melhoria')),
  motivo        text NOT NULL,
  estado        text NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente','deferido','indeferido')),
  resposta      text,
  criado_por    int REFERENCES usuarios,
  criado_em     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE pautas (
  id            serial PRIMARY KEY,
  turma_id      int NOT NULL REFERENCES turmas,
  disciplina_id int NOT NULL REFERENCES disciplinas,
  trimestre     int NOT NULL CHECK (trimestre BETWEEN 1 AND 3),
  estado        text NOT NULL DEFAULT 'rascunho'
                CHECK (estado IN ('rascunho','submetida','verificada','validada','publicada')),
  versao        int NOT NULL DEFAULT 1,
  observacoes   text,
  publicada_em  timestamptz,
  UNIQUE (turma_id, disciplina_id, trimestre)
);
CREATE TABLE pauta_historico (
  id          serial PRIMARY KEY,
  pauta_id    int NOT NULL REFERENCES pautas,
  accao       text NOT NULL,
  estado      text NOT NULL,
  observacoes text,
  usuario_id  int REFERENCES usuarios,
  instantaneo jsonb,
  criado_em   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE resultados_finais (
  id           serial PRIMARY KEY,
  matricula_id int NOT NULL UNIQUE REFERENCES matriculas,
  situacao     text NOT NULL,
  media        numeric(4,1),
  detalhe      jsonb NOT NULL,
  calculado_em timestamptz NOT NULL DEFAULT now()
);

-- ========== Assiduidade ==========
CREATE TABLE aulas (
  id            serial PRIMARY KEY,
  atribuicao_id int NOT NULL REFERENCES atribuicoes,
  data          date NOT NULL,
  tempo         int NOT NULL CHECK (tempo BETWEEN 1 AND 6),
  sumario       text,
  registada_por int REFERENCES usuarios,
  UNIQUE (atribuicao_id, data, tempo)
);
CREATE TABLE presencas (
  aula_id       int NOT NULL REFERENCES aulas,
  matricula_id  int NOT NULL REFERENCES matriculas,
  estado        text NOT NULL CHECK (estado IN ('presente','atraso','falta','justificada')),
  justificacao  text,
  PRIMARY KEY (aula_id, matricula_id)
);
CREATE INDEX presencas_matricula ON presencas (matricula_id);

-- ========== Horários ==========
CREATE TABLE horarios (
  id             serial PRIMARY KEY,
  atribuicao_id  int NOT NULL REFERENCES atribuicoes ON DELETE CASCADE,
  dia            int NOT NULL CHECK (dia BETWEEN 1 AND 6),
  tempo          int NOT NULL CHECK (tempo BETWEEN 1 AND 6),   -- máximo de 6 tempos por dia
  -- colunas preenchidas por trigger para impedir conflitos
  turma_id       int NOT NULL,
  professor_id   int NOT NULL,
  sala_id        int,
  turno_id       int NOT NULL,
  ano_lectivo_id int NOT NULL,
  CONSTRAINT conflito_turma     UNIQUE (turma_id, dia, tempo),
  CONSTRAINT conflito_professor UNIQUE (professor_id, ano_lectivo_id, turno_id, dia, tempo),
  CONSTRAINT conflito_sala      UNIQUE (sala_id, ano_lectivo_id, turno_id, dia, tempo)
);

-- ========== Documentos ==========
CREATE TABLE arquivos (
  id             serial PRIMARY KEY,
  categoria      text NOT NULL,
  titulo         text NOT NULL,
  nome_ficheiro  text NOT NULL,
  mime           text NOT NULL,
  tamanho        int NOT NULL,
  conteudo       bytea NOT NULL,
  estudante_id   int REFERENCES estudantes,
  perfis_acesso  text[] NOT NULL DEFAULT '{}',
  carregado_por  int REFERENCES usuarios,
  anulado        boolean NOT NULL DEFAULT false,
  criado_em      timestamptz NOT NULL DEFAULT now()
);
CREATE SEQUENCE documento_seq;
CREATE TABLE documentos_emitidos (
  id                 serial PRIMARY KEY,
  numero             text NOT NULL UNIQUE,
  tipo               text NOT NULL CHECK (tipo IN ('declaracao_frequencia','declaracao_notas','boletim','certificado','diploma','historico')),
  estudante_id       int NOT NULL REFERENCES estudantes,
  codigo_verificacao text NOT NULL UNIQUE,
  dados              jsonb NOT NULL,
  estado             text NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente','validado','anulado')),
  emitido_por        int REFERENCES usuarios,
  validado_por       int REFERENCES usuarios,
  validado_em        timestamptz,
  motivo_anulacao    text,
  criado_em          timestamptz NOT NULL DEFAULT now()
);

-- ========== Comunicação ==========
CREATE TABLE comunicados (
  id            serial PRIMARY KEY,
  titulo        text NOT NULL,
  conteudo      text NOT NULL,
  publico       text NOT NULL CHECK (publico IN ('todos','professores','alunos','encarregados','funcionarios','turma')),
  turma_id      int REFERENCES turmas,
  publicado_por int REFERENCES usuarios,
  activo        boolean NOT NULL DEFAULT true,
  criado_em     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE notificacoes (
  id         serial PRIMARY KEY,
  usuario_id int NOT NULL REFERENCES usuarios ON DELETE CASCADE,
  titulo     text NOT NULL,
  mensagem   text NOT NULL,
  lida       boolean NOT NULL DEFAULT false,
  criada_em  timestamptz NOT NULL DEFAULT now()
);

-- ========== Financeiro ==========
CREATE TABLE tipos_cobranca (
  id            serial PRIMARY KEY,
  nome          text NOT NULL UNIQUE,
  valor         numeric(12,2) NOT NULL CHECK (valor >= 0),
  periodicidade text NOT NULL DEFAULT 'unica' CHECK (periodicidade IN ('unica','mensal','trimestral','anual')),
  activo        boolean NOT NULL DEFAULT true
);
CREATE TABLE descontos (
  id               serial PRIMARY KEY,
  estudante_id     int NOT NULL REFERENCES estudantes,
  tipo_cobranca_id int REFERENCES tipos_cobranca,            -- vazio = todos
  percentagem      numeric(5,2) NOT NULL CHECK (percentagem BETWEEN 0 AND 100),  -- 100 = isenção
  motivo           text NOT NULL,
  activo           boolean NOT NULL DEFAULT true
);
CREATE TABLE cobrancas (
  id               serial PRIMARY KEY,
  estudante_id     int NOT NULL REFERENCES estudantes,
  ano_lectivo_id   int NOT NULL REFERENCES anos_lectivos,
  tipo_cobranca_id int NOT NULL REFERENCES tipos_cobranca,
  referencia       text NOT NULL,
  valor            numeric(12,2) NOT NULL CHECK (valor >= 0),
  desconto         numeric(12,2) NOT NULL DEFAULT 0 CHECK (desconto >= 0 AND desconto <= valor),
  vencimento       date NOT NULL,
  estado           text NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente','parcial','paga','anulada')),
  UNIQUE (estudante_id, ano_lectivo_id, tipo_cobranca_id, referencia)
);
CREATE SEQUENCE recibo_seq;
CREATE TABLE pagamentos (
  id                 serial PRIMARY KEY,
  recibo_numero      text NOT NULL UNIQUE DEFAULT to_char(nextval('recibo_seq'), '"R"FM00000000'),
  cobranca_id        int NOT NULL REFERENCES cobrancas,
  valor              numeric(12,2) NOT NULL CHECK (valor > 0),
  metodo             text NOT NULL CHECK (metodo IN ('numerario','transferencia','tpa','deposito')),
  referencia_externa text,
  data               date NOT NULL DEFAULT current_date,
  registado_por      int REFERENCES usuarios,
  anulado            boolean NOT NULL DEFAULT false,
  motivo_anulacao    text,
  anulado_por        int REFERENCES usuarios,
  criado_em          timestamptz NOT NULL DEFAULT now()
);

-- ========== Vistas ==========
CREATE VIEW movimentos_financeiros AS
  SELECT p.id, p.data, p.recibo_numero, p.metodo, p.anulado,
         CASE WHEN p.anulado THEN 0 ELSE p.valor END AS valor,
         e.numero_processo, e.nome AS aluno, t.nome AS tipo, c.referencia
    FROM pagamentos p
    JOIN cobrancas c ON c.id = p.cobranca_id
    JOIN estudantes e ON e.id = c.estudante_id
    JOIN tipos_cobranca t ON t.id = c.tipo_cobranca_id;

CREATE VIEW historico_academico AS
  SELECT m.id AS matricula_id, m.estudante_id, a.designacao AS ano_lectivo, c.nome AS classe,
         t.codigo AS turma, m.estado AS estado_matricula, r.situacao, r.media, r.detalhe
    FROM matriculas m
    JOIN anos_lectivos a ON a.id = m.ano_lectivo_id
    JOIN classes c ON c.id = m.classe_id
    LEFT JOIN turmas t ON t.id = m.turma_id
    LEFT JOIN resultados_finais r ON r.matricula_id = m.id;
