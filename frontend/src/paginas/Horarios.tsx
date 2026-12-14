import { useState } from 'react';
import { apagar, post } from '../api';
import { useSessao } from '../App';
import { Baixar, Cartao, Escolha, Formulario, Modal, Pagina, useAccao, useAviso, useDados } from '../ui';
import { F_TURMA } from './comum';

const DIAS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

export function GrelhaHorario({ aulas, vista, adicionar, remover }: { aulas: any[]; vista: 'turma' | 'professor'; adicionar?: (dia: number, tempo: number) => void; remover?: (a: any) => void }) {
  const turnos = [...new Set(aulas.map((a) => a.turno))];
  const dias = aulas.some((a) => a.dia === 6) ? 6 : 5;
  return (
    <>
      {(turnos.length ? turnos : ['']).map((turno) => (
        <div className="tabela" key={turno}>
          {turnos.length > 1 && <h3>{turno}</h3>}
          <table className="horario">
            <thead><tr><th>Tempo</th>{DIAS.slice(0, dias).map((d) => <th key={d} className="centro">{d}</th>)}</tr></thead>
            <tbody>
              {[1, 2, 3, 4, 5, 6].map((tempo) => (
                <tr key={tempo}>
                  <th>{tempo}.º {aulas.find((a) => a.turno === turno && a.tempo === tempo)?.hora ?? ''}</th>
                  {DIAS.slice(0, dias).map((_, i) => {
                    const celula = aulas.filter((a) => a.turno === turno && a.tempo === tempo && a.dia === i + 1);
                    return (
                      <td key={i}>
                        {celula.map((a) => (
                          <div className="aula" key={a.id}>
                            <strong>{a.sigla}</strong><br />{vista === 'turma' ? a.professor : a.turma}{a.sala ? ` · ${a.sala}` : ''}
                            {remover && <><br /><button className="simples perigo" onClick={() => remover(a)} aria-label={`Retirar ${a.disciplina}`}>retirar</button></>}
                          </div>
                        ))}
                        {!celula.length && adicionar && <button className="simples suave" onClick={() => adicionar(i + 1, tempo)} aria-label={`Adicionar aula: ${DIAS[i]}, ${tempo}.º tempo`}>+</button>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </>
  );
}

export function Horarios() {
  const { pode, sessao } = useSessao();
  const accao = useAccao();
  const avisar = useAviso();
  const meu = sessao.perfis.includes('professor') && !pode('estrutura:editar');
  const [turma, setTurma] = useState('');
  const [professor, setProfessor] = useState('');
  const [celula, setCelula] = useState<{ dia: number; tempo: number } | null>(null);
  const filtro = turma ? `turma=${turma}` : professor ? `professor=${professor}` : meu ? 'professor=eu' : '';
  const url = filtro === 'professor=eu' ? '/horarios' : filtro ? `/horarios?${filtro}` : null;
  const { dados, erro, recarregar } = useDados<any[]>(url);
  const editar = pode('estrutura:editar') && !!turma;
  const gerar = async () => {
    const substituir = !!dados?.length && confirm('Substituir o horário actual? (Cancelar = apenas completar os tempos em falta)');
    await accao(async () => {
      const r = await post('/horarios/gerar', { turma_id: Number(turma), substituir });
      avisar(`${r.colocados} tempo(s) colocado(s).` + (r.porColocar.length ? ` Sem lugar: ${r.porColocar.join(', ')}` : ''), r.porColocar.length ? 'erro' : 'ok');
    });
    recarregar();
  };
  return (
    <Pagina titulo="Horários" accoes={filtro && filtro !== 'professor=eu' ? <Baixar url={`/horarios/pdf?${filtro}`}>PDF</Baixar> : meu ? <Baixar url="/horarios/pdf">PDF</Baixar> : null}>
      <div className="filtros">
        <Escolha rotulo="Turma" opcoes={F_TURMA} valor={turma} mudar={(v) => { setTurma(v); setProfessor(''); }} vazio={meu ? 'O meu horário' : '— escolher —'} />
        {!meu && <Escolha rotulo="ou professor" opcoes={{ url: '/professores', rotulo: 'nome' }} valor={professor} mudar={(v) => { setProfessor(v); setTurma(''); }} vazio="—" />}
        {editar && <button onClick={gerar}>Gerar horário assistido</button>}
      </div>
      {erro && <p className="erro">{erro}</p>}
      {dados && url ? (
        <Cartao>
          <GrelhaHorario aulas={dados} vista={turma ? 'turma' : 'professor'}
            adicionar={editar ? (dia, tempo) => setCelula({ dia, tempo }) : undefined}
            remover={editar ? async (a) => { if (await accao(() => apagar(`/horarios/${a.id}`))) recarregar(); } : undefined} />
        </Cartao>
      ) : !url && <p className="vazio">Escolha uma turma ou um professor.</p>}
      {celula && (
        <Modal titulo={`${DIAS[celula.dia - 1]} · ${celula.tempo}.º tempo`} fechar={() => setCelula(null)}>
          <Formulario botao="Adicionar" campos={[{ n: 'atribuicao_id', r: 'Disciplina e professor', req: true, largo: true, opcoes: { url: `/atribuicoes?turma=${turma}`, rotulo: (a) => `${a.disciplina} · ${a.professor}` } }]}
            enviar={async (v) => { if (await accao(() => post('/horarios', { ...v, ...celula }), 'Aula adicionada.')) { setCelula(null); recarregar(); } }} />
        </Modal>
      )}
    </Pagina>
  );
}
