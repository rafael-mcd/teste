# Tarefas

Gerenciador de tarefas mobile-first. Uma página, sem dependências, sem build.
Estado guardado no `localStorage` do próprio navegador.

Adicionar, concluir, filtrar (todas / abertas / feitas), remover e limpar as
concluídas.

## Testar

**No celular** — publicado como Artifact, uma URL HTTPS que abre no navegador do
telefone:

    node scripts/to-artifact.mjs      # gera build/artifact.html

Depois é publicar `build/artifact.html` pela ferramenta Artifact. A URL atual:
<https://claude.ai/code/artifact/d02b996c-69ba-451a-9564-14b29c83a887> (privada
na conta de quem publicou).

**Local** — `index.html` abre sozinho, mas sirva por HTTP em vez de dar duplo
clique: `localStorage` é bloqueado em `file://` e nada vai persistir.

    python3 -m http.server 8000       # depois http://localhost:8000

**Deploy** — é um arquivo estático; qualquer host serve (GitHub Pages, Vercel,
Netlify) sem configuração.

> Rodando numa sessão remota do Claude Code, `localhost` responde dentro do
> container mas não é exposto pra internet — o celular não alcança essa porta.
> Daí o Artifact.

## Estrutura

    index.html                 o app inteiro: markup + estilo + script
    scripts/to-artifact.mjs    deriva o fragmento que o Artifact publica

O `index.html` é a fonte única. A ferramenta Artifact injeta o próprio
`<!doctype>/<html>/<head>/<body>` em volta do que recebe, então o conteúdo
publicado não pode trazer esse esqueleto — mas o `index.html` precisa dele pra
abrir no navegador e pra funcionar em deploy. O script tira o esqueleto na hora
de publicar, o que evita manter duas cópias que divergem.

## Duas coisas que não são óbvias

**`<meta name="viewport">` tem que estar lá.** O esqueleto do Artifact não
injeta essa meta. Sem ela o celular renderiza num viewport virtual de 980px e dá
zoom out em tudo. O script preserva a meta de propósito.

**Sem CDN.** A CSP do Artifact bloqueia qualquer host externo — script,
stylesheet, fonte, imagem. Por isso a tipografia usa as fontes do sistema em vez
de webfont: um `@font-face` remoto falharia silencioso e cairia numa fonte
qualquer.
