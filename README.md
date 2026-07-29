# Tarefas

Gerenciador de tarefas mobile-first. Uma página, sem dependências, sem build.
Estado guardado no `localStorage` do próprio navegador.

Adicionar, concluir, filtrar (todas / abertas / feitas), remover e limpar as
concluídas.

## NF-e recebidas

`nfes-recebidas.html` lista as NF-e que a empresa recebeu, vindas da
[API da Focus NFe][focus]. Busca por emitente, CNPJ, número ou chave; filtro por
manifestação do destinatário; ordenação por data ou valor; total do que está em
tela; e o detalhe de cada nota (chave, IE, natureza, situação, protocolo)
abrindo a linha.

Quem fala com a Focus é o script, não a página:

    FOCUS_NFE_TOKEN=seu_token node scripts/buscar-nfes.mjs --cnpj 00000000000000

Isso grava `dados/nfes-recebidas.json`, que a interface lê. Aceita `--de` e
`--ate` (`AAAA-MM-DD`), `--completa` para pedir a nota inteira em vez do resumo,
`--homologacao` e `--saida`. `--ajuda` lista tudo. O script pagina sozinho até
acabarem as notas.

Sem esse arquivo a página abre vazia explicando o comando — ela não inventa nota
nenhuma.

[focus]: https://doc.focusnfe.com.br/reference/consultar_nfes_recebidas

## Testar

**No celular** — publicado como Artifact, uma URL HTTPS que abre no navegador do
telefone:

    node scripts/to-artifact.mjs      # gera build/artifact.html

Depois é publicar `build/artifact.html` pela ferramenta Artifact. A URL atual:
<https://claude.ai/code/artifact/d02b996c-69ba-451a-9564-14b29c83a887> (privada
na conta de quem publicou).

O script aceita outra entrada e outra saída:

    node scripts/to-artifact.mjs nfes-recebidas.html build/nfes.html

Só que a página de NF-e busca o JSON por caminho relativo, e a CSP do Artifact
barra isso — publicada, ela abre no estado vazio. Pra ver as notas de verdade,
sirva local.

**Local** — sirva por HTTP em vez de dar duplo clique. Em `file://` o
`localStorage` é bloqueado (nada persiste nas tarefas) e o `fetch` do JSON
também (nenhuma nota aparece).

    python3 -m http.server 8000       # depois http://localhost:8000

**Deploy** — é um arquivo estático; qualquer host serve (GitHub Pages, Vercel,
Netlify) sem configuração.

> Rodando numa sessão remota do Claude Code, `localhost` responde dentro do
> container mas não é exposto pra internet — o celular não alcança essa porta.
> Daí o Artifact.

## Estrutura

    index.html                    tarefas: markup + estilo + script
    nfes-recebidas.html           NF-e recebidas: só leitura, consome o JSON
    scripts/buscar-nfes.mjs       chama a Focus NFe e grava dados/*.json
    scripts/to-artifact.mjs       deriva o fragmento que o Artifact publica
    dados/                        saída do buscar-nfes (fora do git)

`dados/` está no `.gitignore`: são notas fiscais reais da empresa, não entram no
repositório. O token também não — mora só na variável de ambiente, e a interface
nunca o vê, porque quem autentica na Focus é o script.

O `index.html` é a fonte única. A ferramenta Artifact injeta o próprio
`<!doctype>/<html>/<head>/<body>` em volta do que recebe, então o conteúdo
publicado não pode trazer esse esqueleto — mas o `index.html` precisa dele pra
abrir no navegador e pra funcionar em deploy. O script tira o esqueleto na hora
de publicar, o que evita manter duas cópias que divergem.

## Coisas que não são óbvias

**Os nomes de campo da Focus vêm por apelido.** A listagem de recebidas devolve
o resumo da nota, e os nomes mudam entre o resumo e a nota completa
(`--completa`). Em vez de fixar um nome só, `normalizar()` tenta uma lista por
campo — `chave_nfe`, `chave`, `chave_acesso` — e fica com o primeiro preenchido.
Se aparecer um nome novo, é uma string a mais na lista, não um refactor. Confira
os nomes atuais na [documentação][focus] antes de mexer.

**O script pagina por `offset` e desduplica por chave.** Se a API ignorar o
`offset` e devolver a mesma página de novo, o laço para na primeira página que
não traz chave nova — é o que impede rodar até o teto de 200 páginas à toa.

**`<meta name="viewport">` tem que estar lá.** O esqueleto do Artifact não
injeta essa meta. Sem ela o celular renderiza num viewport virtual de 980px e dá
zoom out em tudo. O script preserva a meta de propósito.

**Sem CDN.** A CSP do Artifact bloqueia qualquer host externo — script,
stylesheet, fonte, imagem. Por isso a tipografia usa as fontes do sistema em vez
de webfont: um `@font-face` remoto falharia silencioso e cairia numa fonte
qualquer.
