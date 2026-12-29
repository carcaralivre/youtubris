# Youtubris

Extensão para Firefox que limpa o YouTube e guarda quais vídeos você já viu.

Versão enxuta do [ImprovedTube](https://github.com/code-charity/youtube), só com as funções que eu uso, sempre ligadas:

- Remove os Shorts de todo lugar: as prateleiras na página inicial, nas inscrições, nos vídeos em alta e na busca; os Shorts avulsos em listas (relacionados, canais, busca); o item Shorts do menu lateral e a aba Shorts dos canais. O histórico continua mostrando. Também tira os botões de contexto dos Shorts.
- Remove da página inicial os vídeos patrocinados, os Playables e as prateleiras de jogos.
- Não reproduz vídeos ao passar o mouse nas miniaturas; as prévias que ainda começarem são pausadas e ficam sem som, e os botões e animações sobre as miniaturas somem.
- Mostra 3 miniaturas por linha (menos em janelas estreitas).
- Esconde a barra de rolagem, o rodapé da barra lateral e os banners de promoção.
- Adiciona **Marcar todos como vistos** como um botão de check ao lado do título **Inscrições** para limpar as novidades dos canais, inclusive os que aparecem em **Mostrar mais**, sem reproduzir vídeos.
- Registra cada vídeo aberto em uma página de reprodução (menos em janelas privativas), para o histórico importado do ImprovedTube continuar crescendo.

## Uso

Funciona sozinha no youtube.com. Para trazer o histórico de vídeos vistos do ImprovedTube, exporte as configurações dele e importe o `.json` em `about:addons` → Youtubris → Opções. Lá também dá para exportar uma cópia do histórico, que a mesma importação aceita, ou limpá-lo. Desinstalar a extensão apaga o histórico: exporte antes.

Para usar o check em **Inscrições**, habilite **Autorizar marcação de canais** nas opções, que se abrem no primeiro clique. Ao clicar no check, a extensão envia ao próprio YouTube comandos de visita aos canais e os dados de sessão e de página necessários. O histórico local de vídeos fica no navegador.

## Desenvolvimento

```sh
npm ci
npm test
npm run lint
npm run build
```

Os testes de `test/browser.test.cjs` usam o Firefox e o `geckodriver`; sem ele no `PATH`, são pulados (no CI rodam sempre).

Mudar o `manifest.json` na `main` publica na AMO pelo GitHub Actions. Para assinar na mão, forneça `WEB_EXT_API_KEY` e `WEB_EXT_API_SECRET` no ambiente:

```sh
npx --no-install web-ext sign --channel=unlisted
npx --no-install web-ext sign --channel=listed
```

Toda alteração precisa de um novo `version` no `manifest.json` antes de assinar.

## Licença

[AGPL 3.0](LICENSE), a mesma do ImprovedTube, de onde vêm partes do código.
