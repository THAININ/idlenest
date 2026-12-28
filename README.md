# IdleNest

Navegador multi-conta para jogos idle no Linux. Requer o pacote `electron43`.

    npm start        # abrir
    ./install.sh     # criar atalho no menu
    npm test         # testes (abrem janelas por alguns segundos)

Atalhos: Ctrl+1 a Ctrl+9 troca de conta, Ctrl+G grade, Ctrl+D painel, Ctrl+R recarrega, Ctrl+L endereço, Ctrl+B barra lateral.

Fechar a janela mantém os jogos na bandeja. Para encerrar, use "Sair" no ícone da bandeja.

A configuração fica em `~/.config/IdleNest/config.json`, legível só pelo seu usuário. O webhook do Discord
e o token do Telegram são gravados nela sem criptografia.
