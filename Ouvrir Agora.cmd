@echo off
rem Double-clic : ouvre Agora sur Windows.
chcp 65001 >nul
title Agora
pushd "%~dp0"
set "NOEUD=node"
where node >nul 2>nul || set "NOEUD=%ProgramFiles%\nodejs\node.exe"
"%NOEUD%" --version >nul 2>nul
if errorlevel 1 (
  echo Il manque Node.js. Télécharge-le sur https://nodejs.org, installe-le, puis recommence.
  pause
  exit /b 1
)
"%NOEUD%" lancer.mjs
if errorlevel 1 pause
