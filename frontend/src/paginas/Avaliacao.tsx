import { useEffect, useState } from 'react';
import { api, dataHora, emBase64, post, put } from '../api';
import { useSessao } from '../App';
import { Abas, Baixar, Cartao, Escolha, Etiqueta, Formulario, Modal, Pagina, Tabela, useAccao, useDados } from '../ui';
import { F_ANO, F_CLASSE, F_TURMA } from './comum';

const MENCOES = ['Excelente', 'Bom', 'Suficiente', 'Insuficiente'];
const F_ATR = { url: '/avaliacao/atribuicoes', rotulo: (a) => `${a.turma} · ${a.disciplina} (${a.professor})` };
const TRIS: [number, string][] = [[1, 'I Trimestre'], [2, 'II Trimestre'], [3, 'III Trimestre']];

function Grelha({ atr, tri }: { atr: string; tri: string }) {
  const { pode, sessao } = useSessao();
  const accao = useAccao();
  const { dados: g, erro, recarregar } = useDados<any>(`/avaliacao/grelha?atribuicao=${atr}&trimestre=${tri}`);
  const [valores, setValores] = useState<Record<string, string>>({});
  const [rect, setRect] = useState(false);
  const [historico, setHistorico] = useState<any[] | null>(null);
  useEffect(() => setValores({}), [atr, tri, g]);
  if (erro) return <p className="erro">{erro}</p>;
  if (!g) return <p className="suave">A carregar…</p>;

  const estado = g.pauta.estado;
  const editavel = estado === 'rascunho' && pode('notas:editar');
  const comps = g.regras.componentes;
  const valor = (a, c: string) => valores[`${a.matricula_id}|${c}`] ?? (g.regras.qualitativa ? a.mencao ?? '' : a.notas[c] ?? '');
  const mudar = (a, c: string, v: string) => setValores({ ...valores, [`${a.matricula_id}|${c}`]: v });
  const alterado = Object.keys(valores).length > 0;

  const guardar = async () => {
    const notas = Object.entries(valores).map(([k, v]) => {
      const [matricula_id, componente] = k.split('|');
      return g.regras.qualitativa
        ? { matricula_id: Number(matricula_id), componente, mencao: v || null }
        : { matricula_id: Number(matricula_id), componente, valor: v === '' ? null : Number(v.replace(',', '.')) };
    });
    if (await accao(() => put('/avaliacao/grelha', { atribuicao_id: Number(atr), trimestre: Number(tri), notas }), 'Notas guardadas.')) recarregar();
  };
  const passo = async (nome: string, mensagem: string) => {
    const observacoes = nome === 'devolver' ? prompt('Observações para o professor:') : null;
    if (nome === 'devolver' && !observacoes) return;
    if (nome === 'publicar' && !confirm('Publicar a pauta? As notas ficam visíveis para alunos e encarregados.')) return;
    if (await accao(() => post('/avaliacao/pautas', { atribuicao_id: Number(atr), trimestre: Number(tri), accao: nome, observacoes }), mensagem)) recarregar();
  };
  const importar = async (f?: File) => {
    if (f && (await accao(async () => post('/avaliacao/grelha/importar', { atribuicao_id: Number(atr), trimestre: Number(tri), nome: f.name, conteudo: await emBase64(f) }), 'Mini-pauta importada.'))) recarregar();
  };
  const exportar = `/avaliacao/mini-pauta?atribuicao=${atr}&trimestre=${tri}&formato=`;

  return (
    <Cartao titulo={`${g.atribuicao.disciplina} · ${g.atribuicao.turma} · ${g.atribuicao.classe}`} accoes={<><Etiqueta v={estado} />{g.pauta.versao > 1 && <span className="suave">versão {g.pauta.versao}</span>}</>}>
      {!g.regrasValidadas && <p className="nota-info">As regras de cálculo desta classe são provisórias e ainda não foram validadas pela Área Pedagógica.</p>}
      {estado === 'rascunho' && g.pauta.observacoes && <p className="nota-info">Devolvida com observações: {g.pauta.observacoes}</p>}
      <div className="tabela">
        <table>
          <thead><tr><th>Processo</th><th>Nome</th>{comps.map((c) => <th key={c.codigo} className="centro" title={c.nome}>{c.codigo}</th>)}{!g.regras.qualitativa && <th className="centro">MT</th>}</tr></thead>
          <tbody>
            {g.alunos.map((a) => (
              <tr key={a.matricula_id}>
                <td>{a.numero_processo}</td><td>{a.nome}</td>
                {comps.map((c) => (
                  <td key={c.codigo} className="centro">
                    {!editavel ? <span className={!g.regras.qualitativa && a.notas[c.codigo] < g.regras.aprovacao ? 'negativa' : ''}>{valor(a, c.codigo) === '' ? '—' : valor(a, c.codigo)}</span>
                      : g.regras.qualitativa ? (
                        <select aria-label={`${c.nome} de ${a.nome}`} value={valor(a, c.codigo)} onChange={(e) => mudar(a, c.codigo, e.target.value)}><option value="">—</option>{MENCOES.map((m) => <option key={m}>{m}</option>)}</select>
                      ) : <input className="nota" aria-label={`${c.codigo} de ${a.nome}`} type="number" min={g.regras.escala.min} max={g.regras.escala.max} step="0.1" value={valor(a, c.codigo)} onChange={(e) => mudar(a, c.codigo, e.target.value)} />}
                  </td>
                ))}
                {!g.regras.qualitativa && <td className={'centro ' + (a.mt !== null && a.mt < g.regras.aprovacao ? 'negativa' : '')}>{a.mt ?? '—'}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!g.alunos.length && <p className="vazio">A turma ainda não tem alunos.</p>}
      <div className="linha" style={{ marginTop: 14 }}>
        {editavel && <button className="primario" disabled={!alterado} onClick={guardar}>Guardar notas</button>}
        {editavel && <label>Importar mini-pauta (Excel)<input type="file" accept=".xlsx" onChange={(e) => { importar(e.target.files?.[0]); e.target.value = ''; }} /></label>}
        {estado === 'rascunho' && pode('notas:editar', 'notas:validar') && <button disabled={alterado} onClick={() => passo('submeter', 'Pauta submetida.')}>Submeter</button>}
        {estado === 'submetida' && pode('notas:validar') && <button className="primario" onClick={() => passo('verificar', 'Pauta verificada.')}>Verificar</button>}
        {estado === 'verificada' && pode('pautas:validar') && <button className="primario" onClick={() => passo('validar', 'Pauta validada.')}>Validar</button>}
        {estado === 'validada' && pode('pautas:validar') && <button className="primario" onClick={() => passo('publicar', 'Pauta publicada.')}>Publicar</button>}
        {['submetida', 'verificada', 'validada'].includes(estado) && pode('notas:validar', 'pautas:validar') && <button onClick={() => passo('devolver', 'Pauta devolvida.')}>Devolver ao professor</button>}
        {estado !== 'rascunho' && !g.regras.qualitativa && pode('pautas:validar') && <button onClick={() => setRect(true)}>Rectificar nota</button>}
        <Baixar url={exportar + 'xlsx'}>Excel</Baixar><Baixar url={exportar + 'pdf'}>PDF</Baixar>
        <button onClick={() => accao(async () => { setHistorico(await api(`/avaliacao/pautas/historico?atribuicao=${atr}&trimestre=${tri}`)); })}>Histórico</button>
      </div>
      <p className="suave"><small>Perfil: {sessao.perfis.join(', ')}. Escala {g.regras.escala.min}–{g.regras.escala.max}. As médias são calculadas pelo sistema.</small></p>
      {rect && (
        <Modal titulo="Rectificação autorizada" fechar={() => setRect(false)}>
          <p className="suave">A alteração cria uma nova versão da pauta e fica registada com o valor anterior.</p>
          <Formulario botao="Rectificar" campos={[{ n: 'matricula_id', r: 'Aluno', req: true, opcoes: g.alunos.map((a) => [a.matricula_id, a.nome]) }, { n: 'componente', r: 'Componente', req: true, opcoes: comps.map((c) => [c.codigo, c.codigo]) }, { n: 'valor', r: 'Nova nota', t: 'number', req: true }, { n: 'motivo', r: 'Justificação', t: 'textarea', req: true }]}
            enviar={async (v) => { if (await accao(() => post('/avaliacao/rectificar', { ...v, valor: Number(v.valor), atribuicao_id: Number(atr), trimestre: Number(tri) }), 'Nota rectificada.')) { setRect(false); recarregar(); } }} />
        </Modal>
      )}
      {historico && (
        <Modal titulo="Histórico da pauta" fechar={() => setHistorico(null)} largo>
          <Tabela linhas={historico} colunas={[{ k: 'criado_em', t: 'Quando', r: (l) => dataHora(l.criado_em) }, { k: 'utilizador', t: 'Quem' }, { k: 'accao', t: 'Acção' }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> }, { k: 'observacoes', t: 'Observações' }]} />
        </Modal>
      )}
    </Cartao>
  );
}

function Lancamento() {
  const [atr, setAtr] = useState('');
  const [tri, setTri] = useState('1');
  const { dados: lista } = useDados<any[]>('/avaliacao/atribuicoes');
  return (
    <>
      <div className="filtros">
        <Escolha rotulo="Turma e disciplina (ano actual)" opcoes={F_ATR} valor={atr} mudar={setAtr} vazio="— escolher —" />
        <Escolha rotulo="Trimestre" opcoes={TRIS} valor={tri} mudar={(v) => setTri(v || '1')} vazio="—" />
      </div>
      {atr ? <Grelha atr={atr} tri={tri} /> : (
        <Cartao titulo="Estado das mini-pautas">
          <Tabela linhas={lista} vazio="Não há disciplinas atribuídas no ano actual." aoClicar={(l) => setAtr(String(l.id))} colunas={[
            { k: 'turma', t: 'Turma' }, { k: 'disciplina', t: 'Disciplina' }, { k: 'professor', t: 'Professor' },
            ...[1, 2, 3].map((t) => ({ k: `t${t}`, t: `T${t}`, c: true, r: (l) => <Etiqueta v={l.pautas[t] ?? 'rascunho'} /> })),
          ]} />
        </Cartao>
      )}
    </>
  );
}

function PautasTurma() {
  const { pode } = useSessao();
  const accao = useAccao();
  const [turma, setTurma] = useState('');
  const [tri, setTri] = useState('1');
  const [indisc, setIndisc] = useState<number[]>([]);
  const { dados: f, erro, recarregar } = useDados<any>(turma ? `/avaliacao/pauta-final?turma=${turma}` : null);
  const fechar = async () => {
    if (!confirm('Gravar os resultados finais desta turma?')) return;
    if (await accao(() => post('/avaliacao/pauta-final', { turma_id: Number(turma), indisciplina: indisc }), 'Resultados finais gravados.')) recarregar();
  };
  return (
    <>
      <div className="filtros">
        <Escolha rotulo="Turma" opcoes={F_TURMA} valor={turma} mudar={(v) => { setTurma(v); setIndisc([]); }} vazio="— escolher —" />
        <Escolha rotulo="Trimestre" opcoes={TRIS} valor={tri} mudar={(v) => setTri(v || '1')} vazio="—" />
        {turma && <><Baixar url={`/avaliacao/pauta?turma=${turma}&trimestre=${tri}&formato=pdf`}>Pauta trimestral (PDF)</Baixar><Baixar url={`/avaliacao/pauta?turma=${turma}&trimestre=${tri}&formato=xlsx`}>Trimestral (Excel)</Baixar>
          <Baixar url={`/avaliacao/pauta-final?turma=${turma}&formato=pdf`}>Pauta final (PDF)</Baixar><Baixar url={`/avaliacao/pauta-final?turma=${turma}&formato=xlsx`}>Final (Excel)</Baixar></>}
      </div>
      {erro && <p className="erro">{erro}</p>}
      {f && (
        <Cartao titulo={`Pauta final · ${f.turma.codigo} · ${f.turma.classe}`} accoes={pode('pautas:editar', 'pautas:validar') && <button className="primario" onClick={fechar}>Gravar resultados finais</button>}>
          <Tabela linhas={f.alunos} colunas={[
            { k: 'nome', t: 'Nome' },
            ...f.disciplinas.map((d) => ({ k: d.codigo, t: d.codigo, c: true, r: (a) => { const v = f.regras.qualitativa ? a.disciplinas[d.id].mencao : a.disciplinas[d.id].mf; return <span className={v !== null && (v === 'Insuficiente' || v < f.regras.aprovacao) ? 'negativa' : ''}>{v ?? '—'}</span>; } })),
            { k: 'media', t: 'Média', c: true }, { k: 'rotulo', t: 'Situação', r: (a) => <Etiqueta v={a.rotulo} /> },
            ...(pode('pautas:editar', 'pautas:validar') ? [{ k: 'ind', t: 'Indisciplina grave', c: true, r: (a) => <input type="checkbox" aria-label={`Indisciplina grave: ${a.nome}`} checked={indisc.includes(a.matricula_id)} onChange={(e) => setIndisc(e.target.checked ? [...indisc, a.matricula_id] : indisc.filter((x) => x !== a.matricula_id))} /> }] : []),
          ]} />
          <p className="suave"><small>Só é possível gravar quando todas as pautas dos três trimestres estiverem publicadas.</small></p>
        </Cartao>
      )}
    </>
  );
}

function Especiais() {
  const { pode } = useSessao();
  const accao = useAccao();
  const [turma, setTurma] = useState('');
  const { dados: lista, recarregar } = useDados<any[]>(turma ? `/avaliacao/exames?turma=${turma}` : null);
  const { dados: final } = useDados<any>(turma ? `/avaliacao/pauta-final?turma=${turma}` : null);
  return (
    <>
      <div className="filtros"><Escolha rotulo="Turma" opcoes={F_TURMA} valor={turma} mudar={setTurma} vazio="— escolher —" /></div>
      {turma && final && (
        <>
          {pode('pautas:editar') && (
            <Cartao titulo="Registar exame">
              <Formulario botao="Registar" limparVazios campos={[
                { n: 'matricula_id', r: 'Aluno', req: true, opcoes: final.alunos.map((a) => [a.matricula_id, a.nome]) }, { n: 'disciplina_id', r: 'Disciplina', req: true, opcoes: final.disciplinas.map((d) => [d.id, d.nome]) },
                { n: 'tipo', r: 'Tipo', req: true, opcoes: [['exame_nacional', 'Exame nacional'], ['recurso', 'Recurso'], ['extraordinario', 'Exame extraordinário'], ['equivalencia', 'Equivalência'], ['melhoria', 'Melhoria de nota'], ['reapreciacao', 'Reapreciação']] },
                { n: 'valor', r: 'Nota', t: 'number', req: true }, { n: 'observacao', r: 'Observação', largo: true },
              ]} enviar={async (v) => { if (await accao(() => post('/avaliacao/exames', v), 'Exame registado.')) recarregar(); }} />
            </Cartao>
          )}
          <Cartao titulo="Exames registados">
            <Tabela linhas={lista} colunas={[{ k: 'aluno', t: 'Aluno' }, { k: 'disciplina', t: 'Disciplina' }, { k: 'tipo', t: 'Tipo', r: (l) => l.tipo.replace('_', ' ') }, { k: 'valor', t: 'Nota', c: true }]} />
          </Cartao>
        </>
      )}
    </>
  );
}

function RegrasClasse() {
  const { pode } = useSessao();
  const accao = useAccao();
  const [ano, setAno] = useState('');
  const [classe, setClasse] = useState('');
  const { dados, recarregar } = useDados<any>(ano && classe ? `/avaliacao/regras?ano=${ano}&classe=${classe}` : null);
  return (
    <>
      <div className="filtros"><Escolha rotulo="Ano lectivo" opcoes={F_ANO} valor={ano} mudar={setAno} vazio="— escolher —" /><Escolha rotulo="Classe" opcoes={F_CLASSE} valor={classe} mudar={setClasse} vazio="— escolher —" /></div>
      {dados && <EditorRegras key={`${ano}-${classe}`} dados={dados} editar={pode('pautas:editar')}
        guardar={async (config, validada) => { if (await accao(() => put('/avaliacao/regras', { ano_lectivo_id: Number(ano), classe_id: Number(classe), config, validada }), 'Regras guardadas.')) recarregar(); }} />}
    </>
  );
}

function EditorRegras({ dados, editar, guardar }) {
  const [c, setC] = useState<any>(dados.config);
  const [validada, setValidada] = useState<boolean>(dados.validada);
  const numero = (rotulo: string, valor: number, mudar: (v: number) => void) => (
    <div className="campo"><label>{rotulo}<input type="number" step="any" disabled={!editar} value={valor} onChange={(e) => mudar(Number(e.target.value))} /></label></div>
  );
  return (
    <Cartao titulo="Regras de avaliação da classe">
      <p className="nota-info">Valores predefinidos com base no Decreto Executivo n.º 106/26. <strong>As fórmulas das médias são provisórias</strong>: confirme-as no Anexo III do decreto antes de marcar como validadas.</p>
      <div className="grelha-form">
        {c.componentes.map((comp, i) => numero(`Peso de ${comp.codigo} (${comp.nome})`, comp.peso, (peso) => setC({ ...c, componentes: c.componentes.map((x, j) => (j === i ? { ...x, peso } : x)) })))}
        {!c.qualitativa && c.pesosTrimestres.map((p, i) => numero(`Peso do ${i + 1}.º trimestre`, p, (v) => setC({ ...c, pesosTrimestres: c.pesosTrimestres.map((x, j) => (j === i ? v : x)) })))}
        {!c.qualitativa && numero('Escala: nota mínima', c.escala.min, (v) => setC({ ...c, escala: { ...c.escala, min: v } }))}
        {!c.qualitativa && numero('Escala: nota máxima', c.escala.max, (v) => setC({ ...c, escala: { ...c.escala, max: v } }))}
        {!c.qualitativa && numero('Nota mínima de aprovação', c.aprovacao, (v) => setC({ ...c, aprovacao: v }))}
        {!c.qualitativa && numero('Peso do exame nacional (0 a 1; 0 = sem exame)', c.pesoExame, (v) => setC({ ...c, pesoExame: v }))}
        {c.atraso && numero('Máximo de disciplinas em atraso', c.atraso.max, (v) => setC({ ...c, atraso: { ...c.atraso, max: v } }))}
        {c.recurso && numero('Máximo de disciplinas em recurso', c.recurso.max, (v) => setC({ ...c, recurso: { ...c.recurso, max: v } }))}
        {c.atraso && numero('Nota mínima para transitar em atraso', c.atraso.desde, (v) => setC({ ...c, atraso: { ...c.atraso, desde: v } }))}
        {c.recurso && numero('Recurso: nota de', c.recurso.desde, (v) => setC({ ...c, recurso: { ...c.recurso, desde: v } }))}
        {c.recurso && numero('Recurso: nota até', c.recurso.ate, (v) => setC({ ...c, recurso: { ...c.recurso, ate: v } }))}
        {c.frequenciaMinima !== null && numero('Frequência mínima (0 a 1)', c.frequenciaMinima, (v) => setC({ ...c, frequenciaMinima: v }))}
        {c.limiteFaltas && (['um', 'dois', 'mais'] as const).map((k) => numero(`Limite de faltas · ${k === 'um' ? '1 tempo' : k === 'dois' ? '2 tempos' : 'mais de 2 tempos'} por semana`, c.limiteFaltas[k], (v) => setC({ ...c, limiteFaltas: { ...c.limiteFaltas, [k]: v } })))}
        <label className="caixa campo largo"><input type="checkbox" disabled={!editar} checked={validada} onChange={(e) => setValidada(e.target.checked)} /> Regras validadas pela Área Pedagógica</label>
      </div>
      {editar && <p><button className="primario" onClick={() => guardar(c, validada)}>Guardar regras</button></p>}
    </Cartao>
  );
}

function Pedidos() {
  const { pode } = useSessao();
  const accao = useAccao();
  const { dados, recarregar } = useDados<any[]>('/avaliacao/pedidos');
  const responder = async (id: number, estado: string) => {
    const resposta = prompt('Resposta ao aluno:');
    if (resposta && (await accao(() => post(`/avaliacao/pedidos/${id}/responder`, { estado, resposta }), 'Pedido respondido.'))) recarregar();
  };
  return (
    <Cartao titulo="Pedidos de reapreciação e melhoria">
      <Tabela linhas={dados} colunas={[{ k: 'aluno', t: 'Aluno' }, { k: 'turma', t: 'Turma' }, { k: 'disciplina', t: 'Disciplina' }, { k: 'trimestre', t: 'Trim.', c: true }, { k: 'tipo', t: 'Tipo' }, { k: 'motivo', t: 'Motivo' }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> },
        { k: 'x', t: '', r: (l) => l.estado === 'pendente' && pode('pautas:editar', 'pautas:validar') && <div className="accoes"><button onClick={() => responder(l.id, 'deferido')}>Deferir</button><button onClick={() => responder(l.id, 'indeferido')}>Indeferir</button></div> }]} />
    </Cartao>
  );
}

export function Avaliacao() {
  const { pode } = useSessao();
  return (
    <Pagina titulo="Avaliações e pautas">
      <Abas abas={[
        pode('notas:ver') && ['Mini-pautas', () => <Lancamento />],
        ['Pautas da turma', () => <PautasTurma />],
        ['Exames especiais', () => <Especiais />],
        ['Regras de cálculo', () => <RegrasClasse />],
        pode('pautas:editar', 'pautas:validar', 'notas:validar') && ['Pedidos de revisão', () => <Pedidos />],
      ]} />
    </Pagina>
  );
}
