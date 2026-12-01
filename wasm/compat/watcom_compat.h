/* Raptor WASM port - force-included into every game translation unit
 * (clang -include).  Papers over Watcom C 9.5/10.0 extensions so the
 * reconstructed sources compile unmodified. */
#ifndef WASM_WATCOM_COMPAT_H
#define WASM_WATCOM_COMPAT_H

/* GFX/APODMX_F/types.h declares "int random(int)" and defines random() as a
 * macro over rand().  Keep libc's POSIX random() out of the way first. */
#define random wasm_libc_random
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <ctype.h>
#include <limits.h>
#include <errno.h>
#include <stdarg.h>
#include <time.h>
#include <unistd.h>
#include <fcntl.h>
#include <malloc.h>
#include <sys/types.h>
#include <sys/stat.h>
#undef random

/* Host pump hooks (wasm/platform/platform.c). */
void wasm_pump(void);
volatile int *wasm_poll_ref(volatile int *p);   /* pump, then return p (keeps macros lvalues) */

/* Watcom keywords that have no meaning in a flat 32-bit WASM module.
 * Defined only after all system headers so those are not affected. */
#define _interrupt
#define __interrupt
#define far
#define _far
#define __far
#define near
#define _near
#define __near
#define _loadds
#define __loadds
#define __cdecl
#define _cdecl
#define __watcall

#define _MAX_PATH 260

#define stricmp  strcasecmp
#define strnicmp strncasecmp
#define strcmpi  strcasecmp

static inline char *ltoa(long value, char *buf, int radix)
{
    /* Only radix 10 and 16 are needed by the game; keep it generic anyway. */
    char tmp[34];
    int  n = 0, neg = 0, i = 0;
    unsigned long u;

    if (value < 0 && radix == 10) {
        neg = 1;
        u = (unsigned long)(-value);
    } else {
        u = (unsigned long)value;
    }
    if (u == 0)
        tmp[n++] = '0';
    while (u) {
        int d = (int)(u % (unsigned long)radix);
        tmp[n++] = (char)(d < 10 ? '0' + d : 'a' + d - 10);
        u /= (unsigned long)radix;
    }
    if (neg)
        buf[i++] = '-';
    while (n)
        buf[i++] = tmp[--n];
    buf[i] = '\0';
    return buf;
}

/* frame interpolation hooks, put into the mirrored sources by patches.mjs */
#include "interp.h"

#endif
