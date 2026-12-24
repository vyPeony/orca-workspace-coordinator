@setlocal EnableExtensions DisableDelayedExpansion
@set "ERRORLEVEL="
@set "NoDefaultCurrentDirectoryInExePath=1"
@set "ORCA_NODE_EXE="
@for %%N in (node.exe) do @for %%P in ("%%~$PATH:N") do @if not "%%~P"=="" if /i not "%%~fsP"=="%%~fsN" set "ORCA_NODE_EXE=%%~fP"
@if not defined ORCA_NODE_EXE goto :node_unavailable
@"%ORCA_NODE_EXE%" --version >nul 2>&1 || goto :node_unavailable

@(
  "%ORCA_NODE_EXE%" "%~dp0tools\update.mjs" --rollback
  call set "ORCA_EXIT_CODE=%%errorlevel%%"
  setlocal EnableDelayedExpansion
  if not "!ORCA_EXIT_CODE!"=="0" >&2 echo Rollback.cmd failed. Review the error above before retrying.
  pause
  exit /b !ORCA_EXIT_CODE!
)

:node_unavailable
@>&2 echo Node.js is not available. Make sure node.exe is on PATH outside the current directory.
@pause
@exit /b 1
