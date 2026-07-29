// Busca as NF-e recebidas na API da Focus NFe e grava o JSON que a interface lê.
//
//   FOCUS_NFE_TOKEN=... node scripts/buscar-nfes.mjs --cnpj 00000000000000
//
// Opções:
//   --cnpj CNPJ          CNPJ da empresa recebedora (obrigatório; ou env FOCUS_NFE_CNPJ)
//   --incremental        continua da versão já gravada, em vez de buscar tudo
//   --desde-versao N     busca só o que tiver versão maior que N
//   --pendentes          só as notas sem manifestação final
//   --pendentes-ciencia  só as notas sem ciência registrada
//   --homologacao        usa o ambiente de homologação
//   --saida CAMINHO      arquivo de destino (padrão: dados/nfes-recebidas.json)
//
// O token é enviado como usuário do HTTP Basic, com senha vazia — é assim que a
// Focus autentica. Ele fica só aqui, no servidor: a interface lê o JSON pronto e
// nunca conhece a credencial.
//
// Paginação: o endpoint devolve no máximo 100 notas por chamada, e não tem
// offset. Cada nota carrega uma "versao" única por CNPJ, que sobe sempre que a
// nota muda (carta de correção, cancelamento); a resposta traz o maior valor no
// cabeçalho X-Max-Version. Pedir de novo com ?versao=<esse valor> devolve o
// lote seguinte. É o mesmo mecanismo que faz o --incremental funcionar: guardada
// a versão máxima, a próxima execução só traz o que mudou.

import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const HOSTS = {
  producao: "https://api.focusnfe.com.br",
  homologacao: "https://homologacao.focusnfe.com.br"
};

const PAGINA = 100; // teto de registros por resposta, fixado pela Focus
const MAX_PAGINAS = 100; // trava contra laço infinito se a versão parar de subir

function argumentos(argv) {
  const opts = {
    cnpj: process.env.FOCUS_NFE_CNPJ || "",
    desdeVersao: null,
    incremental: false,
    pendentes: false,
    pendentesCiencia: false,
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
    else if (arg === "--desde-versao") opts.desdeVersao = proximo();
    else if (arg === "--saida") opts.saida = proximo();
    else if (arg === "--incremental") opts.incremental = true;
    else if (arg === "--pendentes") opts.pendentes = true;
    else if (arg === "--pendentes-ciencia") opts.pendentesCiencia = true;
    else if (arg === "--homologacao") opts.ambiente = "homologacao";
    else if (arg === "--ajuda" || arg === "-h") opts.ajuda = true;
    else throw new Error(`opção desconhecida: ${arg}`);
  }

  return opts;
}

const AJUDA = `
uso: FOCUS_NFE_TOKEN=... node scripts/buscar-nfes.mjs --cnpj CNPJ [opções]

  --cnpj CNPJ          CNPJ da empresa recebedora (ou env FOCUS_NFE_CNPJ)
  --incremental        continua da versão já gravada em --saida
  --desde-versao N     busca só o que tiver versão maior que N
  --pendentes          só as notas sem manifestação final
  --pendentes-ciencia  só as notas sem ciência registrada
  --homologacao        usa o ambiente de homologação
  --saida CAMINHO      destino (padrão dados/nfes-recebidas.json)
`.trim();

function valida(opts) {
  if (!process.env.FOCUS_NFE_TOKEN) {
    throw new Error("falta a variável de ambiente FOCUS_NFE_TOKEN");
  }
  const cnpj = opts.cnpj.replace(/\D/g, "");
  if (cnpj.length !== 14) {
    throw new Error("--cnpj precisa ter 14 dígitos");
  }
  if (opts.desdeVersao !== null && !/^\d+$/.test(opts.desdeVersao)) {
    throw new Error("--desde-versao precisa ser um número inteiro");
  }
  return cnpj;
}

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// A versão pode vir como número ou string, dependendo do campo/cabeçalho.
function versaoDe(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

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

  const texto = await resposta.text();

  if (!resposta.ok) {
    // Erro da API vem como {"codigo","mensagem"}; o 401 vem em HTML puro.
    let detalhe = texto.slice(0, 400);
    try {
      const erro = JSON.parse(texto);
      if (erro?.mensagem) detalhe = `${erro.mensagem} (${erro.codigo})`;
    } catch { /* corpo não-JSON: fica o texto cru */ }

    if (resposta.status === 401 || resposta.status === 403) {
      throw new Error(
        `HTTP ${resposta.status}: ${detalhe}\n` +
        "Confira FOCUS_NFE_TOKEN, se o token é do ambiente certo (--homologacao usa outro) " +
        "e se o CNPJ está habilitado nele."
      );
    }
    throw new Error(`HTTP ${resposta.status}: ${detalhe}`);
  }

  let corpo;
  try {
    corpo = JSON.parse(texto);
  } catch {
    throw new Error(`resposta não é JSON: ${texto.slice(0, 200)}`);
  }

  return {
    corpo,
    maxVersao: versaoDe(resposta.headers.get("x-max-version")),
    total: versaoDe(resposta.headers.get("x-total-count"))
  };
}

function chaveDe(nota) {
  return String(nota?.chave_nfe || "");
}

// Uma nota pode voltar de novo com versão maior (carta de correção, cancelamento).
// A cópia mais nova manda.
function mescla(notas) {
  const porChave = new Map();
  const semChave = [];

  for (const nota of notas) {
    const chave = chaveDe(nota);
    if (!chave) {
      semChave.push(nota);
      continue;
    }
    const anterior = porChave.get(chave);
    if (!anterior || (versaoDe(nota.versao) ?? 0) >= (versaoDe(anterior.versao) ?? 0)) {
      porChave.set(chave, nota);
    }
  }

  return [...porChave.values(), ...semChave];
}

function leAnterior(caminho) {
  try {
    const dados = JSON.parse(readFileSync(caminho, "utf8"));
    return {
      notas: Array.isArray(dados?.notas) ? dados.notas : [],
      versao: versaoDe(dados?.versao_maxima)
    };
  } catch {
    return { notas: [], versao: null };
  }
}

async function buscaTudo(opts, cnpj, desde) {
  // FOCUS_NFE_HOST existe pra apontar o script a um servidor de teste sem
  // tocar no código; sem ele, vale o ambiente escolhido.
  const base = process.env.FOCUS_NFE_HOST || HOSTS[opts.ambiente];
  const auth = "Basic " + Buffer.from(`${process.env.FOCUS_NFE_TOKEN}:`).toString("base64");

  const notas = [];
  let versao = desde;
  let total = null;

  for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
    const url = new URL("/v2/nfes_recebidas", base);
    url.searchParams.set("cnpj", cnpj);
    if (versao !== null) url.searchParams.set("versao", String(versao));
    if (opts.pendentes) url.searchParams.set("pendente", "1");
    if (opts.pendentesCiencia) url.searchParams.set("pendente_ciencia", "1");

    const { corpo, maxVersao, total: totalHeader } = await buscaPagina(url, auth);
    if (total === null && totalHeader !== null) total = totalHeader;

    if (!Array.isArray(corpo)) {
      throw new Error(`formato inesperado: ${JSON.stringify(corpo).slice(0, 300)}`);
    }
    if (corpo.length === 0) break;

    notas.push(...corpo);
    console.error(
      `  página ${pagina + 1}: ${corpo.length} nota(s)` +
      (total !== null ? ` — ${notas.length}/${total}` : "")
    );

    if (corpo.length < PAGINA) break;

    // Sem X-Max-Version não há como pedir o lote seguinte: a próxima chamada
    // repetiria esta página. Melhor parar avisando que continuar em círculo.
    const proxima = maxVersao ?? Math.max(...corpo.map((n) => versaoDe(n.versao) ?? 0));
    if (!Number.isFinite(proxima) || (versao !== null && proxima <= versao)) {
      console.error("  aviso: a versão parou de avançar; interrompendo a paginação");
      break;
    }
    versao = proxima;
  }

  return { notas, total, versao };
}

async function principal() {
  const opts = argumentos(process.argv.slice(2));
  if (opts.ajuda) {
    console.log(AJUDA);
    return;
  }

  const cnpj = valida(opts);

  const anterior = opts.incremental ? leAnterior(opts.saida) : { notas: [], versao: null };
  const desde = opts.desdeVersao !== null ? Number(opts.desdeVersao) : anterior.versao;

  if (opts.incremental) {
    console.error(
      anterior.notas.length
        ? `Continuando de ${opts.saida}: ${anterior.notas.length} nota(s), versão ${anterior.versao ?? "—"}`
        : `${opts.saida} não tem nota gravada; buscando tudo`
    );
  }

  console.error(`Buscando NF-e recebidas por ${cnpj} (${opts.ambiente})…`);
  const { notas: novas, total, versao } = await buscaTudo(opts, cnpj, desde ?? null);

  const notas = mescla([...anterior.notas, ...novas]);
  const versaoMaxima = notas.reduce(
    (max, n) => Math.max(max, versaoDe(n.versao) ?? 0),
    versao ?? 0
  );

  const saida = {
    gerado_em: new Date().toISOString(),
    ambiente: opts.ambiente,
    cnpj,
    versao_maxima: versaoMaxima || null,
    total_informado: total,
    filtro: {
      pendentes: opts.pendentes || null,
      pendentes_ciencia: opts.pendentesCiencia || null
    },
    notas
  };

  mkdirSync(dirname(opts.saida), { recursive: true });
  writeFileSync(opts.saida, JSON.stringify(saida, null, 2) + "\n");

  const recem = notas.length - anterior.notas.length;
  console.error(
    `${novas.length} recebida(s) da API; ${notas.length} nota(s) em ${opts.saida}` +
    (opts.incremental ? ` (${recem >= 0 ? "+" : ""}${recem})` : "") +
    `; versão máxima ${versaoMaxima || "—"}`
  );
}

principal().catch((erro) => {
  console.error(`erro: ${erro.message}`);
  console.error(`\n${AJUDA}`);
  process.exitCode = 1;
});
