import { useState } from 'react';
import { dataPt, kz, post } from '../api';
import { Abas, Baixar, Cartao, Escolha, Etiqueta, Formulario, Pagina, Tabela, useAccao, useDados } from '../ui';
import { TIPOS } from './Documentos';
import { GrelhaHorario } from './Horarios';

export function Portal() {
  const { dados: alunos } = useDados<any[]>('/portal/alunos');
  const [escolhido, setEscolhido] = useState('');
  const id = escolhido || alunos?.[0]?.id;
  const { dados: p, recarregar } = useDados<any>(id ? `/portal/alunos/${id}` : null);
  const accao = useAccao();
  return (
    <Pagina titulo="O meu portal">
      {alunos && alunos.length === 0 && <p className="vazio">A sua conta ainda não está ligada a nenhum aluno. Contacte a secretaria.</p>}
      {alunos && alunos.length > 1 && <div className="filtros"><Escolha rotulo="Educando" opcoes={alunos.map((a) => [a.id, a.nome])} valor={String(id)} mudar={setEscolhido} vazio="—" /></div>}
      {p && (
        <>
          <Cartao titulo={p.aluno.nome}>
            <p className="suave">Processo {p.aluno.numero_processo}{p.matricula ? ` · ${p.matricula.classe} ${p.matricula.turma ?? ''} · ${p.matricula.ano}` : ' · sem matrícula'} {p.matricula && <Etiqueta v={p.matricula.estado} />}</p>
          </Cartao>
          <Abas abas={[
            ['Notas', () => (
              <>
                <Cartao titulo="Notas publicadas">
                  <Tabela linhas={p.notas} vazio="Ainda não há notas publicadas." colunas={[{ k: 'disciplina', t: 'Disciplina' }, ...[0, 1, 2].map((t) => ({ k: `t${t}`, t: `${t + 1}.º trim.`, c: true, r: (l) => l.trimestres[t] ?? '—' }))]} />
                </Cartao>
                {p.revisaoAberta.length > 0 && (
                  <Cartao titulo="Pedir reapreciação ou melhoria (até 48 horas após a publicação)">
                    <Formulario botao="Enviar pedido" campos={[
                      { n: 'pauta', r: 'Disciplina e trimestre', req: true, opcoes: p.revisaoAberta.map((x) => [`${x.disciplina_id}|${x.trimestre}`, `${x.disciplina} · ${x.trimestre}.º trimestre`]) },
                      { n: 'tipo', r: 'Pedido', req: true, opcoes: [['reapreciacao', 'Reapreciação'], ['melhoria', 'Melhoria de nota']] }, { n: 'motivo', r: 'Motivo', t: 'textarea', req: true },
                    ]} enviar={async ({ pauta, ...v }) => {
                      const [disciplina_id, trimestre] = pauta.split('|');
                      if (await accao(() => post(`/portal/alunos/${id}/pedidos`, { ...v, disciplina_id, trimestre }), 'Pedido enviado.')) recarregar();
                    }} />
                  </Cartao>
                )}
                {p.pedidos.length > 0 && <Cartao titulo="Os meus pedidos"><Tabela linhas={p.pedidos} colunas={[{ k: 'disciplina', t: 'Disciplina' }, { k: 'tipo', t: 'Tipo' }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> }, { k: 'resposta', t: 'Resposta' }]} /></Cartao>}
              </>
            )],
            ['Faltas', () => <Cartao><Tabela linhas={p.faltas} vazio="Sem faltas nem atrasos." colunas={[{ k: 'data', t: 'Data', r: (l) => dataPt(l.data) }, { k: 'tempo', t: 'Tempo', c: true }, { k: 'disciplina', t: 'Disciplina' }, { k: 'estado', t: 'Registo', r: (l) => <Etiqueta v={l.estado} /> }]} /></Cartao>],
            ['Horário', () => <Cartao>{p.horario.length ? <GrelhaHorario aulas={p.horario} vista="turma" /> : <p className="vazio">Horário ainda não publicado.</p>}</Cartao>],
            ['Histórico', () => <Cartao><Tabela linhas={p.historico} colunas={[{ k: 'ano_lectivo', t: 'Ano' }, { k: 'classe', t: 'Classe' }, { k: 'turma', t: 'Turma' }, { k: 'situacao', t: 'Resultado', r: (l) => (l.situacao ? <Etiqueta v={l.situacao} /> : 'em curso') }, { k: 'media', t: 'Média', c: true }]} /></Cartao>],
            ['Pagamentos', () => <Cartao><Tabela linhas={p.financeiro} colunas={[{ k: 'tipo', t: 'Tipo' }, { k: 'referencia', t: 'Referência' }, { k: 'vencimento', t: 'Vencimento', r: (l) => dataPt(l.vencimento) }, { k: 'divida', t: 'Em dívida', r: (l) => kz(l.divida) }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> }]} /></Cartao>],
            ['Documentos', () => <Cartao><Tabela linhas={p.documentos} vazio="Sem documentos disponíveis." colunas={[{ k: 'numero', t: 'Número' }, { k: 'tipo', t: 'Documento', r: (l) => TIPOS.find((t) => t[0] === l.tipo)?.[1] }, { k: 'criado_em', t: 'Data', r: (l) => dataPt(l.criado_em) }, { k: 'x', t: '', r: (l) => <Baixar url={`/portal/alunos/${id}/documentos/${l.id}/pdf`}>PDF</Baixar> }]} /></Cartao>],
          ]} />
        </>
      )}
    </Pagina>
  );
}
