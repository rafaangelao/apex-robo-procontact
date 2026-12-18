// test/reciclar.test.js — regra de decisão da reciclagem do mailing (qual carga, que nome, quando não mexer).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { separarNome, paraData, decidir } from '../src/reciclar.js';

const c = (descricao, dataHora, finalizada, habilitada = false) => ({ descricao, dataHora, finalizada, habilitada });
// Tabela de Campinas como estava na gravação de 17/12/2026 (fora de ordem de propósito)
const CAMPINAS = [
  c('MIGRACAO-ICP-2 (6)', '15/12/2026 14:44:35', true),
  c('MIGRACAO-ICP-2 (9)', '17/12/2026 15:12:44', false, true),
  c('MIGRACAO-ICP-2 (8)', '17/12/2026 11:53:21', false),
  c('MIGRACAO-ICP-2 (7)', '17/12/2026 11:47:37', false, true),
  c('MIGRACAO-ICP-2 (5)', '14/12/2026 08:33:51', true),
  c('Lead teste', '04/12/2026 16:12:21', false),
  c('MIGRACAO-ICP-3', '14/11/2026 12:32:18', true),
];

test('separarNome: tira (Sub) e lê o número; sem número conta 1', () => {
  assert.deepEqual(separarNome('(Sub) MIGRACAO-ICP-2 (6)'), { base: 'MIGRACAO-ICP-2', n: 6 });
  assert.deepEqual(separarNome('ICP-ANT-IMPORTADO-1 (20)'), { base: 'ICP-ANT-IMPORTADO-1', n: 20 });
  assert.deepEqual(separarNome('MIGRACAO-ICP-3'), { base: 'MIGRACAO-ICP-3', n: 1 });
});

test('paraData: ordena por data/hora da tela; formato errado é erro', () => {
  assert.ok(paraData('17/12/2026 11:47:37') > paraData('15/12/2026 14:44:35'));
  assert.ok(paraData('01/01/2027 00:00:00') > paraData('31/12/2026 23:59:59'));
  assert.throws(() => paraData('2026-12-17'), /fora do formato/);
});

test('carga ligada e sem terminar: não recicla (aponta a ligada mais recente)', () => {
  const d = decidir(CAMPINAS);
  assert.deepEqual([d.acao, d.carga.descricao], ['ativa', 'MIGRACAO-ICP-2 (9)']);
});

test('Finalizado marcado à mão com carga ainda ligada (exceção do Rafael 18/12): não mexe, mesmo com memória', () => {
  const d = decidir([
    c('ICP-1-TIM-PORTADO-1 (22)', '18/12/2026 11:35:09', false, true),
    c('ICP-1-TIM-PORTADO-1 (20)', '17/12/2026 10:28:03', true),
  ], 'ICP-1-TIM-PORTADO-1 (20)');
  assert.equal(d.acao, 'ativa');
});

test('memória: troca de carga — recicla a última vista ligada, mesmo sendo mais antiga que outras com check', () => {
  const d = decidir([
    c('banda_larga_teste', '18/12/2026 09:00:00', true),
    c('ICP-1-TIM-PORTADO-1 (23)', '19/12/2026 10:00:00', true),
    c('mailing_cnae_2026', '11/12/2026 11:51:09', true),
  ], 'banda_larga_teste');
  assert.deepEqual([d.acao, d.origem.descricao, d.nome], ['gerar', 'banda_larga_teste', 'banda_larga_teste (2)']);
});

test('memória: a última vista ligada foi desligada sem terminar → alguém está trocando à mão, não mexe', () => {
  const d = decidir([
    c('ICP-1-TIM-PORTADO-1 (22)', '18/12/2026 11:35:09', false, false),
    c('banda_larga_teste', '18/12/2026 12:00:00', false, false),
    c('ICP-1-TIM-PORTADO-1 (20)', '17/12/2026 10:28:03', true),
  ], 'ICP-1-TIM-PORTADO-1 (22)');
  assert.deepEqual([d.acao, d.carga.descricao], ['parada', 'ICP-1-TIM-PORTADO-1 (22)']);
});

test('memória: carga lembrada sumiu da tabela → volta para a mais recente com check verde', () => {
  const d = decidir([c('ICP-1-TIM-PORTADO-1 (20)', '17/12/2026 10:28:03', true)], 'carga_apagada');
  assert.deepEqual([d.acao, d.nome], ['gerar', 'ICP-1-TIM-PORTADO-1 (21)']);
});

test('memória + rodada que caiu: gerou a (2) da banda_larga e não ligou → liga a (2)', () => {
  const d = decidir([
    c('banda_larga_teste (2)', '20/12/2026 10:00:00', false, false),
    c('banda_larga_teste', '18/12/2026 09:00:00', true),
  ], 'banda_larga_teste');
  assert.deepEqual([d.acao, d.carga.descricao], ['retomar', 'banda_larga_teste (2)']);
});

test('tudo terminado: gera a partir da mais recente com check verde, número = maior + 1', () => {
  const fim = CAMPINAS.map((x) => (x.descricao.startsWith('MIGRACAO-ICP-2 (7)') || x.descricao.startsWith('MIGRACAO-ICP-2 (9)') ? { ...x, finalizada: true, habilitada: false } : x));
  const d = decidir(fim);
  assert.equal(d.acao, 'gerar');
  assert.equal(d.origem.descricao, 'MIGRACAO-ICP-2 (9)');
  assert.equal(d.nome, 'MIGRACAO-ICP-2 (10)');
});

test('número segue o maior que já existe, não o da origem (gravação: origem 6, já havia 7 e 8 → 9)', () => {
  const d = decidir([
    c('MIGRACAO-ICP-2 (6)', '15/12/2026 14:44:35', true),
    c('MIGRACAO-ICP-2 (8)', '10/12/2026 11:53:21', true),
    c('MIGRACAO-ICP-2 (7)', '09/12/2026 11:47:37', true),
  ]);
  assert.deepEqual([d.acao, d.origem.descricao, d.nome], ['gerar', 'MIGRACAO-ICP-2 (6)', 'MIGRACAO-ICP-2 (9)']);
});

test('São Paulo: 20 terminou → 21', () => {
  const d = decidir([c('ICP-ANT-IMPORTADO-1 (20)', '16/12/2026 09:00:00', true), c('ICP9', '01/12/2026 09:00:00', true)]);
  assert.equal(d.nome, 'ICP-ANT-IMPORTADO-1 (21)');
});

test('rodada anterior gerou e caiu antes de ligar: retoma a carga em vez de gerar outra', () => {
  const d = decidir([
    c('MIGRACAO-ICP-2 (10)', '18/12/2026 10:00:00', false, false),
    c('MIGRACAO-ICP-2 (9)', '17/12/2026 15:12:44', true),
  ]);
  assert.deepEqual([d.acao, d.carga.descricao], ['retomar', 'MIGRACAO-ICP-2 (10)']);
});

test('carga desligada mais nova que NÃO é a de maior número não trava a reciclagem', () => {
  const d = decidir([
    c('MIGRACAO-ICP-2 (9)', '17/12/2026 15:12:44', true),
    c('MIGRACAO-ICP-2 (8)', '17/12/2026 16:00:00', false, false),
  ]);
  assert.deepEqual([d.acao, d.nome], ['gerar', 'MIGRACAO-ICP-2 (10)']);
});

test('São Paulo real (gravação 18/12, antes de gerar): a (21) desligada já existia → liga a (21), não gera outra', () => {
  const d = decidir([
    c('ICP-1-TIM-PORTADO-1 (21)', '18/12/2026 11:32:24', false),
    c('mailing_cnae_2026', '11/12/2026 11:51:09', false),
    c('LEADS_2026_REPASSE_10', '11/12/2026 11:49:32', false),
    c('ICP-1-TIM-PORTADO-1 (20)', '17/12/2026 10:28:03', true),
    c('ICP-1-TIM-PORTADO-1 (19)', '16/12/2026 10:05:33', true),
    c('LEADS_2026_REPASSE_9', '11/12/2026 10:12:05', true),
    c('(Sub) LEADS-2-CABEADOS-2 (11)', '04/12/2026 16:42:39', false),
  ]);
  assert.deepEqual([d.acao, d.origem.descricao, d.carga.descricao], ['retomar', 'ICP-1-TIM-PORTADO-1 (20)', 'ICP-1-TIM-PORTADO-1 (21)']);
});

test('São Paulo sem a (21): gera a (21) a partir da (20)', () => {
  const d = decidir([
    c('ICP-1-TIM-PORTADO-1 (20)', '17/12/2026 10:28:03', true),
    c('mailing_cnae_2026', '11/12/2026 11:51:09', false),
    c('LEADS_2026_REPASSE_9', '11/12/2026 10:12:05', true),
  ]);
  assert.deepEqual([d.acao, d.nome], ['gerar', 'ICP-1-TIM-PORTADO-1 (21)']);
});

test('nenhuma carga com check verde: não faz nada', () => {
  assert.equal(decidir([c('Lead teste', '04/12/2026 16:12:21', false)]).acao, 'sem_origem');
});
