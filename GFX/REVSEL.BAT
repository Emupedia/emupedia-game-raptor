@echo off
if "%MSG%" == "" goto error
set CHOICE=
cls
echo [1] Version matching Raptor: Call of the Shadows v1.0
echo [2] Version matching Raptor: Call of the Shadows v1.1
echo [3] Version matching Raptor: Call of the Shadows v1.2
echo.
echo [0] Cancel and quit
echo.
echo * Watcom 9.5b should be used for more accurate code generation,
echo along with TASM 3.1.
echo.
echo %MSG%
set MSG=
choice /S /C:1230 /N
echo.

if ERRORLEVEL 4 goto end
if ERRORLEVEL 3 goto GFXRAP12
if ERRORLEVEL 2 goto GFXRAP11
if ERRORLEVEL 1 goto GFXRAP10

:GFXRAP10
set CHOICE=GFXRAP10
goto end
:GFXRAP11
set CHOICE=GFXRAP11
goto end
:GFXRAP12
set CHOICE=GFXRAP12
goto end

:error
echo This script shouldn't be run independently

:end
