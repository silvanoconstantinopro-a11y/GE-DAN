/**
 * Motor de avaliação (funções puras), com base no Decreto Executivo n.º 106/26.
 * ATENÇÃO: as fórmulas das médias são PROVISÓRIAS (o Anexo III não estava disponível) e
 * devem ser validadas pela Subdirecção Pedagógica. Tudo é configurável por ano e classe.
 */
export interface Regras {
  qualitativa: boolean;
  escala: { min: number; max: number };
  aprovacao: number;
  componentes: { codigo: string; nome: string; peso: number }[];
  pesosTrimestres: number[];
  pesoExame: number; // 0 = classe sem exame nacional
  atraso: { max: number; desde: number } | null;
  recurso: { max: number; desde: number; ate: number } | null;
  incompativeis: { codigos: string[]; especificas: number }[];
  frequenciaMinima: number | null;
  limiteFaltas: { um: number; dois: number; mais: number } | null; // faltas injustificadas por trimestre
  melhoria: { de: number; ate: number; max: number } | null;
}

export function regrasPadrao(nivel: number): Regras {
  const tres = [
    { codigo: 'MAC', nome: 'Média das avaliações contínuas', peso: 1 },
    { codigo: 'NPP', nome: 'Nota da prova do professor', peso: 1 },
    { codigo: 'NPT', nome: 'Nota da prova trimestral', peso: 1 },
  ];
  const base: Regras = {
    qualitativa: false, escala: { min: 0, max: 20 }, aprovacao: 10, componentes: tres, pesosTrimestres: [1, 1, 1],
    pesoExame: 0, atraso: null, recurso: null, incompativeis: [], frequenciaMinima: null, limiteFaltas: null,
    melhoria: { de: 10, ate: 16, max: 5 },
  };
  const lpMat = [{ codigos: ['LP', 'MAT'], especificas: 0 }];
  const faltas = { um: 3, dois: 4, mais: 5 };
  if (nivel <= 4) {
    return { ...base, qualitativa: true, componentes: [{ codigo: 'QUAL', nome: 'Avaliação qualitativa', peso: 1 }], frequenciaMinima: nivel ? 2 / 3 : null, melhoria: null };
  }
  if (nivel <= 6) {
    return {
      ...base, escala: { min: 1, max: 10 }, aprovacao: 5, frequenciaMinima: 2 / 3, melhoria: { de: 5, ate: 8, max: 3 },
      ...(nivel === 6 ? { pesoExame: 0.4, recurso: { max: 2, desde: 3, ate: 4 }, incompativeis: lpMat } : {}),
    };
  }
  if (nivel <= 8) return { ...base, atraso: { max: 2, desde: 7 }, incompativeis: lpMat, limiteFaltas: faltas };
  if (nivel === 9) return { ...base, pesoExame: 0.4, recurso: { max: 3, desde: 6, ate: 9 }, incompativeis: lpMat, limiteFaltas: faltas };
  if (nivel <= 11) return { ...base, atraso: { max: 3, desde: 7 }, incompativeis: [{ codigos: ['LP'], especificas: 2 }], limiteFaltas: faltas };
  return {
    ...base, pesoExame: 0.4, recurso: { max: 3, desde: 6, ate: 9 }, limiteFaltas: faltas,
    incompativeis: [{ codigos: ['LP', 'MAT'], especificas: 1 }, { codigos: ['LP'], especificas: 2 }, { codigos: ['MAT'], especificas: 2 }],
  };
}

/** Arredondamento à unidade (0,5 sobe). */
export const arred = (x: number) => Math.floor(x + 0.5 + 1e-9);

function ponderada(valores: (number | null | undefined)[], pesos: number[]) {
  let soma = 0, total = 0;
  for (let i = 0; i < pesos.length; i++) {
    const v = valores[i];
    if (pesos[i] === 0) continue;
    if (v === null || v === undefined) return null;
    soma += v * pesos[i];
    total += pesos[i];
  }
  return total ? arred(soma / total) : null;
}

export const mediaTrimestral = (notas: Record<string, number | null | undefined>, r: Regras) =>
  ponderada(r.componentes.map((c) => notas[c.codigo]), r.componentes.map((c) => c.peso));

export type Especiais = Partial<Record<'exame_nacional' | 'recurso' | 'extraordinario' | 'equivalencia' | 'melhoria' | 'reapreciacao', number>>;

export function mediaFinal(trimestres: (number | null)[], esp: Especiais, r: Regras) {
  const mfd = ponderada(trimestres, r.pesosTrimestres);
  if (esp.equivalencia !== undefined) return { mfd, mf: arred(esp.equivalencia) };
  let mf = mfd;
  if (r.pesoExame > 0) {
    mf = mfd === null || esp.exame_nacional === undefined ? null : arred((1 - r.pesoExame) * mfd + r.pesoExame * esp.exame_nacional);
  }
  // Reapreciação, recurso e extraordinário substituem a nota anterior; na melhoria fica a mais alta.
  for (const t of ['reapreciacao', 'recurso', 'extraordinario'] as const) if (esp[t] !== undefined) mf = arred(esp[t]!);
  if (esp.melhoria !== undefined && mf !== null) mf = Math.max(mf, arred(esp.melhoria));
  return { mfd, mf };
}

export interface Disciplina { codigo: string; especifica: boolean; mf: number | null; mencao?: string | null; fezRecurso?: boolean }
export type Situacao = 'incompleto' | 'transita' | 'transita_com_atraso' | 'recurso' | 'nao_transita' | 'retido_faltas' | 'retido_indisciplina';

export const ROTULOS: Record<Situacao, string> = {
  incompleto: 'Incompleto', transita: 'Transita', transita_com_atraso: 'Transita com disciplinas em atraso',
  recurso: 'Recurso', nao_transita: 'Não transita', retido_faltas: 'Retido por faltas', retido_indisciplina: 'Retido por indisciplina',
};

export function situacaoFinal(
  discs: Disciplina[], o: { frequencia: number | null; excedeuFaltas: boolean; indisciplina: boolean }, r: Regras,
): { situacao: Situacao; negativas: string[] } {
  const semNota = (d: Disciplina) => (r.qualitativa ? !d.mencao : d.mf === null);
  const negativas = discs.filter((d) => !semNota(d) && (r.qualitativa ? d.mencao === 'Insuficiente' : d.mf! < r.aprovacao));
  const fim = (situacao: Situacao) => ({ situacao, negativas: negativas.map((d) => d.codigo) });

  if (o.indisciplina) return fim('retido_indisciplina');
  if (o.excedeuFaltas || (r.frequenciaMinima !== null && o.frequencia !== null && o.frequencia < r.frequenciaMinima - 1e-9)) return fim('retido_faltas');
  if (!discs.length || discs.some(semNota)) return fim('incompleto');
  if (!negativas.length) return fim('transita');

  const codigos = negativas.map((d) => d.codigo);
  const proibida = r.incompativeis.some((i) =>
    i.codigos.every((c) => codigos.includes(c)) && negativas.filter((d) => d.especifica && !i.codigos.includes(d.codigo)).length >= i.especificas);
  if (proibida) return fim('nao_transita');
  if (r.recurso && negativas.length <= r.recurso.max && negativas.every((d) => !d.fezRecurso && d.mf! >= r.recurso!.desde && d.mf! <= r.recurso!.ate)) return fim('recurso');
  if (r.atraso && negativas.length <= r.atraso.max && negativas.every((d) => d.mf! >= r.atraso!.desde)) return fim('transita_com_atraso');
  return fim('nao_transita');
}

export function limiteDeFaltas(temposSemanais: number, r: Regras) {
  if (!r.limiteFaltas) return null;
  return temposSemanais <= 1 ? r.limiteFaltas.um : temposSemanais === 2 ? r.limiteFaltas.dois : r.limiteFaltas.mais;
}
