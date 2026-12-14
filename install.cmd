@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
set "interactive="
set "installBoth="
if /i "%~1"=="codex" goto :codex
if /i "%~1"=="claude" goto :claude
if /i "%~1"=="both" goto :both
set "interactive=yes"
echo Design Master - Install for this user
echo Keep this extracted plugin folder after installation.
echo 1. Codex
echo 2. Claude Code
echo 3. Both
echo 4. Cancel
choice /c 1234 /n /m "Select a host [1-4]: "
if errorlevel 4 goto :cancel
if errorlevel 3 goto :both
if errorlevel 2 goto :claude
if errorlevel 1 goto :codex
goto :cancel

:both
where.exe codex >nul 2>&1 || goto :missing
where.exe claude >nul 2>&1 || goto :missing
set "installBoth=yes"
:codex
where.exe codex >nul 2>&1 || goto :missing
call codex plugin marketplace add .
if errorlevel 1 goto :failed
call codex plugin add design-master@design-master-local
if errorlevel 1 goto :failed
echo Codex plugin installed.
if not defined installBoth goto :done
:claude
where.exe claude >nul 2>&1 || goto :missing
call claude plugin marketplace add ./
if errorlevel 1 goto :failed
call claude plugin install design-master@design-master-local --scope user
if errorlevel 1 goto :failed
echo Claude Code plugin installed.
:done
echo Open a new session to load Design Master.
if defined interactive pause
:cancel
popd
exit /b 0

:missing
echo Install the selected host CLI first and make it available on PATH.
:failed
echo Installation did not finish. See the command output and README.md.
if defined interactive pause
popd
exit /b 1
