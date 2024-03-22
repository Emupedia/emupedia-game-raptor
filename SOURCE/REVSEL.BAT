@echo off
if "%MSG%" == "" goto error
set CHOICE=
cls
echo [1] Raptor: Call of the Shadows Shareware v1.0 (Watcom 9.5b + TASM 3.1)
echo [2] Raptor: Call of the Shadows Registered v1.0 (Watcom 9.5b + TASM 3.1)
echo [3] Raptor: Call of the Shadows Shareware v1.1 (Watcom 9.5b + TASM 3.1)
echo [4] Raptor: Call of the Shadows Registered v1.1 (Watcom 9.5b + TASM 3.1)
echo [5] Raptor: Call of the Shadows Shareware v1.2 (Watcom 10.0 + TASM 3.1)
echo [6] Raptor: Call of the Shadows Registered v1.2 (Watcom 10.0 + TASM 3.1)
echo.
echo [0] Cancel and quit
echo.
echo %MSG%
set MSG=
choice /S /C:1234560 /N
echo.

if ERRORLEVEL 7 goto end
if ERRORLEVEL 6 goto RAP12R
if ERRORLEVEL 5 goto RAP12S
if ERRORLEVEL 4 goto RAP11R
if ERRORLEVEL 3 goto RAP11S
if ERRORLEVEL 2 goto RAP10R
if ERRORLEVEL 1 goto RAP10S

:RAP10S
set CHOICE=RAP10S
goto end
:RAP10R
set CHOICE=RAP10R
goto end
:RAP11S
set CHOICE=RAP11S
goto end
:RAP11R
set CHOICE=RAP11R
goto end
:RAP12S
set CHOICE=RAP12S
goto end
:RAP12R
set CHOICE=RAP12R
goto end

:error
echo This script shouldn't be run independently

:end
