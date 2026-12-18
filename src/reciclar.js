// src/reciclar.js — recicla o mailing de uma campanha do discador quando ela aparece "Finalizado".
// Caminho gravado em 17/12/2026 (scripts/gravar-passos.js): Call Center > Campanhas > lápis > Cargas > Gerar Submailing.
// Log só com nomes de carga e contagens: o repositório e os logs do Actions são públicos.

export const CAMPANHAS = {
  campinas: { nome: 'Campinas', prefixo: 'MIGRACAO-CLARO' },
  apex: { nome: 'São Paulo', prefixo: 'DISCADOR-APEX-' },
};
// Voltam para a fila todos os status de chamada menos "Atendida"; tabulações ficam desmarcadas.
export const STATUS_RECICLAR = ['Abandonada', 'Ocupada', 'Canal Indisponivel', 'Congestionada', 'Nao Atendida'];

const TEMPO = Number(process.env.PROCONTACT_TEMPO_MS) || 45_000;
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

// "(Sub) MIGRACAO-ICP-2 (6)" → { base: 'MIGRACAO-ICP-2', n: 6 }; sem número conta como 1 (a "(2)" vem depois dela).
export function separarNome(descricao) {
  const d = String(descricao ?? '').replace(/^\(Sub\)\s*/i, '').trim();
  const m = d.match(/^(.*?)\s*\((\d+)\)$/);
  return m ? { base: m[1].trim(), n: Number(m[2]) } : { base: d, n: 1 };
}

// '17/12/2026 15:12:44' → 20261217151244 (comparável)
export function paraData(txt) {
  const m = String(txt ?? '').match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (!m) throw new Error(`data da carga fora do formato: "${txt}"`);
  return Number(m[3] + m[2] + m[1] + m[4] + m[5] + m[6]);
}

// A carga ligada (e sem terminar) mais recente — é a que o robô anota como "a que está rodando".
export function cargaLigada(cargas) {
  return [...cargas].filter((c) => c.habilitada && !c.finalizada).sort((a, b) => paraData(b.dataHora) - paraData(a.dataHora))[0];
}

// cargas: [{ descricao, dataHora, finalizada (check verde), habilitada (chave ligada) }]; ultimaAtiva = descrição da
// última carga que o robô viu ligada (memória no banco; a tela não diz quando cada carga terminou). Regras (18/12):
//  1. alguma carga ligada e sem terminar → não mexe (inclui o Finalizado marcado à mão para segurar a troca)
//  2. a última vista ligada terminou (check verde) → ela é a origem
//  3. a última vista ligada foi desligada sem terminar → não mexe (alguém está trocando a carga à mão)
//  4. sem memória (ou a carga sumiu da tabela) → origem = a mais recente com check verde
// Nome novo = nome da origem com o maior número já existente + 1. Se essa carga de maior número for mais nova que a
// origem e estiver desligada, é um sub de rodada que caiu antes de ligar: liga essa em vez de gerar outra igual.
export function decidir(cargas, ultimaAtiva) {
  const ligada = cargaLigada(cargas);
  if (ligada) return { acao: 'ativa', carga: ligada };
  const ordem = [...cargas].sort((a, b) => paraData(b.dataHora) - paraData(a.dataHora));
  const lembrada = ultimaAtiva ? ordem.find((c) => c.descricao === ultimaAtiva) : undefined;
  if (lembrada && !lembrada.finalizada) return { acao: 'parada', carga: lembrada };
  const origem = lembrada ?? ordem.find((c) => c.finalizada);
  if (!origem) return { acao: 'sem_origem' };
  const { base } = separarNome(origem.descricao);
  const maior = cargas
    .filter((c) => separarNome(c.descricao).base === base)
    .reduce((a, c) => (separarNome(c.descricao).n > separarNome(a.descricao).n ? c : a));
  const nome = `${base} (${separarNome(maior.descricao).n + 1})`;
  if (!maior.finalizada && paraData(maior.dataHora) > paraData(origem.dataHora)) return { acao: 'retomar', origem, carga: maior, nome };
  return { acao: 'gerar', origem, nome };
}

// ---------- navegação (Playwright) ----------

const campoSelect = (page, rotulo) =>
  page.locator('.con-select').filter({ has: page.locator('label.vs-select--label', { hasText: new RegExp(`^\\s*${rotulo.replace('?', '\\?')}\\s*$`) }) }).locator('input.vs-select--input').first();

// Escolhe "Todos" numa lista de seleção pelo rótulo. A lista de opções abre solta no <body>. Escolhe sempre, mesmo
// se o campo já mostra "Todos": a tela pode mostrar "Todos" antes de aplicar o filtro padrão.
async function escolherTodos(page, rotulo) {
  const campo = campoSelect(page, rotulo);
  await campo.click();
  await page.locator('body > .vs-select--options li[data-text="Todos"] button').locator('visible=true').first().click();
  await page.waitForTimeout(400);
  if ((await campo.inputValue()).trim() !== 'Todos') throw new Error(`filtro "${rotulo}" não ficou em Todos`);
}

async function abrirCampanha(page, base, prefixo) {
  await page.goto(`${base}/callcenter/campaign`, { waitUntil: 'domcontentloaded' });
  // A lista abre com "Finalizada? = Não Terminada": a campanha ociosa some dela (gravação 18/12, passos 3–8)
  const finalizada = page.locator('label.vs-select--label', { hasText: /^\s*Finalizada\?\s*$/ });
  if (!(await finalizada.first().isVisible().catch(() => false))) await page.getByText('Filtros', { exact: true }).first().click();
  await finalizada.first().waitFor({ timeout: TEMPO });
  await escolherTodos(page, 'Finalizada?');
  // Buscar só se ainda estiver na tela (o painel de Filtros pode fechar sozinho ao escolher); se a campanha não
  // aparecer, quem acusa é a espera da linha logo abaixo
  await page.locator('button.vs-button').filter({ hasText: /^\s*Buscar\s*$/ }).locator('visible=true').first()
    .click({ timeout: 5_000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: TEMPO }).catch(() => {});
  const celula = page.locator('div[role="gridcell"]', { hasText: new RegExp('^\\s*' + prefixo) });
  await celula.first().waitFor({ timeout: TEMPO }).catch(() => { throw new Error(`campanha ${prefixo} não apareceu na lista de Campanhas`); });
  const linhas = page.locator('div[role="row"]').filter({ has: celula });
  const n = await linhas.count();
  if (n !== 1) throw new Error(`campanha ${prefixo}: ${n} linhas na lista (esperava 1)`);
  // o lápis do jqx tem um <input type=button> por cima do desenho, que recebe o mouse: é nele que se clica
  // (gravação, passo 10; clicar no desenho dá "input intercepts pointer events" até estourar o tempo)
  await linhas.locator('input[type="button"][value*="fa-edit"]').click();
  await tabelaCargas(page).locator('tr.tr-values').first().waitFor({ timeout: TEMPO });
  await filtrosTodos(page);
}

const tabelaCargas = (page) =>
  page.locator('table').filter({ has: page.locator('th', { hasText: 'Data/Hora' }) }).filter({ has: page.locator('th', { hasText: 'Habilitado' }) }).first();

const caixaCampanha = (page, rotulo) =>
  page.locator('.con-vs-checkbox').filter({ has: page.locator('.con-slot-label', { hasText: new RegExp(`^\\s*${rotulo}\\s*$`) }) }).locator('input').first();

// A tabela de Cargas abre filtrada (Habilitado=Sim, Arquivado=Não, Finalizado=Não): as cargas com check verde
// ficam escondidas. Põe os três em "Todos" (gravação, passos 13–18). A lista de opções abre solta no <body>.
// A tela pode mostrar "Todos" por um instante antes de aplicar o filtro padrão (ensaio 18/12: Campinas leu 9 cargas
// e nenhuma com check verde). Espera carregar, aplica, busca e confere de novo; repete se algum filtro voltou.
async function filtrosTodos(page) {
  const ROTULOS = ['Habilitado', 'Arquivado', 'Finalizado'];
  await page.waitForLoadState('networkidle', { timeout: TEMPO }).catch(() => {});
  await page.waitForTimeout(1500);
  for (let t = 0; t < 3; t++) {
    for (const rotulo of ROTULOS) await escolherTodos(page, rotulo);
    const buscar = page.locator('button[title="Buscar"]');
    if (await buscar.count()) await buscar.first().click();
    await page.waitForLoadState('networkidle', { timeout: TEMPO }).catch(() => {});
    await page.waitForTimeout(1500);
    const valores = [];
    for (const rotulo of ROTULOS) valores.push((await campoSelect(page, rotulo).inputValue()).trim());
    if (valores.every((v) => v === 'Todos')) return;
  }
  throw new Error('filtros da tabela de Cargas não ficaram em Todos');
}

async function irPagina1(page) {
  const um = page.locator('.vs-table--pagination li.vs-pagination--li', { hasText: /^\s*1\s*$/ });
  if (await um.count()) { await um.first().click(); await page.waitForTimeout(400); }
}

// Percorre as páginas da tabela de Cargas; com `procurar`, para na página que tem essa carga e devolve a linha.
async function lerCargas(page, procurar) {
  const todas = [];
  await irPagina1(page);
  for (let p = 0; p < 30; p++) {
    const linhas = tabelaCargas(page).locator('tr.tr-values');
    const lidas = await linhas.evaluateAll((trs) => trs.map((tr) => {
      const td = tr.querySelectorAll('td');
      return {
        dataHora: td[2]?.innerText.trim(), descricao: td[3]?.innerText.trim(),
        finalizada: !!td[4]?.querySelector('i[title="Finalizado"]'),
        habilitada: !!td[4]?.querySelector('button.vs-switch-active'),
      };
    }));
    const i = procurar ? lidas.findIndex((c) => c.descricao === procurar) : -1;
    if (i >= 0) return linhas.nth(i);
    todas.push(...lidas);
    const prox = page.locator('.vs-table--pagination .btn-next-pagination');
    if (!(await prox.count()) || (await prox.isDisabled())) break;
    await prox.click();
    await page.waitForTimeout(500);
  }
  if (procurar) return null;
  return todas;
}

// Liga a carga nova, desmarca "Finalizado" da campanha e salva (o que a pessoa faz no fim da reciclagem).
async function ligarESalvar(page, descricao) {
  const linha = await lerCargas(page, descricao);
  if (!linha) throw new Error(`carga "${descricao}" não apareceu na tabela`);
  const chave = linha.locator('button.vs-switch');
  if (!(await chave.evaluate((b) => b.classList.contains('vs-switch-active')))) await chave.click();
  await page.waitForTimeout(500);
  if (!(await chave.evaluate((b) => b.classList.contains('vs-switch-active')))) throw new Error(`não consegui ligar "${descricao}"`);
  const fin = caixaCampanha(page, 'Finalizado');
  if (await fin.isChecked()) await fin.click();
  if (await fin.isChecked()) throw new Error('não consegui desmarcar Finalizado');
  await page.getByRole('button', { name: /^\s*Salvar\s*$/ }).last().click();
  await page.getByText(/atualizado com sucesso/i).first().waitFor({ timeout: TEMPO });
}

// Uma campanha. real=false (ensaio): faz tudo até o Buscar do sub mailing e fecha sem gerar nem salvar.
// testar=true (só no ensaio): ignora "Finalizado" e as travas, para percorrer a tela com a campanha ainda rodando.
// ultimaAtiva: memória do banco (última carga vista ligada). Sempre lê as cargas, mesmo sem "Finalizado", para
// devolver cargaAtiva (a ligada agora) e o banco atualizar a memória.
// Devolve { campanha, status, cargaAtiva?, origem?, carga?, contatos? };
// status: nao_finalizada | ja_ativa | parada | sem_origem | gerado | retomado | ensaio
export async function reciclarCampanha(page, { base, chave, real, testar = false, ultimaAtiva, log = () => {} }) {
  const camp = CAMPANHAS[chave];
  if (!camp) throw new Error(`campanha desconhecida: ${chave}`);
  if (real && testar) throw new Error('testar só vale no ensaio');
  await abrirCampanha(page, base, camp.prefixo);
  const finalizada = await caixaCampanha(page, 'Finalizado').isChecked();
  const cargas = await lerCargas(page);
  const r = { campanha: chave, cargaAtiva: cargaLigada(cargas)?.descricao };
  // no teste a campanha está rodando: ignora as travas e usa a origem da regra 4 só para percorrer a tela
  const d = testar ? decidir(cargas.map((c) => ({ ...c, habilitada: false }))) : decidir(cargas, ultimaAtiva);
  log(`${camp.nome}: ${finalizada ? 'Finalizado' : 'rodando'}; ${cargas.length} cargas lidas, ${cargas.filter((c) => c.finalizada).length} com check verde, ${cargas.filter((c) => c.habilitada).length} ligadas; memória: ${ultimaAtiva ?? '—'}; decisão ${d.acao}${d.origem ? ` (origem ${d.origem.descricao})` : ''}`);
  if (!finalizada && !testar) return { ...r, status: 'nao_finalizada' };
  if (d.acao === 'sem_origem') return { ...r, status: 'sem_origem' };
  if (testar) d.acao = 'gerar';
  if (d.acao === 'ativa') return { ...r, status: 'ja_ativa', carga: d.carga.descricao };
  if (d.acao === 'parada') return { ...r, status: 'parada', carga: d.carga.descricao };
  if (d.acao === 'retomar') {
    if (real) await ligarESalvar(page, d.carga.descricao);
    return { ...r, status: real ? 'retomado' : 'ensaio', origem: d.origem.descricao, carga: d.carga.descricao, cargaAtiva: real ? d.carga.descricao : r.cargaAtiva };
  }

  // gerar: marca a origem, abre o Sub Mailing, marca os status, Buscar, troca a descrição
  const linha = await lerCargas(page, d.origem.descricao);
  await linha.locator('td.td-check input').click();
  await page.getByRole('button', { name: /Gerar Submailing/ }).first().click();
  const modal = page.locator('#submailing-container');
  await modal.waitFor({ timeout: TEMPO });
  const itens = modal.locator('.vs-list--item');
  await itens.first().waitFor({ timeout: TEMPO });
  const alvo = new Set(STATUS_RECICLAR.map(semAcento));
  for (const it of await itens.all()) {
    const titulo = semAcento(await it.locator('.vs-list--title').innerText());
    const caixa = it.locator('input.vs-checkbox--input');
    const marcar = alvo.has(titulo); // "Atendida" e as tabulações ficam (ou voltam a ficar) desmarcadas
    if ((await caixa.isChecked()) !== marcar) await caixa.click();
    alvo.delete(titulo);
  }
  if (alvo.size) throw new Error(`status não encontrados no Sub Mailing: ${[...alvo].join(', ')}`);
  await modal.getByRole('button', { name: /Buscar/ }).click();
  // o contador já mostra um número antes do Buscar: espera a busca terminar antes de ler
  await page.waitForLoadState('networkidle', { timeout: TEMPO }).catch(() => {});
  await page.waitForTimeout(2000);
  const contatos = modal.getByText(/\d+\s+Contatos/).last();
  await contatos.waitFor({ timeout: TEMPO });
  r.contatos = Number((await contatos.innerText()).replace(/\D/g, ''));
  const descricao = modal.locator('.vs-con-input-label', { has: page.locator('label', { hasText: /Descri/ }) }).locator('input');
  await descricao.fill(d.nome);
  Object.assign(r, { origem: d.origem.descricao, carga: d.nome });
  if (!real) {
    log(`${camp.nome}: ensaio — geraria "${d.nome}" com ${r.contatos} contatos (não gerou)`);
    return { ...r, status: 'ensaio' };
  }
  await modal.getByRole('button', { name: /Gerar Submailing/ }).click();

  // a carga nova demora alguns segundos: reabre a campanha até ela aparecer (nunca clica em Gerar de novo)
  for (let t = 0; t < 8; t++) {
    await page.waitForTimeout(10_000);
    await abrirCampanha(page, base, camp.prefixo);
    if (await lerCargas(page, d.nome)) { await ligarESalvar(page, d.nome); return { ...r, status: 'gerado', cargaAtiva: d.nome }; }
  }
  throw new Error(`gerou o sub mailing mas "${d.nome}" não apareceu em 80 s (a próxima rodada retoma)`);
}
