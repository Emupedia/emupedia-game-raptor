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
    SC_COUNT
};

/* dst gets 2w x 2h pixels; w <= SC_MAXW, h <= SC_MAXH.  Returns 0 when the algorithm or the size is not supported. */
int sc_scale(int algo, const uint32_t *src, int w, int h, uint32_t *dst);

#endif
