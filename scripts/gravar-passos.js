// scripts/gravar-passos.js
// DIAGNÓSTICO (não faz parte do robô): entra no ProContact e GRAVA o que a pessoa faz na tela — cada clique e cada
// campo alterado vira uma linha em recon/passos.jsonl, com foto (passo-NN.png) e HTML (passo-NN.html) logo depois.
// Senha nunca é gravada (campo type=password fica de fora). Tudo fica em recon/, que está no .gitignore.
// Uso:  node scripts/gravar-passos.js   → faça os passos na janela e FECHE a janela para terminar.
import fs from 'node:fs';
import { chromium } from 'playwright';
import { perguntar } from './prompt.js';
import { entrar } from '../src/procontact.js';

const url = process.env.PROCONTACT_URL || (await perguntar('Endereço de login do ProContact: ')).trim();
const usuario = process.env.PROCONTACT_USUARIO || (await perguntar('Usuário do ProContact: ')).trim();
const senha = process.env.PROCONTACT_SENHA || (await perguntar('Senha (oculta): ', true));
if (!usuario || !senha) { console.error('Usuário e senha são obrigatórios.'); process.exit(1); }

fs.mkdirSync('recon', { recursive: true });
fs.writeFileSync('recon/passos.jsonl', '');
// gravação nova apaga fotos/HTML da anterior (senão sobram passos velhos com número maior)
for (const f of fs.readdirSync('recon')) if (/^passo-\d+\.(png|html)$/.test(f)) fs.rmSync(`recon/${f}`);

// Roda dentro da página: descreve o elemento clicado/alterado e manda para o Node.
function gravador() {
  if (window.__apexGravando) return;
  window.__apexGravando = true;
  const corta = (s, n = 80) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const caminho = (el) => {
    const partes = [];
    for (let e = el, k = 0; e && e.nodeType === 1 && k < 5; e = e.parentElement, k++) {
      let p = e.tagName.toLowerCase();
      if (e.id) { partes.unshift(p + '#' + e.id); break; }
      const cls = [...e.classList].slice(0, 2).join('.');
      if (cls) p += '.' + cls;
      partes.unshift(p);
    }
    return partes.join(' > ');
  };
  const descreve = (tipo, alvo) => {
    const el = alvo.closest('button,a,[role=button],[role=option],[role=menuitem],[role=tab],li,label,input,select,textarea,td,tr') || alvo;
    const senha = el.type === 'password';
    const valor = el.tagName === 'SELECT' ? el.options[el.selectedIndex]?.text
      : (el.type === 'checkbox' || el.type === 'radio') ? el.checked
      : ('value' in el && !senha) ? el.value : undefined;
    return {
      tipo, tag: el.tagName.toLowerCase(), texto: corta(el.innerText || el.textContent, 100),
      id: el.id || undefined, name: el.getAttribute('name') || undefined, role: el.getAttribute('role') || undefined,
      aria: el.getAttribute('aria-label') || undefined, placeholder: el.getAttribute('placeholder') || undefined,
      inputType: el.type || undefined, valor: senha ? '(oculto)' : (valor === undefined ? undefined : corta(valor)),
      caminho: caminho(el), url: location.href,
    };
  };
  document.addEventListener('click', (e) => window.__apexPasso(descreve('clique', e.target)), true);
  document.addEventListener('change', (e) => window.__apexPasso(descreve('alterou', e.target)), true);
}

const browser = await chromium.launch({ headless: false });
// tamanho fixo do robô (1280×720): do tamanho do monitor o ProContact recolhe o menu e o entrar() acha que falhou
const context = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1280, height: 720 } });
const page = await context.newPage();
page.setDefaultTimeout(45_000);
await page.goto(url, { waitUntil: 'domcontentloaded' });
await entrar(page, usuario, senha);

let n = 0;
let fila = Promise.resolve();
await context.exposeBinding('__apexPasso', ({ page: p }, passo) => {
  // em fila: numeração em ordem e uma foto por vez
  fila = fila.then(async () => {
    const nn = String(++n).padStart(2, '0');
    fs.appendFileSync('recon/passos.jsonl', JSON.stringify({ n: nn, ...passo }) + '\n');
    console.log(`passo ${nn}: ${passo.tipo} em <${passo.tag}> "${passo.texto || passo.aria || passo.name || ''}"`);
    await p.waitForTimeout(1200); // deixa a tela reagir ao clique antes da foto
    await p.screenshot({ path: `recon/passo-${nn}.png` }).catch(() => {});
    fs.writeFileSync(`recon/passo-${nn}.html`, await p.content().catch(() => ''));
  });
});
await context.addInitScript(gravador);
for (const f of page.frames()) await f.evaluate(gravador).catch(() => {});

console.log('\nGravando. Faça os passos na janela do ProContact. Ao terminar, FECHE a janela.\n');
await new Promise((r) => browser.on('disconnected', r));
await fila.catch(() => {});
console.log(`\nFim: ${n} passos em recon/passos.jsonl (fotos e HTML em recon/).`);
