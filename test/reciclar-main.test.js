// test/reciclar-main.test.js — rodada da reciclagem (§226): o que vai para a Edge e como erros são isolados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rodada, paraEnvio } from '../src/reciclar-main.js';

// DADOS FICTÍCIOS (repo público)
function io(reciclar, { abrirFalha } = {}) {
  const enviados = [], logs = [];
  return {
    enviados, logs,
    async chamar(corpo) {
      enviados.push(corpo);
      return corpo.acao === 'estado' ? { pedidos: [{ id: 7, campanha: 'apex' }], ativas: { apex: 'CARGA-A (3)' } } : { ok: true };
    },
    async abrir() { if (abrirFalha) throw new Error('o menu não apareceu depois do login (tela mudou?)'); return { s: 1 }; },
    reciclar, async fechar() {}, log: (m) => logs.push(m),
  };
}

test('paraEnvio: gerado leva origem, nova, contatos e os pedidos da própria campanha', () => {
  const c = paraEnvio({ campanha: 'apex', status: 'gerado', cargaAtiva: 'CARGA-A (4)', origem: 'CARGA-A (3)', carga: 'CARGA-A (4)', contatos: 900 },
    [{ id: 7, campanha: 'apex' }, { id: 8, campanha: 'campinas' }]);
  assert.deepEqual(c, { acao: 'resultado', campanha: 'apex', status: 'gerado', carga_ativa: 'CARGA-A (4)', carga_origem: 'CARGA-A (3)', carga_nova: 'CARGA-A (4)', contatos: 900, erro: null, pedidos: [7] });
});

test('paraEnvio: ja_ativa e parada contam qual carga impediu (em carga_origem), sem carga_nova', () => {
  const c = paraEnvio({ campanha: 'campinas', status: 'parada', carga: 'CARGA-B' }, []);
  assert.deepEqual([c.carga_origem, c.carga_nova, c.pedidos], ['CARGA-B', null, []]);
});

test('rodada: passa a memória de cada campanha, envia um resultado por campanha e conta erros', async () => {
  const vistos = [];
  const x = io(async (_s, o) => {
    vistos.push([o.chave, o.ultimaAtiva, o.real]);
    if (o.chave === 'campinas') throw new Error('campanha MIGRACAO-CLARO não apareceu na lista de Campanhas');
    return { campanha: o.chave, status: 'nao_finalizada', cargaAtiva: 'CARGA-A (3)' };
  });
  const r = await rodada({ real: true, segredos: [] }, x);
  assert.deepEqual(vistos, [['campinas', undefined, true], ['apex', 'CARGA-A (3)', true]]);
  assert.deepEqual(r, { erros: 1, pedidos: 1 });
  const res = x.enviados.filter((e) => e.acao === 'resultado');
  assert.deepEqual(res.map((e) => [e.campanha, e.status]), [['campinas', 'erro'], ['apex', 'nao_finalizada']]);
  assert.deepEqual(res[1].pedidos, [7]);
  assert.deepEqual(x.logs, ['campinas: erro', 'apex: nao_finalizada']); // log público sem nome de carga
});

test('rodada: login falhou → as duas campanhas voltam como erro (os pedidos não ficam presos em conferência)', async () => {
  const x = io(async () => { throw new Error('não deveria chamar'); }, { abrirFalha: true });
  const r = await rodada({ real: true, segredos: [] }, x);
  const res = x.enviados.filter((e) => e.acao === 'resultado');
  assert.equal(r.erros, 2);
  assert.ok(res.every((e) => e.status === 'erro' && e.erro.startsWith('login:')));
});
