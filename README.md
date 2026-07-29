# Tarefas

Gerenciador de tarefas mobile-first. Uma página, sem dependências, sem build.
Estado guardado no `localStorage` do próprio navegador.

Adicionar, concluir, filtrar (todas / abertas / feitas), remover e limpar as
concluídas.

## NF-e recebidas

`nfes-recebidas.html` lista as NF-e que a empresa recebeu, vindas da
[API da Focus NFe][focus]. Busca por emitente, CNPJ, número ou chave; filtro por
manifestação do destinatário; ordenação por data ou valor; total do que está em
tela; e o detalhe de cada nota abrindo a linha — inclusive carta de correção e
justificativa de cancelamento, que é o que costuma explicar uma nota estranha.

Quem fala com a Focus é o script, não a página:

    FOCUS_NFE_TOKEN=seu_token node scripts/buscar-nfes.mjs --cnpj 00000000000000

Isso grava `dados/nfes-recebidas.json`, que a interface lê. Sem esse arquivo a
página abre vazia explicando o comando — ela não inventa nota nenhuma.

Nas execuções seguintes, `--incremental` traz só o que mudou:

    node scripts/buscar-nfes.mjs --cnpj 00000000000000 --incremental

Ainda dá pra recortar com `--pendentes` (sem manifestação final) e
`--pendentes-ciencia` (sem ciência registrada), trocar de ambiente com
`--homologacao` e de destino com `--saida`. `--ajuda` lista tudo.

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

**A paginação é por `versao`, não por offset.** A Focus devolve no máximo 100
notas por chamada e não tem `offset`. Cada nota carrega uma `versao` única por
CNPJ, que sobe toda vez que a nota muda — carta de correção, cancelamento — e a
resposta traz o maior valor do lote no cabeçalho `X-Max-Version`. Pedir de novo
com `?versao=<esse valor>` devolve o lote seguinte, porque o filtro é
estritamente maior. É o mesmo mecanismo do `--incremental`: guardada a versão
máxima em `versao_maxima`, a execução seguinte só traz o que mudou desde então.

**Por isso o merge é por chave, ficando com a versão maior.** Uma nota já
conhecida volta quando é alterada; a cópia nova substitui a antiga em vez de
duplicar. O que o incremental *não* alcança é nota cuja versão seja menor que a
`versao_maxima` gravada — se o arquivo local ficar inconsistente, é rodar sem o
`--incremental`.

**Número e série saem da chave de acesso.** O resumo não traz nenhum dos dois, e
são justamente como a nota é chamada no papel. `daChave()` fatia os 44 dígitos
(`cUF` `AAMM` `CNPJ` `modelo` `série` `número` `tpEmis` `cNF` `DV`) e tira de lá
número, série e a UF do emitente.

**Os nomes de campo são lidos por apelido.** O CNPJ do emitente vem em
`documento_emitente` — pode ser CPF também — e o tipo em `tipo_nfe`. Em vez de
fixar um nome só, `normalizar()` tenta uma lista por campo e fica com o primeiro
preenchido, então um nome novo é uma string a mais, não um refactor.

**`<meta name="viewport">` tem que estar lá.** O esqueleto do Artifact não
injeta essa meta. Sem ela o celular renderiza num viewport virtual de 980px e dá
zoom out em tudo. O script preserva a meta de propósito.

**Sem CDN.** A CSP do Artifact bloqueia qualquer host externo — script,
stylesheet, fonte, imagem. Por isso a tipografia usa as fontes do sistema em vez
de webfont: um `@font-face` remoto falharia silencioso e cairia numa fonte
qualquer.
