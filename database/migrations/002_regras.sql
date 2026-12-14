-- Regras de negócio garantidas pela própria base de dados

-- RN-01: o número de processo é permanente
CREATE FUNCTION trg_processo_permanente() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.numero_processo <> OLD.numero_processo THEN
    RAISE EXCEPTION 'O número de processo é permanente e não pode ser alterado.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER processo_permanente BEFORE UPDATE ON estudantes
  FOR EACH ROW EXECUTE FUNCTION trg_processo_permanente();

-- RN-03: a turma corresponde ao ano e à classe e tem vaga
CREATE FUNCTION trg_matricula_turma() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE t turmas%ROWTYPE; ocupadas int;
BEGIN
  IF NEW.turma_id IS NULL OR NEW.estado NOT IN ('pendente','confirmada','condicional') THEN RETURN NEW; END IF;
  SELECT * INTO t FROM turmas WHERE id = NEW.turma_id FOR UPDATE;
  IF t.ano_lectivo_id <> NEW.ano_lectivo_id OR t.classe_id <> NEW.classe_id THEN
    RAISE EXCEPTION 'A turma não pertence ao ano lectivo e à classe da matrícula.';
  END IF;
  IF t.estado <> 'activa' THEN RAISE EXCEPTION 'A turma está inactiva.'; END IF;
  SELECT count(*) INTO ocupadas FROM matriculas
   WHERE turma_id = NEW.turma_id AND estado IN ('pendente','confirmada','condicional')
     AND id IS DISTINCT FROM NEW.id;
  IF ocupadas >= t.capacidade THEN RAISE EXCEPTION 'A turma % não tem vagas.', t.codigo; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER matricula_turma BEFORE INSERT OR UPDATE OF turma_id, estado, classe_id, ano_lectivo_id ON matriculas
  FOR EACH ROW EXECUTE FUNCTION trg_matricula_turma();

-- RN-10: um ano lectivo encerrado é apenas de consulta
CREATE FUNCTION trg_ano_aberto() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r jsonb; ano int;
BEGIN
  IF TG_OP = 'DELETE' THEN r := to_jsonb(OLD); ELSE r := to_jsonb(NEW); END IF;
  -- O exame extraordinário faz-se no I trimestre seguinte, mesmo com o ano anterior já encerrado.
  IF TG_TABLE_NAME = 'exames_especiais' AND r->>'tipo' = 'extraordinario' AND TG_OP <> 'DELETE' THEN RETURN NEW; END IF;
  CASE TG_ARGV[0]
    WHEN 'ano'        THEN ano := (r->>'ano_lectivo_id')::int;
    WHEN 'matricula'  THEN SELECT ano_lectivo_id INTO ano FROM matriculas WHERE id = (r->>'matricula_id')::int;
    WHEN 'turma'      THEN SELECT ano_lectivo_id INTO ano FROM turmas WHERE id = (r->>'turma_id')::int;
    WHEN 'atribuicao' THEN SELECT t.ano_lectivo_id INTO ano FROM atribuicoes a JOIN turmas t ON t.id = a.turma_id
                            WHERE a.id = (r->>'atribuicao_id')::int;
  END CASE;
  IF EXISTS (SELECT 1 FROM anos_lectivos WHERE id = ano AND estado = 'encerrado') THEN
    RAISE EXCEPTION 'O ano lectivo está encerrado: os dados são apenas de consulta.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DO $$
DECLARE x text[];
BEGIN
  FOREACH x SLICE 1 IN ARRAY ARRAY[
    ['matriculas','ano'], ['turmas','ano'], ['regras_avaliacao','ano'], ['periodos_academicos','ano'],
    ['notas','matricula'], ['exames_especiais','matricula'], ['resultados_finais','matricula'], ['presencas','matricula'],
    ['pautas','turma'], ['atribuicoes','turma'], ['aulas','atribuicao'], ['horarios','atribuicao']]
  LOOP
    EXECUTE format('CREATE TRIGGER a_ano_aberto BEFORE INSERT OR UPDATE OR DELETE ON %I
                    FOR EACH ROW EXECUTE FUNCTION trg_ano_aberto(%L)', x[1], x[2]);
  END LOOP;
END $$;

-- RN-04 e RN-06: nota dentro da escala; pauta fora de rascunho só muda com rectificação autorizada
CREATE FUNCTION trg_nota_valida() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n notas%ROWTYPE; m matriculas%ROWTYPE; cfg jsonb; est text;
BEGIN
  IF TG_OP = 'DELETE' THEN n := OLD; ELSE n := NEW; END IF;
  SELECT * INTO m FROM matriculas WHERE id = n.matricula_id;
  SELECT estado INTO est FROM pautas
   WHERE turma_id = m.turma_id AND disciplina_id = n.disciplina_id AND trimestre = n.trimestre;
  IF coalesce(est, 'rascunho') <> 'rascunho' AND coalesce(current_setting('sige.rectificacao', true), '') <> 'on' THEN
    RAISE EXCEPTION 'A pauta está bloqueada (%). A alteração exige autorização e justificação.', est;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NOT EXISTS (SELECT 1 FROM classe_disciplinas WHERE classe_id = m.classe_id AND disciplina_id = NEW.disciplina_id) THEN
    RAISE EXCEPTION 'A disciplina não pertence ao plano curricular da classe do aluno.';
  END IF;
  SELECT config INTO cfg FROM regras_avaliacao WHERE ano_lectivo_id = m.ano_lectivo_id AND classe_id = m.classe_id;
  IF NEW.valor IS NOT NULL AND cfg IS NOT NULL
     AND (NEW.valor < (cfg->'escala'->>'min')::numeric OR NEW.valor > (cfg->'escala'->>'max')::numeric) THEN
    RAISE EXCEPTION 'Nota % fora da escala permitida (% a %).', NEW.valor, cfg->'escala'->>'min', cfg->'escala'->>'max';
  END IF;
  NEW.actualizada_em := now();
  RETURN NEW;
END $$;
CREATE TRIGGER b_nota_valida BEFORE INSERT OR UPDATE OR DELETE ON notas
  FOR EACH ROW EXECUTE FUNCTION trg_nota_valida();

-- RN-11: registos académicos e financeiros nunca são eliminados
CREATE FUNCTION trg_sem_eliminacao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Este registo não pode ser eliminado (%). Use a anulação.', TG_TABLE_NAME;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['estudantes','matriculas','pautas','pauta_historico','resultados_finais',
                           'exames_especiais','documentos_emitidos','pagamentos','transferencias','logs_actividades']
  LOOP
    EXECUTE format('CREATE TRIGGER sem_eliminacao BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION trg_sem_eliminacao()', t);
  END LOOP;
END $$;
CREATE TRIGGER sem_alteracao BEFORE UPDATE ON logs_actividades
  FOR EACH ROW EXECUTE FUNCTION trg_sem_eliminacao();

-- RN-08: o pagamento actualiza o estado da cobrança; o recibo não muda de valor
CREATE FUNCTION trg_pagamento() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c cobrancas%ROWTYPE; pago numeric;
BEGIN
  SELECT * INTO c FROM cobrancas WHERE id = NEW.cobranca_id FOR UPDATE;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.valor <> OLD.valor OR NEW.cobranca_id <> OLD.cobranca_id OR (OLD.anulado AND NOT NEW.anulado) THEN
      RAISE EXCEPTION 'Um recibo não pode ser alterado, apenas anulado.';
    END IF;
  ELSIF c.estado = 'anulada' THEN
    RAISE EXCEPTION 'A cobrança está anulada.';
  END IF;
  SELECT coalesce(sum(valor), 0) INTO pago FROM pagamentos WHERE cobranca_id = c.id AND NOT anulado;
  IF pago > c.valor - c.desconto THEN RAISE EXCEPTION 'O pagamento excede o valor em dívida.'; END IF;
  UPDATE cobrancas SET estado = CASE WHEN pago >= c.valor - c.desconto THEN 'paga'
                                     WHEN pago > 0 THEN 'parcial' ELSE 'pendente' END
   WHERE id = c.id AND estado <> 'anulada';
  RETURN NULL;
END $$;
CREATE TRIGGER pagamento_estado AFTER INSERT OR UPDATE ON pagamentos
  FOR EACH ROW EXECUTE FUNCTION trg_pagamento();

-- Horários: copiar turma, professor, sala, turno e ano para as restrições de conflito
CREATE FUNCTION trg_horario() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT t.id, a.professor_id, t.sala_id, t.turno_id, t.ano_lectivo_id
    INTO NEW.turma_id, NEW.professor_id, NEW.sala_id, NEW.turno_id, NEW.ano_lectivo_id
    FROM atribuicoes a JOIN turmas t ON t.id = a.turma_id WHERE a.id = NEW.atribuicao_id;
  RETURN NEW;
END $$;
CREATE TRIGGER b_horario BEFORE INSERT OR UPDATE ON horarios FOR EACH ROW EXECUTE FUNCTION trg_horario();

CREATE FUNCTION trg_horario_sincronizar() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'atribuicoes' THEN
    UPDATE horarios SET atribuicao_id = atribuicao_id WHERE atribuicao_id = NEW.id;
  ELSE
    UPDATE horarios h SET atribuicao_id = h.atribuicao_id WHERE h.turma_id = NEW.id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER sincronizar_horario AFTER UPDATE OF professor_id ON atribuicoes
  FOR EACH ROW EXECUTE FUNCTION trg_horario_sincronizar();
CREATE TRIGGER sincronizar_horario AFTER UPDATE OF sala_id, turno_id ON turmas
  FOR EACH ROW EXECUTE FUNCTION trg_horario_sincronizar();

-- RF-03: auditoria (quem, quando, operação, antes e depois)
CREATE FUNCTION trg_auditoria() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ocultar text[] := ARRAY['senha_hash','totp_segredo','foto','conteudo','logotipo'];
  ruido   text[] := ARRAY['ultimo_acesso','falhas_login','bloqueado_ate','actualizada_em'];
  a jsonb; d jsonb;
BEGIN
  IF TG_OP <> 'INSERT' THEN a := to_jsonb(OLD) - ocultar; END IF;
  IF TG_OP <> 'DELETE' THEN d := to_jsonb(NEW) - ocultar; END IF;
  IF TG_OP = 'UPDATE' AND (a - ruido) = (d - ruido) THEN
    IF TG_TABLE_NAME <> 'usuarios' OR to_jsonb(OLD)->>'senha_hash' = to_jsonb(NEW)->>'senha_hash' THEN
      RETURN NULL;
    END IF;
  END IF;
  INSERT INTO logs_actividades (usuario_id, acao, entidade, entidade_id, antes, depois)
  VALUES (nullif(current_setting('sige.usuario_id', true), '')::int, TG_OP, TG_TABLE_NAME,
          coalesce(d, a)->>'id', a, d);
  RETURN NULL;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['escola','usuarios','usuario_perfis','perfil_permissoes','anos_lectivos','turmas','atribuicoes',
    'funcionarios','professores','estudantes','encarregados','matriculas','transferencias','regras_avaliacao','notas',
    'exames_especiais','pautas','resultados_finais','presencas','documentos_emitidos','arquivos','tipos_cobranca',
    'descontos','cobrancas','pagamentos','comunicados']
  LOOP
    EXECUTE format('CREATE TRIGGER z_auditoria AFTER INSERT OR UPDATE OR DELETE ON %I
                    FOR EACH ROW EXECUTE FUNCTION trg_auditoria()', t);
  END LOOP;
END $$;
