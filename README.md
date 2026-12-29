<img src="assets/icon.png" width="96" alt="">

# IdleNest

Navegador para Linux que mantém várias contas de jogos idle abertas ao mesmo tempo, cada uma com seu próprio login.

- Jogos continuam rodando com a janela minimizada ou na bandeja
- Visualização em foco, grade ou painel
- Recarrega sozinho quando um jogo cai
- Alertas no desktop, Discord e Telegram

![Painel do IdleNest](docs/painel.png)

## Instalar

Gere o instalador e execute (requer Node.js):

    npm run build
    ./dist/IdleNest-*.run

## Desenvolver

Requer o pacote `electron43`.

    npm start                 # abre o app
    npm test                  # testa o app
    npm run test:installer    # testa o instalador gerado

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
