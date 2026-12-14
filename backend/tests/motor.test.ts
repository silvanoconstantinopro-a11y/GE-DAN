import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arred, mediaFinal, mediaTrimestral, regrasPadrao, situacaoFinal, type Disciplina } from '../src/servicos/motor.js';

const d = (codigo: string, mf: number | null, especifica = false): Disciplina => ({ codigo, mf, especifica });
const ok = { frequencia: 1, excedeuFaltas: false, indisciplina: false };
const sit = (nivel: number, ds: Disciplina[], o = ok) => situacaoFinal(ds, o, regrasPadrao(nivel)).situacao;

test('arredondamento à unidade e médias', () => {
  assert.equal(arred(9.5), 10);
  assert.equal(arred(9.49), 9);
  const r = regrasPadrao(7);
  assert.equal(mediaTrimestral({ MAC: 10, NPP: 9, NPT: 10 }, r), 10);
  assert.equal(mediaTrimestral({ MAC: 10, NPP: 9 }, r), null);
  assert.equal(mediaFinal([10, 11, 12], {}, r).mf, 11);
});

test('exame nacional, recurso e melhoria', () => {
  const r = regrasPadrao(9);
  assert.equal(mediaFinal([10, 10, 10], {}, r).mf, null);
  assert.equal(mediaFinal([10, 10, 10], { exame_nacional: 5 }, r).mf, 8);
  assert.equal(mediaFinal([10, 10, 10], { exame_nacional: 5, recurso: 12 }, r).mf, 12);
  assert.equal(mediaFinal([12, 12, 12], { exame_nacional: 12, melhoria: 9 }, r).mf, 12);
});

test('transição na 7.ª classe', () => {
  assert.equal(sit(7, [d('LP', 10), d('MAT', 12)]), 'transita');
  assert.equal(sit(7, [d('LP', 8), d('MAT', 12), d('ING', 7)]), 'transita_com_atraso');
  assert.equal(sit(7, [d('LP', 8), d('MAT', 9)]), 'nao_transita');
  assert.equal(sit(7, [d('ING', 6), d('MAT', 12)]), 'nao_transita');
});

test('recurso na 9.ª e 12.ª classes', () => {
  assert.equal(sit(9, [d('LP', 9), d('MAT', 12), d('FIS', 6)]), 'recurso');
  assert.equal(sit(9, [d('LP', 9), d('MAT', 9)]), 'nao_transita');
  assert.equal(sit(12, [d('LP', 9), d('MAT', 9, true), d('FIS', 12, true)]), 'recurso');
  assert.equal(sit(12, [d('LP', 9), d('MAT', 9, true), d('FIS', 9, true)]), 'nao_transita');
});

test('retenção por faltas, frequência e indisciplina', () => {
  assert.equal(sit(7, [d('LP', 15)], { ...ok, excedeuFaltas: true }), 'retido_faltas');
  assert.equal(sit(6, [d('LP', 8)], { ...ok, frequencia: 0.5 }), 'retido_faltas');
  assert.equal(sit(10, [d('LP', 15)], { ...ok, indisciplina: true }), 'retido_indisciplina');
  assert.equal(sit(7, [d('LP', null)]), 'incompleto');
});
