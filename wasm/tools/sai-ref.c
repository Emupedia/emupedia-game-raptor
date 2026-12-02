/* Reference for wasm/tools/scaler-test.mjs: runs DOSBox's own 2xSaI, Super 2xSaI and Super Eagle (src/gui/render_templates_sai.h of a
 * DOSBox checkout, GPL 2 or later, which scaler-test.mjs includes through SAI_HEADER) on a picture of 32-bit pixels, so that the
 * ports in wasm/platform/scalers can be compared with the code they come from.  Only the few macros the header relies on are
 * defined here, as DOSBox defines them (render_scalers.cpp, render_templates.h).  Not part of any build of the game or the page. */
#include <stdint.h>
#include <stdbool.h>
#include <emscripten.h>

typedef uint32_t PTYPE;
#define inline static inline
#define SBPP 32
#define CAT_(a, b) a##_##b
#define conc2d(a, b) CAT_(a, b)

static int SCALER_COMPLEXWIDTH;                  /* the pitch of the picture, as the macros below use it */
static const uint32_t redblueMask = 0x00ff00ff, greenMask = 0x0000ff00;

#define interp_w2(P0, P1, W0, W1)                                                       \
    ((((P0 & redblueMask) * W0 + (P1 & redblueMask) * W1) / (W0 + W1)) & redblueMask) | \
    ((((P0 & greenMask) * W0 + (P1 & greenMask) * W1) / (W0 + W1)) & greenMask)
#define interp_w3(P0, P1, P2, W0, W1, W2)                                                                         \
    ((((P0 & redblueMask) * W0 + (P1 & redblueMask) * W1 + (P2 & redblueMask) * W2) / (W0 + W1 + W2)) & redblueMask) | \
    ((((P0 & greenMask) * W0 + (P1 & greenMask) * W1 + (P2 & greenMask) * W2) / (W0 + W1 + W2)) & greenMask)
#define interp_w4(P0, P1, P2, P3, W0, W1, W2, W3)                                                                                  \
    ((((P0 & redblueMask) * W0 + (P1 & redblueMask) * W1 + (P2 & redblueMask) * W2 + (P3 & redblueMask) * W3) / (W0 + W1 + W2 + W3)) & redblueMask) | \
    ((((P0 & greenMask) * W0 + (P1 & greenMask) * W1 + (P2 & greenMask) * W2 + (P3 & greenMask) * W3) / (W0 + W1 + W2 + W3)) & greenMask)

#define C0 fc[-1 - SCALER_COMPLEXWIDTH]
#define C1 fc[+0 - SCALER_COMPLEXWIDTH]
#define C2 fc[+1 - SCALER_COMPLEXWIDTH]
#define C3 fc[-1]
#define C4 fc[+0]
#define C5 fc[+1]
#define C6 fc[-1 + SCALER_COMPLEXWIDTH]
#define C7 fc[+0 + SCALER_COMPLEXWIDTH]
#define C8 fc[+1 + SCALER_COMPLEXWIDTH]
#define D0 fc[-1 + 2 * SCALER_COMPLEXWIDTH]
#define D1 fc[+0 + 2 * SCALER_COMPLEXWIDTH]
#define D2 fc[+1 + 2 * SCALER_COMPLEXWIDTH]
#define D3 fc[+2 - SCALER_COMPLEXWIDTH]
#define D4 fc[+2]
#define D5 fc[+2 + SCALER_COMPLEXWIDTH]
#define D6 fc[+2 + 2 * SCALER_COMPLEXWIDTH]

#include SAI_HEADER

/* which: 0 = 2xSaI, 1 = Super 2xSaI, 2 = Super Eagle.  `pad` has a border of 3 pixels around the w x h picture, `stride` pixels a row. */
EMSCRIPTEN_KEEPALIVE void ref_sai(int which, const uint32_t *pad, int stride, int w, int h, uint32_t *dst)
{
    int x, y;

    SCALER_COMPLEXWIDTH = stride;
    for (y = 0; y < h; y++)
        for (x = 0; x < w; x++) {
            const PTYPE *fc = pad + (y + 3) * stride + x + 3;
            PTYPE line0[2], line1[2];

            if (which == 0)
                conc2d(_2xSaI, SBPP)(line0, line1, fc);
            else if (which == 1)
                conc2d(Super2xSaI, SBPP)(line0, line1, fc);
            else
                conc2d(SuperEagle, SBPP)(line0, line1, fc);
            dst[(2 * y) * 2 * w + 2 * x] = line0[0];
            dst[(2 * y) * 2 * w + 2 * x + 1] = line0[1];
            dst[(2 * y + 1) * 2 * w + 2 * x] = line1[0];
            dst[(2 * y + 1) * 2 * w + 2 * x + 1] = line1[1];
        }
}
