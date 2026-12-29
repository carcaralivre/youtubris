# Youtubris — ficha para addons.mozilla.org

**Atenção (marca):** o nome brinca com "YouTube". A política de marcas da Mozilla aceita uso descritivo, mas um revisor pode pedir outro nome. Reservas: "Tubris", "Lustra-Tube". Decida só se pedirem.

- Nome: **Youtubris** (livre na AMO)
- Resumo (≤ 250): Limpa o YouTube e guarda quais vídeos você já viu. Tira os Shorts de todo lugar, os patrocinados e os jogos da página inicial, desliga as prévias ao passar o mouse e mostra 3 miniaturas por linha.
- Categorias: Fotos, músicas e vídeos · Aparência
- Tags: youtube, shorts, limpar, miniaturas
- Licença: GNU Affero General Public License v3.0 (a mesma do ImprovedTube, de onde vêm partes do código)
- Site: https://github.com/carcaralivre/youtubris · Suporte: https://github.com/carcaralivre/youtubris/issues
- Ícone: `icons/youtubris.png` (o mesmo ícone da extensão instalada)
- Capturas: 1) página inicial do YouTube com 3 miniaturas por linha e sem Shorts · 2) página de opções com a contagem de vídeos vistos (você tira)

## Descrição

Extensão para Firefox que limpa o YouTube e guarda quais vídeos você já viu.

Versão enxuta do ImprovedTube, só com as funções que uso, sempre ligadas:

- Remove os Shorts de todo lugar: as prateleiras na página inicial, nas inscrições, nos vídeos em alta e na busca; os Shorts avulsos em listas; o item Shorts do menu lateral e a aba Shorts dos canais. O histórico continua mostrando.
- Remove da página inicial os vídeos patrocinados, os Playables e as prateleiras de jogos.
- Não reproduz vídeos ao passar o mouse nas miniaturas; as prévias que ainda começarem são pausadas.
- Mostra 3 miniaturas por linha.
- Esconde a barra de rolagem, o rodapé da barra lateral e os banners de promoção.
- Marca todos os canais inscritos como vistos com um botão ao lado de Inscrições (pede sua autorização).
- Registra cada vídeo aberto em uma página de reprodução (menos em janelas privativas), para o histórico importado do ImprovedTube continuar crescendo.

Uso: funciona sozinha no youtube.com. Para trazer o histórico de vídeos vistos do ImprovedTube, exporte as configurações dele e importe o .json em about:addons → Youtubris → Opções. Lá também dá para exportar uma cópia ou limpar o histórico.

O histórico de vídeos vistos fica no navegador. Com autorização nas opções, o botão em **Inscrições** envia comandos de visita aos canais e dados da sessão ao próprio YouTube.

## Notas ao revisor (English)

Content script + stylesheet on www.youtube.com only. `styles.css` hides Shorts, sponsored/gaming shelves, hover previews; `content.js` tags the "Shorts" filter chip (text-only, no attribute), blocks hover playback, mutes and pauses previews, and records watched video IDs/titles in `storage.local`, split into 64 keys. The options page imports ImprovedTube's export, and exports or clears the history. `unlimitedStorage` only keeps Firefox from evicting it. The optional subscriptions action uses authenticated guide and browse requests to YouTube only after consent and a user click. It does not send the local watched history. No remote code. Not affiliated with YouTube; the name is a play on words, the listing says so. No build step.
