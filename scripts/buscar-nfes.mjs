// Busca as NF-e recebidas na API da Focus NFe e grava o JSON que a interface lê.
//
//   FOCUS_NFE_TOKEN=... node scripts/buscar-nfes.mjs --cnpj 00000000000000
//
// Opções:
//   --cnpj CNPJ          CNPJ do destinatário (obrigatório; pode vir do env FOCUS_NFE_CNPJ)
//   --de AAAA-MM-DD      data inicial de emissão
//   --ate AAAA-MM-DD     data final de emissão
//   --completa           pede a nota completa em vez do resumo
//   --homologacao        usa o ambiente de homologação
//   --saida CAMINHO      arquivo de destino (padrão: dados/nfes-recebidas.json)
//
// O token é enviado como usuário do HTTP Basic, com senha vazia — é assim que a
// Focus autentica. Ele fica só aqui, no servidor: a interface lê o JSON pronto e
// nunca conhece a credencial.

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const HOSTS = {
  producao: "https://api.focusnfe.com.br",
  homologacao: "https://homologacao.focusnfe.com.br"
};

const PAGINA = 50; // tamanho de página da Focus nas listagens v2
const MAX_PAGINAS = 200; // trava contra laço infinito se a API ignorar o offset

function argumentos(argv) {
  const opts = {
    cnpj: process.env.FOCUS_NFE_CNPJ || "",
    de: "",
    ate: "",
    completa: false,
    ambiente: "producao",
    saida: "dados/nfes-recebidas.json"
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const proximo = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${arg} precisa de um valor`);
      return v;
    };

    if (arg === "--cnpj") opts.cnpj = proximo();
    else if (arg === "--de") opts.de = proximo();
    else if (arg === "--ate") opts.ate = proximo();
    else if (arg === "--saida") opts.saida = proximo();
    else if (arg === "--completa") opts.completa = true;
    else if (arg === "--homologacao") opts.ambiente = "homologacao";
    else if (arg === "--ajuda" || arg === "-h") opts.ajuda = true;
    else throw new Error(`opção desconhecida: ${arg}`);
  }

  return opts;
}

const AJUDA = `
uso: FOCUS_NFE_TOKEN=... node scripts/buscar-nfes.mjs --cnpj CNPJ [opções]

  --cnpj CNPJ        CNPJ do destinatário (ou env FOCUS_NFE_CNPJ)
  --de AAAA-MM-DD    data inicial de emissão
  --ate AAAA-MM-DD   data final de emissão
  --completa         pede a nota completa em vez do resumo
  --homologacao      usa o ambiente de homologação
  --saida CAMINHO    destino (padrão dados/nfes-recebidas.json)
`.trim();

function valida(opts) {
  if (!process.env.FOCUS_NFE_TOKEN) {
    throw new Error("falta a variável de ambiente FOCUS_NFE_TOKEN");
  }
  const cnpj = opts.cnpj.replace(/\D/g, "");
  if (cnpj.length !== 14) {
    throw new Error("--cnpj precisa ter 14 dígitos");
  }
  for (const [nome, valor] of [["--de", opts.de], ["--ate", opts.ate]]) {
    if (valor && !/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
      throw new Error(`${nome} precisa estar em AAAA-MM-DD`);
    }
  }
  return cnpj;
}

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

async function buscaPagina(url, auth, tentativa = 0) {
  const resposta = await fetch(url, {
    headers: { Authorization: auth, Accept: "application/json" }
  });

  // 429 e 5xx são transitórios: a Focus limita a taxa por token. Recuar e
  // repetir é mais útil que abortar no meio da paginação.
  if ((resposta.status === 429 || resposta.status >= 500) && tentativa < 4) {
    const pausa = 2000 * 2 ** tentativa;
    console.error(`  HTTP ${resposta.status}; repetindo em ${pausa / 1000}s`);
    await espera(pausa);
    return buscaPagina(url, auth, tentativa + 1);
  }

  const corpo = await resposta.text();

  if (!resposta.ok) {
    if (resposta.status === 401 || resposta.status === 403) {
      throw new Error(
        `HTTP ${resposta.status}: token recusado. Confira FOCUS_NFE_TOKEN e se ele é do ambiente certo (--homologacao usa outro token).`
      );
    }
    throw new Error(`HTTP ${resposta.status}: ${corpo.slice(0, 400)}`);
  }

  try {
    return JSON.parse(corpo);
  } catch {
    throw new Error(`resposta não é JSON: ${corpo.slice(0, 200)}`);
  }
}

function chaveDe(nota) {
  return String(nota?.chave_nfe || nota?.chave || nota?.chave_acesso || "");
}

async function buscaTudo(opts, cnpj) {
  // FOCUS_NFE_HOST existe pra apontar o script a um servidor de teste sem
  // tocar no código; sem ele, vale o ambiente escolhido.
  const base = process.env.FOCUS_NFE_HOST || HOSTS[opts.ambiente];
  const auth = "Basic " + Buffer.from(`${process.env.FOCUS_NFE_TOKEN}:`).toString("base64");

  const notas = [];
  const vistas = new Set();

  for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
    const url = new URL("/v2/nfes_recebidas", base);
    url.searchParams.set("cnpj", cnpj);
    if (opts.de) url.searchParams.set("data_inicial", opts.de);
    if (opts.ate) url.searchParams.set("data_final", opts.ate);
    if (opts.completa) url.searchParams.set("nfe_completa", "true");
    if (pagina > 0) url.searchParams.set("offset", String(pagina * PAGINA));

    const corpo = await buscaPagina(url, auth);
    // A listagem vem como array; um objeto de erro tem "codigo"/"mensagem".
    const lote = Array.isArray(corpo) ? corpo : corpo?.notas || corpo?.nfes || [];

    if (!Array.isArray(lote)) {
      throw new Error(`formato inesperado: ${JSON.stringify(corpo).slice(0, 300)}`);
    }
    if (lote.length === 0) break;

    // Se a API ignorar o offset ela devolve a mesma página de novo; sem chave
    // nova, para. É o que impede o laço de rodar até MAX_PAGINAS à toa.
    let novas = 0;
    for (const nota of lote) {
      const chave = chaveDe(nota);
      if (chave && vistas.has(chave)) continue;
      if (chave) vistas.add(chave);
      notas.push(nota);
      novas++;
    }

    console.error(`  página ${pagina + 1}: ${lote.length} recebidas, ${novas} novas`);
    if (novas === 0 || lote.length < PAGINA) break;
  }

  return notas;
}

async function principal() {
  const opts = argumentos(process.argv.slice(2));
  if (opts.ajuda) {
    console.log(AJUDA);
    return;
  }

  const cnpj = valida(opts);

  console.error(`Buscando NF-e recebidas por ${cnpj} (${opts.ambiente})…`);
  const notas = await buscaTudo(opts, cnpj);

  const saida = {
    gerado_em: new Date().toISOString(),
    ambiente: opts.ambiente,
    cnpj,
    periodo: { inicial: opts.de || null, final: opts.ate || null },
    notas
  };

  mkdirSync(dirname(opts.saida), { recursive: true });
  writeFileSync(opts.saida, JSON.stringify(saida, null, 2) + "\n");

  console.error(`${notas.length} nota(s) em ${opts.saida}`);
}

principal().catch((erro) => {
  console.error(`erro: ${erro.message}`);
  console.error(`\n${AJUDA}`);
  process.exitCode = 1;
});
