// src/reciclar-main.js — rodada da reciclagem do mailing (REGRAS §226) no GitHub Actions (workflow reciclar.yml).
// Pega pedidos do painel e a memória (última carga vista ligada) na Edge ingest-reciclagem, confere Campinas e
// São Paulo no ProContact e devolve o resultado de cada uma. Disparada pelo cron do Supabase (a cada 15 min) e pelos
// botões da aba Discador. Log público: só a chave da campanha e o status — nada de nome de carga, endereço ou usuário.
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { entrar } from './procontact.js';
import { instalarCache } from './cacheEstatico.js';
import { chamar } from './enviar.js';
import { limparErro } from './erro.js';
import { reciclarCampanha, CAMPANHAS } from './reciclar.js';

// Resultado da tela → corpo da Edge. carga_origem guarda a carga que explica o status (a origem do sub, ou a carga
// ligada/parada que impediu a reciclagem); carga_nova só quando gerou, retomou ou ensaiou.
export function paraEnvio(r, pedidos) {
  const nova = ['gerado', 'retomado', 'ensaio'].includes(r.status) ? r.carga ?? null : null;
  const motivo = ['ja_ativa', 'parada'].includes(r.status) ? r.carga ?? null : null;
  return {
    acao: 'resultado', campanha: r.campanha, status: r.status, carga_ativa: r.cargaAtiva ?? null,
    carga_origem: r.origem ?? motivo, carga_nova: nova, contatos: r.contatos ?? null, erro: r.erro ?? null,
    pedidos: pedidos.filter((p) => p.campanha === r.campanha).map((p) => p.id),
  };
}

// io: { chamar(corpo), abrir() → sessão, reciclar(sessão, opções), fechar(sessão), log }
export async function rodada(cfg, io) {
  const estado = await io.chamar({ acao: 'estado' });
  const pedidos = Array.isArray(estado?.pedidos) ? estado.pedidos : [];
  const ativas = estado?.ativas ?? {};
  let sessao = null, falhaLogin = null;
  try { sessao = await io.abrir(); } catch (e) { falhaLogin = 'login: ' + limparErro(e, cfg.segredos); }
  let erros = 0;
  try {
    for (const chave of Object.keys(CAMPANHAS)) {
      let r;
      try {
        if (!sessao) throw new Error(falhaLogin);
        r = await io.reciclar(sessao, { chave, real: cfg.real, ultimaAtiva: ativas[chave] });
      } catch (e) {
        r = { campanha: chave, status: 'erro', erro: limparErro(e, cfg.segredos) };
      }
      if (r.status === 'erro') erros++;
      io.log(`${chave}: ${r.status}`);
      await io.chamar(paraEnvio(r, pedidos));
    }
  } finally {
    if (sessao) await io.fechar(sessao).catch(() => {});
  }
  return { erros, pedidos: pedidos.length };
}

function env(k) {
  const v = process.env[k];
  if (!v) throw new Error(`variável ${k} ausente`);
  return v;
}

async function principal() {
  const url = env('PROCONTACT_URL'), usuario = env('PROCONTACT_USUARIO'), senha = env('PROCONTACT_SENHA');
  const token = env('INGEST_DISCADOR_TOKEN');
  // mesma Edge do discador com outro nome (o token também é o do discador)
  const ingest = env('INGEST_DISCADOR_URL').replace(/ingest-discador\/?$/, 'ingest-reciclagem');
  const real = (process.env.MODO || 'ensaio') === 'real';
  const cfg = { real, segredos: [usuario, senha, token, url] };
  const io = {
    log: (m) => console.log(m),
    chamar: (corpo) => chamar({ url: ingest, token, corpo }),
    async abrir() {
      const browser = await chromium.launch({ headless: true });
      try {
        const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
        await instalarCache(ctx, { host: new URL(url).host, pastaCache: process.env.PROCONTACT_CACHE || '.cache-estatico', log: () => {} });
        const page = await ctx.newPage();
        page.setDefaultTimeout(Number(process.env.PROCONTACT_TEMPO_MS) || 45_000);
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await entrar(page, usuario, senha);
        return { browser, page, base: new URL(page.url()).origin };
      } catch (e) { await browser.close(); throw e; }
    },
    reciclar: (s, o) => reciclarCampanha(s.page, { base: s.base, ...o }),
    fechar: (s) => s.browser.close(),
  };
  console.log(`reciclagem: modo ${real ? 'real' : 'ensaio'}`);
  const r = await rodada(cfg, io);
  console.log(`reciclagem: ${r.pedidos} pedidos do painel · ${r.erros} erros`);
  if (r.erros) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  principal().catch((e) => { console.log('reciclagem: falhou: ' + limparErro(e, [process.env.PROCONTACT_SENHA, process.env.INGEST_DISCADOR_TOKEN])); process.exitCode = 1; });
}
