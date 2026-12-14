import { useEffect, useState } from 'react';
import { dataPt, hoje, post, put } from '../api';
import { useSessao } from '../App';
import { Abas, Baixar, Cartao, Escolha, Etiqueta, Pagina, Tabela, useAccao, useDados } from '../ui';
import { F_TURMA } from './comum';

const F_ATR = { url: '/atribuicoes', rotulo: (a) => `${a.turma} · ${a.disciplina}` };

function Registo() {
  const { pode } = useSessao();
  const accao = useAccao();
  const [atr, setAtr] = useState('');
  const [data, setData] = useState(hoje());
  const [tempo, setTempo] = useState('1');
  const [sumario, setSumario] = useState('');
  const [marcas, setMarcas] = useState<Record<number, string>>({});
  const { dados, erro, recarregar } = useDados<any>(atr && data ? `/presencas/aula?atribuicao=${atr}&data=${data}&tempo=${tempo}` : null);
  useEffect(() => { setMarcas({}); setSumario(dados?.aula?.sumario ?? ''); }, [dados]);
  const marca = (a) => marcas[a.matricula_id] ?? (a.estado === 'justificada' ? 'falta' : a.estado ?? 'presente');
  const guardar = async () => {
    const presencas = dados.alunos.map((a) => ({ matricula_id: a.matricula_id, estado: marca(a) }));
    if (await accao(() => put('/presencas/aula', { atribuicao_id: Number(atr), data, tempo: Number(tempo), sumario, presencas }), 'Presenças registadas.')) recarregar();
  };
  return (
    <>
      <div className="filtros">
        <Escolha rotulo="Turma e disciplina" opcoes={F_ATR} valor={atr} mudar={setAtr} vazio="— escolher —" />
        <label className="filtro"><span>Data</span><input type="date" value={data} max={hoje()} onChange={(e) => setData(e.target.value)} /></label>
        <Escolha rotulo="Tempo" opcoes={[1, 2, 3, 4, 5, 6].map((n) => [n, `${n}.º tempo`])} valor={tempo} mudar={(v) => setTempo(v || '1')} vazio="—" />
      </div>
      {erro && <p className="erro">{erro}</p>}
      {dados && (
        <Cartao titulo={dados.aula ? 'Aula já registada (pode corrigir)' : 'Nova aula'}>
          <div className="campo"><label>Sumário<textarea rows={2} value={sumario} onChange={(e) => setSumario(e.target.value)} /></label></div>
          <Tabela linhas={dados.alunos} vazio="A turma não tem alunos." colunas={[
            { k: 'numero_processo', t: 'Processo' }, { k: 'nome', t: 'Nome' },
            { k: 'm', t: 'Presença', r: (a) => a.estado === 'justificada' ? <Etiqueta v="justificada" /> : (
              <div className="linha">{[['presente', 'Presente'], ['atraso', 'Atraso'], ['falta', 'Falta']].map(([v, t]) => (
                <label key={v} className="caixa"><input type="radio" name={`p${a.matricula_id}`} disabled={!pode('presencas:editar')} checked={marca(a) === v} onChange={() => setMarcas({ ...marcas, [a.matricula_id]: v })} /> {t}</label>
              ))}</div>
            ) },
          ]} />
          {pode('presencas:editar') && dados.alunos.length > 0 && <p><button className="primario" onClick={guardar}>Guardar presenças</button></p>}
        </Cartao>
      )}
    </>
  );
}

function PorTurma({ resumo }: { resumo?: boolean }) {
  const accao = useAccao();
  const [turma, setTurma] = useState('');
  const { dados, recarregar } = useDados<any>(turma ? `/presencas/${resumo ? 'resumo' : 'faltas'}?turma=${turma}` : null);
  const justificar = async (l) => {
    const justificacao = prompt(`Justificação da falta de ${l.aluno}:`);
    if (justificacao && (await accao(() => post('/presencas/justificar', { aula_id: l.aula_id, matricula_id: l.matricula_id, justificacao }), 'Falta justificada.'))) recarregar();
  };
  return (
    <Cartao titulo={resumo ? 'Resumo da turma' : 'Faltas e justificações'} accoes={resumo && turma && <><Baixar url={`/presencas/resumo?turma=${turma}&formato=pdf`}>PDF</Baixar><Baixar url={`/presencas/resumo?turma=${turma}&formato=xlsx`}>Excel</Baixar></>}>
      <div className="filtros"><Escolha rotulo="Turma" opcoes={F_TURMA} valor={turma} mudar={setTurma} vazio="— escolher —" /></div>
      {turma && (resumo
        ? <Tabela linhas={dados?.linhas.map((l, i) => ({ id: i, ...Object.fromEntries(l.map((v, j) => [j, v])) }))} colunas={(dados?.colunas ?? []).map((t, j) => ({ k: String(j), t, c: j > 0 }))} />
        : <Tabela linhas={dados} colunas={[{ k: 'data', t: 'Data', r: (l) => dataPt(l.data) }, { k: 'tempo', t: 'Tempo', c: true }, { k: 'aluno', t: 'Aluno' }, { k: 'disciplina', t: 'Disciplina' }, { k: 'estado', t: 'Estado', r: (l) => <Etiqueta v={l.estado} /> }, { k: 'justificacao', t: 'Justificação' },
            { k: 'x', t: '', r: (l) => l.estado === 'falta' && <button onClick={() => justificar(l)}>Justificar</button> }]} />)}
    </Cartao>
  );
}

export function Assiduidade() {
  return (
    <Pagina titulo="Assiduidade">
      <Abas abas={[['Registar aula', () => <Registo />], ['Faltas', () => <PorTurma />], ['Resumo', () => <PorTurma resumo />]]} />
    </Pagina>
  );
}
