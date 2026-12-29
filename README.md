<img src="assets/icon.png" width="96" alt="">

# IdleNest

Navegador para Linux que mantém várias contas de jogos idle abertas ao mesmo tempo, cada uma com seu próprio login.

- Jogos continuam rodando com a janela minimizada ou na bandeja
- Visualização em foco, grade ou painel
- Recarrega sozinho quando um jogo cai
- Alertas no desktop, Discord e Telegram

![Painel do IdleNest](docs/painel.png)

## Instalar

Baixe o arquivo `.run` da [versão mais recente](https://github.com/THAININ/idlenest/releases/latest) e execute:

    chmod +x IdleNest-*.run
    ./IdleNest-*.run

Para atualizar, feche o IdleNest e execute o instalador novo. As contas são mantidas.

## Desenvolver

Requer o pacote `electron43`.

    npm start                 # abre o app
    npm test                  # testa o app
    npm run build             # gera o instalador em dist/
    npm run test:installer    # testa o instalador gerado

Para publicar uma versão, aumente `version` no `package.json`, faça commit e push e rode `npm run release` (requer o `gh`).

## Atalhos

| Tecla | Ação |
| --- | --- |
| Ctrl+1 a Ctrl+9 | Trocar de conta |
| Ctrl+G | Grade |
| Ctrl+D | Painel |
| Ctrl+R | Recarregar |
| Ctrl+L | Endereço |
| Ctrl+B | Barra lateral |

As contas ficam em `~/.config/IdleNest`. Os tokens de alerta são salvos ali sem criptografia.
