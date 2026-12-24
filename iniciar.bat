@echo off
setlocal
title Prumo
cd /d "%~dp0"

if not exist "package.json" (
  echo Extraia a pasta inteira do arquivo zip antes de abrir o Prumo.
  echo Clique com o botao direito no zip e escolha "Extrair tudo".
  goto erro
)

set "PATH=%PATH%;%ProgramFiles%\nodejs"
node -v >nul 2>nul
if not "%errorlevel%"=="0" goto semnode
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)"
if not "%errorlevel%"=="0" goto nodeantigo

rem Com as telas ja montadas (pasta dist), bastam as dependencias do servidor.
set "OPCAO="
if exist "dist\index.html" set "OPCAO=--omit=dev"
if exist "dist\index.html" if exist "node_modules\.prumo-ok2" goto iniciar

echo Preparando o Prumo. So acontece na primeira vez e pode levar alguns minutos...
call npm.cmd ci --no-audit --no-fund --loglevel=error %OPCAO%
if not "%errorlevel%"=="0" (
  echo.
  echo A instalacao falhou. Confira a internet e abra este arquivo de novo.
  goto erro
)
echo ok> "node_modules\.prumo-ok2"
if exist "dist\index.html" goto iniciar

call npm.cmd run build
if not exist "dist\index.html" (
  echo.
  echo A montagem das telas falhou.
  goto erro
)

:iniciar
echo.
echo O navegador vai abrir sozinho.
echo DEIXE ESTA JANELA ABERTA enquanto usa o Prumo. Para encerrar, feche a janela.
echo.
set "PRUMO_LOCAL=1"
node --disable-warning=ExperimentalWarning server/index.ts
if not "%errorlevel%"=="0" goto erro
timeout /t 5 >nul
exit /b 0

:semnode
echo O Prumo precisa do Node.js, que nao foi encontrado neste computador.
goto baixar
:nodeantigo
echo O Node.js deste computador e antigo. O Prumo precisa da versao 22.18 ou mais nova.
:baixar
echo Vou abrir a pagina oficial. Baixe a versao LTS, instale e abra este arquivo de novo.
start "" "https://nodejs.org/pt/download"

:erro
echo.
echo Se precisar de ajuda, tire uma foto desta janela.
pause
exit /b 1
