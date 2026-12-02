/* The reference side of wasm/tools/hqx-compare.mjs: it wraps hq2x_32, hq3x_32 and hq4x_32 of the C library "hqx" 1.0 (Maxim Stepin's filter, with the 24 bit
 * colour of Cameron Zemek, the version the DotEmu 2010 Edition of Raptor ships as hqx.dll), which are NOT in this repository: the tool is given the folder
 * of that library (its src/ is put on the include path and its hq2x.c, hq3x.c and hq4x.c are built with this file).  Nothing of the library is copied here.
 *
 * The one thing replaced is hqxInit, which fills a table of 16,777,216 entries (64 MB) with the YUV of every colour.  Here the table is filled only for the
 * colours of the picture about to be scaled (which is all that hq*x_32 ever reads), in the way chosen by `mode`, so that the ways of the library and the
 * ways of the other ports can be told apart:
 *
 *   MODE_FLOOR  the u and v of a colour are floor( expression + 128 ), as the JavaScript ports (js-hqx, javascript-hqx) and this port's scalers.c have them;
 *               without it they are  (int)trunc( expression ) + 128, which is what hqx.c says and what the x86 code of hqx.dll does (checked in its
 *               machine code: the control word is set to truncate, the value is stored as a 64 bit integer and 128 is added afterwards);
 *   MODE_LONG   the sums are made in long double, a little closer to the x87 registers of that DLL than double is;
 *   MODE_EXACT  y, u and v are worked out in whole numbers, (299 r + 587 g + 114 b) / 1000 and so on, with no floating point at all: what the shaders of the page do;
 *   MODE_WHITE  white (0xFFFFFF) is given its YUV; without it it keeps the 0 the table starts with, because hqxInit loops while c < 16777215 (the source
 *               says so and so does the compare in the machine code of hqx.dll).
 *
 * A picture's pixels must have an alpha byte of 0 here (hqx 1.0 indexes its table with the whole pixel). */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "common.h"
#include "hqx.h"

#define MODE_FLOOR 1
#define MODE_LONG  2
#define MODE_WHITE 4
#define MODE_EXACT 8

uint32_t RGBtoYUV[16777216];   /* common.h's extern: the library's init.c is not built */
uint32_t YUV1, YUV2;

static uint32_t yuv_of(uint32_t c, int mode)
{
    int r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
    uint32_t y, u, v;

    if (mode & MODE_EXACT) {
        y = (299 * r + 587 * g + 114 * b) / 1000;
        u = (-169 * r - 331 * g + 500 * b + 128000) / 1000;
        v = (500 * r - 419 * g - 81 * b + 128000) / 1000;
        return (y << 16) + (u << 8) + v;
    }
    if (mode & MODE_LONG) {
        long double r_ = r, g_ = g, b_ = b, ca = 0.299, cb = 0.587, cc = 0.114, cd = 0.169, ce = 0.331, cf = 0.5, cg = 0.419, ch = 0.081;
        long double eu = -cd * r_ - ce * g_ + cf * b_, ev = cf * r_ - cg * g_ - ch * b_;

        y = (uint32_t)(ca * r_ + cb * g_ + cc * b_);
        if (mode & MODE_FLOOR) {
            u = (uint32_t)(int32_t)(eu + 128);         /* never negative (the least is 0.5): truncating is flooring */
            v = (uint32_t)(int32_t)(ev + 128);
        } else {
            u = (uint32_t)(int32_t)eu + 128u;
            v = (uint32_t)(int32_t)ev + 128u;
        }
    } else {
        double eu = -0.169 * r - 0.331 * g + 0.5 * b, ev = 0.5 * r - 0.419 * g - 0.081 * b;

        y = (uint32_t)(0.299 * r + 0.587 * g + 0.114 * b);
        if (mode & MODE_FLOOR) {
            double fu = eu + 128, fv = ev + 128;
            u = (uint32_t)(int32_t)fu;                 /* fu is never negative: truncating is flooring */
            v = (uint32_t)(int32_t)fv;
        } else {
            u = (uint32_t)(int32_t)eu + 128u;          /* the library: truncate toward zero, then add 128 */
            v = (uint32_t)(int32_t)ev + 128u;
        }
    }
    return (y << 16) + (u << 8) + v;
}

/* the table entries of every colour in src (n pixels, alpha 0) */
void ref_prepare(const uint32_t *src, int n, int mode)
{
    int i;

    for (i = 0; i < n; i++) {
        uint32_t c = src[i] & 0xFFFFFF;

        RGBtoYUV[c] = (c == 0xFFFFFF && !(mode & MODE_WHITE)) ? 0 : yuv_of(c, mode);
    }
}

/* The library's own initialisation, whole (the x86 way, white left out): for timing it, and for the checks that its table is the same as the entries above. */
uint32_t ref_init_full(int mode)
{
    uint32_t c, sum = 0;

    for (c = 0; c < 16777215; c++)
        RGBtoYUV[c] = yuv_of(c, mode);
    if (mode & MODE_WHITE)
        RGBtoYUV[0xFFFFFF] = yuv_of(0xFFFFFF, mode);
    for (c = 0; c < 16777216; c += 4099)
        sum += RGBtoYUV[c];
    return sum;
}

uint32_t ref_yuv(uint32_t c) { return RGBtoYUV[c & 0xFFFFFF]; }

void ref_scale(int n, uint32_t *src, uint32_t *dst, int w, int h)
{
    if (n == 2) hq2x_32(src, dst, w, h);
    else if (n == 3) hq3x_32(src, dst, w, h);
    else hq4x_32(src, dst, w, h);
}
