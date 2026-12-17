@echo off
rem Janela do robo de socios (Nova Vida). Rodar no computador do executor escritorio-apex.
rem 1. De dois cliques neste arquivo.  2. Entre na Nova Vida NESTA janela, com o usuario do robo.  3. Deixe a janela aberta.
rem O robo usa esta sessao (porta 9222, so neste computador) e nunca tenta logar sozinho. Se cair o login, entre de novo aqui.
start "" chrome --remote-debugging-port=9222 --user-data-dir="%USERPROFILE%\robo-novavida-chrome" --no-first-run https://congonhas.novavidatec.com.br/
