@setlocal EnableExtensions DisableDelayedExpansion
@set "ERRORLEVEL="
@set "NoDefaultCurrentDirectoryInExePath=1"
@set "NODE_OPTIONS="
@set "ORCA_NODE_EXE="
@for %%N in (node.exe) do @for %%P in ("%%~$PATH:N") do @if not "%%~P"=="" if /i not "%%~fsP"=="%%~fsN" set "ORCA_NODE_EXE=%%~fP"
@if not defined ORCA_NODE_EXE goto :node_unavailable
@"%ORCA_NODE_EXE%" "%~dp0tools\runtime.cjs" >nul 2>&1 || goto :node_unavailable
@set "OWC_DOCTOR_CMD=1"
@"%ORCA_NODE_EXE%" "%~dp0tools\doctor.mjs" 2>nul
@set "ORCA_EXIT_CODE=%errorlevel%"
@if "%ORCA_EXIT_CODE%"=="0" goto :healthy
@if not "%ORCA_EXIT_CODE%"=="2" goto :invocation_failed
@pause >nul
@exit /b 1

:healthy
@pause >nul
@exit /b 0

:node_unavailable
@>&2 echo Node.js 22.0.0 or newer is required. Check node.exe on PATH and the distribution files.
@pause >nul
@exit /b 1

:invocation_failed
@>&2 echo Doctor.cmd could not run. Check Node.js and the distribution files.
@pause >nul
@exit /b 1
