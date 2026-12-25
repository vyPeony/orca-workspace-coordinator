@setlocal EnableExtensions DisableDelayedExpansion
@set "ERRORLEVEL="
@set "NoDefaultCurrentDirectoryInExePath=1"
@set "NODE_OPTIONS="
@set "NODE_PATH="
@set "NODE_V8_COVERAGE="
@set "NODE_COMPILE_CACHE="
@set "NODE_REDIRECT_WARNINGS="
@set "OWC_NODE="
@set "OWC_EXIT=1"
@for %%N in (node.exe) do @for %%P in ("%%~$PATH:N") do @if not "%%~P"=="" if /i not "%%~fsP"=="%%~fsN" set "OWC_NODE=%%~fP"
@if not defined OWC_NODE goto :startup_failed
@"%OWC_NODE%" "%~dp0tools\verify.mjs" 2>nul
@set "OWC_EXIT=%errorlevel%"
@if "%OWC_EXIT%"=="0" goto :finish
@if "%OWC_EXIT%"=="2" goto :finish

:startup_failed
@echo Version: unknown
@echo Stage: startup
@echo Exit code: %OWC_EXIT%
@echo Anonymous symptom: could not start.
:finish
@pause >nul
@exit /b %OWC_EXIT%
