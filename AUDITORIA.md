# Auditoria do Youtubris 2.1

Base: `main` em `b056d7a` (2.1, enviada à AMO em 29/12/2026). Nenhum código foi alterado.

## Situação na 2.2

As seções abaixo descrevem a 2.1 e os números de linha são dela. Na 2.2:

| Achado | Situação |
|---|---|
| 1, 2, 3, 4, 7, 9 a 15, 17 | Corrigidos |
| 5 | Parcial: os workflows só publicam pela `main`. **Falta no GitHub:** exigir PR e o check `check` na `main`, e mover as chaves da AMO para o *environment* `amo`, restrito à `main` |
| 6 | Corrigido de outra forma. Uma chave por vídeo levaria 13,5 s para converter 50 mil vídeos; em 64 fatias são 73 ms, e cada vídeo custa 6 ms |
| 8 | Textos corrigidos. Criar uma regra nova exige ver a página inicial com login |
| 16 | Sem correção disponível no `web-ext`; o Dependabot foi configurado para avisar |
| N1 | Contornado: sem o aviso do YouTube, o vídeo é gravado 3 s depois do clique |
| N6 | Resolvido: o botão não perde mais o foco |
| N2 a N5 | Continuam dependendo de teste com login |

## O que o app é

Extensão para Firefox (Manifest V3, só desktop, mínimo 142), em JavaScript e CSS puros, sem dependências no pacote e sem servidor.

| Parte | Arquivo | Função |
|---|---|---|
| Frontend no YouTube | `styles.css` | Esconde Shorts, anúncios, prévias e banners; força 3 miniaturas por linha |
| | `content.js` | Registra vídeos abertos, marca o chip "Shorts", pausa prévias |
| | `guide.js` | Botão de check ao lado de **Inscrições**; visita os canais pela API interna do YouTube |
| "Backend" | `history.js` | Script de fundo; único que grava dados e confere a autorização |
| "Banco" | `storage.local` | Uma chave, `watched`: `{ idDoVídeo: { title } }` |
| Opções | `options.html`, `options.js` | Contagem, importação e autorização |
| Publicação | `.github/workflows/` | Testes; envio à AMO quando `manifest.json` muda na `main` |

## Como foi verificado

- Leitura integral do código, dos testes, dos workflows e dos textos da loja.
- Firefox 162 com o pacote 2.1 e Chromium com os mesmos scripts, em páginas públicas do YouTube, **sem login**. Nenhuma marcação de canal foi enviada: o menu com inscrições é simulado. Nada foi enviado à AMO.
- Telas em 390×844 (celular), 820×1180 (tablet) e 1440×900 (computador).
- As imagens e alguns domínios do Google são bloqueados neste ambiente, então as miniaturas aparecem vazias.

**Confirmado** quer dizer reproduzido em navegador ou em teste, ou visível diretamente no arquivo ou na configuração citada. O restante está em "Não confirmado".

## Resumo

| Severidade | Quantidade |
|---|---|
| Alta | 1 |
| Média | 7 |
| Baixa | 9 |
| Não confirmado | 6 |

Segredos ou chaves: **nenhum encontrado** nos arquivos nem no histórico do Git, buscando os formatos comuns de chave. Os workflows usam `secrets.*` corretamente.

---

## Alta

### 1. O histórico de vídeos não tem cópia de segurança e pode ser apagado
- **Onde:** `options.html:14-19` (só há importar), `manifest.json:21-23` (só a permissão `storage`), `history.js:16`
- **Impacto:** guardar o histórico é uma das duas funções centrais do app, e não há como exportá-lo. Desinstalar a extensão ou perder o perfil apaga tudo o que veio do ImprovedTube e o que foi gravado depois. Sem a permissão `unlimitedStorage`, o Firefox também trata esses dados como descartáveis quando falta disco. Também não há como limpar o histórico ou remover um vídeo.
- **Confirmação:** a página não tem exportação. O código do Firefox 162 (`ExtensionStorageIDB.sys.mjs:601-604`) só torna o armazenamento persistente com `unlimitedStorage`. A [MDN](https://developer.mozilla.org/en-US/Add-ons/WebExtensions/API/storage/local) documenta a remoção ao desinstalar. O descarte por falta de disco não foi reproduzido.
- **Correção:** botão "Exportar vídeos vistos…" que gere `{ "watched": … }`, o mesmo formato que a importação aceita; botão "Limpar histórico…" com confirmação; e `unlimitedStorage` no manifesto. Antes de publicar, conferir se essa permissão gera aviso ao usuário.

## Média

### 2. Vídeos abertos por link `/live/…` não entram no histórico
- **Onde:** `content.js:12-15`
- **Impacto:** links compartilhados de transmissões usam `/live/ID`. O YouTube mostra a página de reprodução sem trocar o endereço, e o código só aceita `/watch`. O README promete registrar "cada vídeo aberto em uma página de reprodução".
- **Confirmação:** `/live/jfKfPfyJRdk` abriu com o player no Firefox e no Chromium; o endereço continuou `/live/…` e nada foi gravado.
- **Correção:** aceitar também `/live/<11 caracteres>` em `currentVideoId()`, com teste.

### 3. Em janela estreita, as miniaturas ficam com 57 px
- **Onde:** `styles.css:73-78`
- **Impacto:** as 3 colunas valem para qualquer largura. Com o navegador dividido na tela ou com zoom alto, títulos viram "Stea lth…" e a lista fica ilegível.
- **Confirmação**, na aba Vídeos de um canal:

  | Largura | Sem a extensão | Com a extensão |
  |---|---|---|
  | 390 px | 1 coluna de 202 px | 3 colunas de **57 px** |
  | 820 px | 2 colunas de 311 px | 3 colunas de 202 px |
  | 1440 px | 3 colunas de 347 px | 3 colunas de 347 px |

- **Correção:** aplicar a regra só dentro de `@media (min-width: 800px)`. Abaixo disso o YouTube escolhe. O valor exato de corte é decisão sua.

### 4. Abrir um canal cujo endereço começa com "tv" desliga a extensão na aba
- **Onde:** `manifest.json:34`, exclusão `https://www.youtube.com/tv*`
- **Impacto:** a exclusão mira o YouTube para TV (`/tv`), mas também pega `/tvglobo`, `/tvbrasil` e outros. Como o YouTube não recarrega entre páginas, a extensão continua desligada depois, até recarregar: Shorts voltam, prévias tocam e nada é gravado.
- **Confirmação:** no Firefox, `/tvglobo` abriu sem a extensão, e ela continuou inativa ao clicar para ir à página inicial.
- **Correção:** trocar por `https://www.youtube.com/tv`, `https://www.youtube.com/tv?*` e `https://www.youtube.com/tv/*`, e verificar as três formas no Firefox.

### 5. Código fora da `main` pode ser publicado na loja
- **Onde:** `.github/workflows/amo.yml:6-10` e `:30-33`
- **Impacto:** `workflow_dispatch` pode ser disparado a partir de qualquer branch, com as chaves da AMO, sem PR. A `main` também não tem proteção: um push direto que mude o manifesto publica. Só quem tem escrita no repositório consegue, mas basta um engano ou uma conta comprometida para chegar a todos os usuários.
- **Confirmação:** não há filtro de branch no workflow; a API do GitHub informa `main` sem proteção e nenhuma regra ativa. O disparo não foi testado, porque publicaria.
- **Correção:** `if: github.ref == 'refs/heads/main'` no job, exigir PR e o check `check` na `main`, e guardar as chaves em um *environment* do GitHub restrito à `main`. O filtro no arquivo sozinho não basta, porque outra branch pode removê-lo. Aplicar o mesmo a `amo-icone.yml:5-9`.

### 6. Cada vídeo novo regrava o histórico inteiro
- **Onde:** `history.js:8` e `:16`; `options.js:7-19` relê tudo a cada mudança
- **Impacto:** o custo cresce com o histórico e se repete quando o título chega depois. Com poucos milhares de vídeos não se nota; com um histórico grande gasta processador e disco em cada vídeo.
- **Confirmação:** Firefox 162 com 50 mil vídeos: mediana de **397 ms** por gravação, contra **1 ms** gravando uma chave por vídeo.
- **Correção:** uma chave por vídeo (`v:<id>`) e migração única do mapa antigo, que só remova `watched` depois de conferir a contagem. Fazer **depois** da exportação do achado 1.

### 7. Vídeos podem ficar sem título ou com o título do vídeo anterior
- **Onde:** `content.js:38-45`, `history.js:12`
- **Impacto:** três falhas ligadas:
  1. sair em menos de 3 s, enquanto o título não trocou, deixa o registro como "YouTube";
  2. após 5 tentativas (15 s), grava o título atual mesmo que ainda seja o do vídeo anterior;
  3. importar um arquivo com o título certo não corrige um registro "YouTube".
- **Confirmação:** reproduzidas executando os scripts com um navegador simulado. A frequência no uso real não foi medida.
- **Correção:** na última tentativa, gravar só se `ready()`; ao sair do vídeo (`yt-navigate-start`), gravar o título se ele já tiver trocado; na importação, permitir substituir quando o título salvo for "YouTube".

### 8. A 2.1 promete esconder "jogos ao vivo", mas a regra saiu
- **Onde:** `README.md:8`, `loja/ficha.md:21`, `loja/amo.json:10`; regras em `styles.css:38-43`
- **Impacto:** a regra baseada no texto "live game" foi removida na auditoria anterior porque escondia seções com vídeos comuns que tivessem essas palavras no título. Os textos não acompanharam. Uma prateleira de jogos ao vivo que não seja também de gaming voltaria a aparecer.
- **Confirmação:** textos e regras conferidos. Não dá para dizer se a prateleira aparece hoje: a página inicial sem login vem vazia.
- **Correção:** com uma conta logada, identificar a prateleira e criar uma regra por estrutura, não por título. Se ela não existir mais, tirar "jogos ao vivo" dos textos.

## Baixa

### 9. Um link de Short em um post esconde a prateleira de posts inteira
- **Onde:** `styles.css:11-12`; `:21` esconde o post individual
- **Impacto:** a exceção para posts existe na linha 17, mas não nestas. Um post com link de Short esconde os demais da prateleira.
- **Confirmação:** reproduzido com HTML equivalente ao da página inicial; não visto em página real.
- **Correção:** acrescentar `ytd-post-renderer` e `ytd-backstage-post-thread-renderer` às exceções das três regras.

### 10. Em listas longas, a marcação para e não diz o que fazer
- **Onde:** `guide.js:5`, `:169-170`, `:190-191`
- **Impacto:** os canais são visitados um a um e o lote para em 2 minutos. Aparece "Sem confirmação para X de Y canais", que parece erro; clicar de novo continuaria de onde parou.
- **Confirmação:** coberto pelo teste de tempo esgotado. O tempo por canal com conta real não foi medido.
- **Correção:** se o prazo acabou, mostrar "Faltam X canais. Clique de novo para continuar.". Só avaliar visitas paralelas se o tempo real for um problema, por causa do limite de requisições do YouTube.

### 11. O botão de check pode ficar solto no menu
- **Onde:** `guide.js:215-219`
- **Impacto:** se o YouTube retirar o cabeçalho de dentro do nosso contêiner, o primeiro filho restante é o próprio botão, que é devolvido ao menu sem estilo, ao lado de um segundo check.
- **Confirmação:** só com a retirada forçada do cabeçalho (1 botão solto). Em 5 trocas reais dos dados do menu, inclusive reordenando e voltando ao menu deslogado, não ocorreu.
- **Correção:** devolver o primeiro filho só se ele não for o botão; caso contrário, remover o contêiner.

### 12. Não dá para revogar a autorização na página de opções
- **Onde:** `options.js:72-75`
- **Impacto:** depois de autorizar, o botão some. A página não oferece desfazer nem explica onde fazer isso.
- **Confirmação:** no Firefox, após autorizar só resta "Importar vídeos vistos…".
- **Correção:** trocar por "Revogar autorização", com `browser.permissions.remove(GUIDE_DATA)`.

### 13. Qualquer arquivo novo na raiz vai para o pacote da loja
- **Onde:** `web-ext-config.mjs:2`
- **Impacto:** a lista só exclui nomes conhecidos. **Este `AUDITORIA.md` seria publicado na próxima versão** se entrar na `main`.
- **Confirmação:** um build em cópia incluiu o arquivo.
- **Correção:** acrescentar `*.md` à lista (o README também não é usado pela extensão) e conferir no CI a lista exata de arquivos do pacote.

### 14. As partes que mais quebram não têm teste
- **Onde:** `test/extension.test.cjs` (não carrega `styles.css` nem cobre `addGuideButton`, `guide.js:210-251`)
- **Impacto:** os 14 testes passam mesmo com o CSS quebrado. O check invisível no tema escuro e a prateleira que escondia 9 vídeos na NASA eram defeitos de CSS e passaram pelos testes.
- **Correção:** um teste em navegador com páginas HTML pequenas guardadas no repositório: prateleira mista, post com link de Short, menu com inscrições, temas claro e escuro, e larguras de 390 e 1440 px.

### 15. O CI roda duas vezes em cada PR
- **Onde:** `.github/workflows/check.yml:3-5`
- **Impacto:** push e PR executam o mesmo trabalho no mesmo commit, dobrando a espera e o consumo.
- **Confirmação:** 5 commits recentes têm as duas execuções.
- **Correção:** limitar `push` a `branches: [main]`.

### 16. Alertas de segurança nas ferramentas de desenvolvimento
- **Onde:** `package.json:10`, `package-lock.json`; instaladas em `amo.yml:26`
- **Impacto:** 13 alertas (10 altos, 3 moderados), todos na cadeia do `web-ext`. **Nenhum vai no pacote**; `npm audit --omit=dev` dá zero. O risco se limita ao CI, onde a ferramenta também usa as chaves da AMO.
- **Confirmação:** a versão mais nova, 10.10.0, tem os mesmos 13.
- **Correção:** ligar o Dependabot, hoje desligado, e atualizar quando houver correção. Não usar `npm audit fix --force`.

### 17. Conteúdo repetido e textos vencidos
- **Onde e correção:**
  - `loja/amo.json:26-27`: a licença AGPL inteira duas vezes, além de `LICENSE`. São quase todos os 72 KB do arquivo. Gerar a partir de `LICENSE`, ou usar o identificador da licença se a AMO oferecer (não verificado).
  - `options.js:51` repete a validação que `history.js:35-37` já faz. Deixar em `history.js`, que devolveria também o número de ignorados. Isso evita que as duas regras divirjam.
  - `loja/ficha.md:10`: ainda tem "(repositório, se criar)" e "(seu e-mail)".
  - `loja/ficha.md:34`: diz ao revisor que as prévias são silenciadas; hoje também são pausadas.
- **Impacto:** manutenção, e informação desatualizada para o revisor da Mozilla.

---

## Não confirmado

| # | Suspeita | Onde | O que falta |
|---|---|---|---|
| N1 | **Vídeos abertos clicando dentro do YouTube podem não ser gravados.** A gravação depende só do evento `yt-navigate-finish`, que não chegou nos testes, com ou sem a extensão. O YouTube esperava um script de `www.google.com`, bloqueado aqui, então a causa provável é o ambiente. Se ocorrer no uso real, passa a ser **Alta** | `content.js:54` | Abrir um vídeo inédito por clique e ver se a contagem nas opções sobe |
| N2 | As bolinhas podem voltar depois de recarregar, se o YouTube não contar a visita feita pela API | `guide.js:169-183` | Marcar com conta real e recarregar |
| N3 | Seletores possivelmente mortos: `.mouseover-play`, `.mouseover-img`, `#preview > ytd-video-preview`, `#player-controls.ytd-video-preview`, `ytd-compact-video-renderer`, `ytd-grid-video-renderer`, `yt-mealbar-promo-renderer`. Não apareceram em 12 páginas públicas | `styles.css:23-24`, `:50-56`, `:60` | Conferir página inicial e inscrições logado antes de remover |
| N4 | Bloquear `mouseenter` pode impedir dicas de texto na busca e em listas. O teste não mostrou dica nem sem a extensão | `content.js:85-89` | Comparar no Firefox com e sem a extensão |
| N5 | Silenciar a prévia pode alterar o volume salvo do player | `content.js:110-124` | Prévias não tocam sem login aqui |
| N6 | Desativar o botão durante a marcação pode tirar o foco de quem usa teclado | `guide.js:153` | Testar com teclado e leitor de tela |

## Verificado e sem problema

- **Segurança:** permissões mínimas; sem código remoto, `innerHTML` ou `eval`. Mensagens conferem remetente, página e formato. A marcação exige clique real e autorização, e envia a sessão só ao próprio YouTube, sem seguir redirecionamentos.
- **Privacidade:** janelas privativas não são gravadas; o histórico nunca sai do navegador.
- **Dados:** gravações em fila, sem perda entre abas; a importação ignora entradas inválidas.
- **Desempenho na página:** os observadores somaram de 24 a 84 ms ao carregar e rolar páginas de 8 a 24 mil elementos; pior chamada, 11 ms.
- **Interface:** check e mensagens legíveis nos temas claro e escuro. O menu funciona nos três tamanhos, com o botão de 32 px alinhado às bolinhas.
- **Página de opções:** sem corte ou rolagem lateral nos três tamanhos, nos dois temas.

## Celular e tablet

A extensão **não funciona em celular ou tablet**: o manifesto não declara suporte a Android, e o YouTube redireciona esses aparelhos para `m.youtube.com`, que ela não cobre (redirecionamento confirmado). Não é defeito, porque o projeto só promete desktop. As telas de 390 e 820 px representam janelas estreitas no computador. Oferecer suporte móvel seria outro projeto, com outro CSS.

## Plano de correção

Cada lote cabe em um PR pequeno. Para publicar, aumente a versão só no último PR que entrar na loja, porque mudar o `manifest.json` na `main` publica.

| Lote | Conteúdo | Achados | Como validar |
|---|---|---|---|
| 0 | Teste de 5 minutos com sua conta, sem código | N1, N2, 8 | Contagem sobe ao clicar em um vídeo; bolinhas não voltam; ver se há jogos ao vivo |
| 1 | Exportar, limpar e proteger o histórico | 1 | Exportar, limpar, importar: mesma contagem |
| 2 | Gravar todos os vídeos com o título certo | 2, 4, 7 (e N1, se confirmar) | `/live/`, `/tvglobo` e navegação rápida no Firefox |
| 3 | Janela estreita e posts | 3, 8, 9 | Telas em 390, 820 e 1440 px |
| 4 | Publicação segura e pacote limpo | 5, 13, 15 | Lista de arquivos do pacote; regras ativas na `main` |
| 5 | Botão de marcar canais | 10, 11, 12 | Testes e Firefox |
| 6 | Uma chave por vídeo | 6 | Migrar cópia com 50 mil vídeos e comparar. **Exige o lote 1** |
| 7 | Testes de CSS e limpeza | 14, 16, 17, N3 | CI |

O lote 4 altera o `web-ext-config.mjs` e deve entrar antes ou junto deste arquivo na `main`.

## O que ficou sem analisar

- Tudo o que exige login: página inicial e inscrições reais, marcação real, histórico do YouTube, prévias tocando, várias contas.
- Navegação por clique até um vídeo, bloqueada aqui (N1).
- Aparência com as imagens carregadas.
- Página da extensão na AMO e resultado da revisão da Mozilla: o site é bloqueado aqui.
- Permissões padrão do Actions, *environments* e lista de colaboradores: a API não permitiu consultar.
- Leitores de tela, Firefox 142 (o mínimo declarado; testei no 162), macOS e Windows.
- YouTube em outros idiomas: o chip e a aba são achados pela palavra "Shorts" (`content.js:65`, `styles.css:31-33`).
