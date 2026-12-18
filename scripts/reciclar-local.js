// scripts/reciclar-local.js — roda a reciclagem do mailing NA SUA MÁQUINA, com a janela aberta, para conferir.
// Uso:  node scripts/reciclar-local.js campinas|apex|ambas [--testar] [--real]
//   sem --real = ENSAIO: vai até o Buscar do Sub Mailing e NÃO gera nem salva nada.
//   --testar   = (só no ensaio) percorre a tela mesmo com a campanha ainda rodando.
//   --real     = gera de verdade (pede confirmação).
import fs from 'node:fs';
import { chromium } from 'playwright';
import { perguntar } from './prompt.js';
import { entrar } from '../src/procontact.js';
import { reciclarCampanha, CAMPANHAS } from '../src/reciclar.js';

const args = process.argv.slice(2);
const qual = args.find((a) => !a.startsWith('--')) || 'ambas';
const chaves = qual === 'ambas' ? Object.keys(CAMPANHAS) : [qual];
if (!chaves.every((k) => CAMPANHAS[k])) { console.error('Use: campinas, apex (São Paulo) ou ambas'); process.exit(1); }
const real = args.includes('--real');
const testar = args.includes('--testar');
if (real && testar) { console.error('--testar só vale no ensaio (sem --real).'); process.exit(1); }

const url = process.env.PROCONTACT_URL || (await perguntar('Endereço de login do ProContact: ')).trim();
const usuario = process.env.PROCONTACT_USUARIO || (await perguntar('Usuário do ProContact: ')).trim();
const senha = process.env.PROCONTACT_SENHA || (await perguntar('Senha (oculta): ', true));
if (real && (await perguntar(`Vai GERAR sub mailing de verdade em: ${chaves.join(', ')}. Digite SIM: `)).trim() !== 'SIM') process.exit(0);

const browser = await chromium.launch({ headless: false, slowMo: 150 });
try {
  // tamanho fixo igual ao do robô no GitHub: com a janela do tamanho do monitor o ProContact recolhe o menu
  // lateral e o entrar() (que espera ver "Relatório") acha que o login falhou
  const page = await (await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1280, height: 720 } })).newPage();
  page.setDefaultTimeout(45_000);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  try {
    await entrar(page, usuario, senha);
  } catch (e) {
    // foto da tela que apareceu no lugar do menu (fica só no seu PC; recon/ está no .gitignore)
    fs.mkdirSync('recon', { recursive: true });
    await page.screenshot({ path: 'recon/login-falhou.png' }).catch(() => {});
    console.log(`Login: ${e.message} — foto em recon/login-falhou.png; endereço agora: ${page.url()}`);
    throw e;
  }
  const base = new URL(page.url()).origin;
  for (const chave of chaves) {
    try {
      console.log(JSON.stringify(await reciclarCampanha(page, { base, chave, real, testar, log: console.log })));
    } catch (e) {
      console.log(`${CAMPANHAS[chave].nome}: ERRO — ${e.message}`);
    }
  }
  await perguntar('\nConfira a janela. Enter para fechar... ');
} finally {
  await browser.close();
}
