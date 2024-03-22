@echo off
set MSG=Please select what to build:
call REVSEL.BAT

if "%CHOICE%" == "" goto end

if "%1" == "USE_APODMX" goto apodmx

if not exist ..\..\dmx goto dmxerror
set USE_APODMX=0
goto task

:dmxerror
echo Can't recreate GFX.LIB, you need
echo compatible DMX files under ..\..\dmx. See makefile for more details.
echo Alternatively, run "DOBUILD.BAT USE_APODMX" to use APODMX instead.
goto end

:apodmx
set USE_APODMX=1

:task
REM Since environment variables may actually impact the compiler output,
REM use a helper script in order to try and refrain from them

mkdir %CHOICE%
echo wmake.exe %CHOICE%\gfx.lib "libver_libdef = %CHOICE%" "use_apodmx = %USE_APODMX%" > BUILDTMP.BAT
set CHOICE=
set USE_APODMX=
call BUILDTMP.BAT
del BUILDTMP.BAT

:end
set CHOICE=
