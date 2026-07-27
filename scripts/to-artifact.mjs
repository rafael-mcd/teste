// Deriva o fragmento que a ferramenta Artifact publica a partir do index.html.
//
// O Artifact injeta o próprio <!doctype>/<html>/<head>/<body> em volta do
// arquivo, então o conteúdo publicado não pode trazer esse esqueleto. Mas o
// index.html precisa dele pra abrir direto no navegador e pra funcionar em
// deploy estático. Este script mantém o index.html como fonte única em vez de
// duas cópias que divergem.
//
//   node scripts/to-artifact.mjs   ->  build/artifact.html
//
// Nota: <meta name="viewport"> é preservada de propósito. O esqueleto do
// Artifact não injeta essa meta, e sem ela o celular renderiza num viewport
// virtual de 980px e dá zoom out.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const src = readFileSync("index.html", "utf8");

const pick = (tag) => {
  const m = src.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*)</${tag}>`, "i"));
  if (!m) throw new Error(`index.html não tem <${tag}>`);
  return m[1];
};

// charset vem do esqueleto do Artifact; manter uma segunda é redundante.
const head = pick("head").replace(/^\s*<meta\s+charset[^>]*>\s*$/gim, "");

mkdirSync("build", { recursive: true });
writeFileSync("build/artifact.html", `${head.trim()}\n\n${pick("body").trim()}\n`);

console.log("build/artifact.html escrito");
