@setlocal EnableExtensions DisableDelayedExpansion
@set "ERRORLEVEL="
@set "NoDefaultCurrentDirectoryInExePath=1"
@set "NODE_OPTIONS="
@set "ORCA_NODE_EXE="
@for %%N in (node.exe) do @for %%P in ("%%~$PATH:N") do @if not "%%~P"=="" if /i not "%%~fsP"=="%%~fsN" set "ORCA_NODE_EXE=%%~fP"
@if not defined ORCA_NODE_EXE goto :node_unavailable
@"%ORCA_NODE_EXE%" "%~dp0tools\runtime.cjs" sqlite >nul 2>&1 || goto :node_unavailable

@(
  "%ORCA_NODE_EXE%" "%~dp0tools\workspace.mjs" dashboard --open
  call set "ORCA_EXIT_CODE=%%errorlevel%%"
  setlocal EnableDelayedExpansion
  if not "!ORCA_EXIT_CODE!"=="0" >&2 echo Dashboard.cmd failed. Review the error above before retrying.
  pause
  exit /b !ORCA_EXIT_CODE!
)

:node_unavailable
@>&2 echo Node.js 26.0.0 or newer is required. Check node.exe on PATH and the distribution files.
@pause
@exit /b 1
