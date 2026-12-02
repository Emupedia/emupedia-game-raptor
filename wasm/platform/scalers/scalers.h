/* Pixel-art scalers for the browser page (see scalers.c).  Every scaler turns a w x h picture of 0xAABBGGRR pixels
 * (the byte order of canvas ImageData on a little-endian machine) into 2w x 2h pixels. */
#ifndef WASM_SCALERS_H
#define WASM_SCALERS_H

#include <stdint.h>

#define SC_MAXW 320
#define SC_MAXH 200

enum {
    SC_NONE,
    SC_EPX,         /* EPX / Scale2x (Eric Johnston, Andrea Mazzoleni) */
    SC_MMPX,        /* MMPX (Morgan McGuire, Mara Gagiu) */
    SC_XBR,         /* xBR 2x (Hyllian), only colours of the picture */
    SC_XBR_AA,      /* xBR 2x with blended edges */
    SC_HQ2X,        /* hq2x (Maxim Stepin) */
    SC_BILINEAR,    /* bilinear, shifted half a pixel down and right as in scalepix */
    SC_UBILINEAR,   /* bilinear without the shift, averaged with the picture */
    SC_EAGLE,       /* Eagle 2x (Dirk Stevens) */
    SC_2XSAI,       /* 2xSaI (Derek Liauw Kie Fa, "Kreed") */
    SC_SUPER2XSAI,  /* Super 2xSaI (Kreed) */
    SC_SUPEREAGLE,  /* Super Eagle (Kreed) */
    SC_DEPIXEL,     /* Depixelizing Pixel Art (Kopf, Lischinski; Kreuzer; Esser), 2x here */
    SC_DEPIXEL4,    /* the same at 4x: smoother, and about twice as slow */
    SC_CLEANEDGE,   /* cleanEdge by torcado (MIT): clean diagonals and 2:1 slopes, 2x here */
    SC_HQ3X,        /* hq3x (Maxim Stepin), 3x */
    SC_HQ4X,        /* hq4x (Maxim Stepin), 4x */
    /* 17 to 21 are the numbers of the scalers that only exist as shaders (wasm/web/host.js) */
    SC_SCALE3X = 22, /* Scale3x / AdvMAME3x (Andrea Mazzoleni), 3x */
    SC_COUNT
};

/* dst gets 2w x 2h pixels (3w x 3h for SC_HQ3X and SC_SCALE3X, 4w x 4h for SC_HQ4X and SC_DEPIXEL4); w <= SC_MAXW, h <= SC_MAXH.  Returns 0 when the algorithm or the size
 * is not supported. */
int sc_scale(int algo, const uint32_t *src, int w, int h, uint32_t *dst);

/* Depixelizing Pixel Art (depixel.c): the result is scale x scale times as large (1 to 4); w and h at least 2.  Returns 0 when it cannot. */
int sc_depixel(const uint32_t *src, int w, int h, int scale, uint32_t *dst);

#endif
