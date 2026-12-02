/* hq2x, hq3x and hq4x: the three runners, included twice by scalers.c, once for pictures that have no transparency and once for the others.  The includer defines
 *   RUN2, RUN3, RUN4   the names of the three functions;
 *   HQ_ALL             defined when the runners of hq3x and hq4x are wanted too (they are big: a copy of each is half a megabyte of wasm);
 *   HQ_DIFFY           the colour test (diffy_opaque or diffy_alpha);
 *   Mix3To1 ... Mix5To3  for the opaque pass, the mixes without the alpha part (Mix3To1_o ...), so that a mix of the nine pixels costs what hqx's costs.
 * The nine pixels of the one being made are in w[0..8] and their YUV in yv[0..8] (hq_prepare, in scalers.c, worked them out for the whole picture). */

/* The cases (hq2x_cases.inc and the others) ask for diff ( w[a], w[b], ... ) of two of the nine pixels w[0..8] of the one being made: the arrays yv and w are laid out
 * alike, so the place of a pixel in w is the place of its YUV in yv (the last four arguments, the old thresholds, are not used). */
#define diff(a, b, trY, trU, trV, trA) HQ_DIFFY(yv[&(a) - w], yv[&(b) - w], (a), (b))
#define HQ_YUV                                                                                  \
    yv[0] = Y(i - 1, j - 1); yv[1] = Y(i, j - 1); yv[2] = Y(i + 1, j - 1);                      \
    yv[3] = Y(i - 1, j);     yv[4] = Y(i, j);     yv[5] = Y(i + 1, j);                          \
    yv[6] = Y(i - 1, j + 1); yv[7] = Y(i, j + 1); yv[8] = Y(i + 1, j + 1);

static void RUN2(int width, int height, uint32_t *dp)
{
    const int dpL = 2 * width;
    int i, j, k, dpIdx;
    uint32_t w[9];
    int yv[9];

    for (j = 0; j < height; j++) {
        for (i = next_x(j, 0, width); i < width; i = next_x(j, i + 1, width)) {
            int pattern = 0, flag = 1;

            dpIdx = j * 2 * dpL + i * 2;
            w[0] = P(i - 1, j - 1); w[1] = P(i, j - 1); w[2] = P(i + 1, j - 1);
            w[3] = P(i - 1, j);     w[4] = P(i, j);     w[5] = P(i + 1, j);
            w[6] = P(i - 1, j + 1); w[7] = P(i, j + 1); w[8] = P(i + 1, j + 1);
            HQ_YUV
            for (k = 0; k < 9; k++)
                if (k != 4) {
                    if (w[k] != w[4] && HQ_DIFFY(yv[4], yv[k], w[4], w[k]))
                        pattern |= flag;
                    flag <<= 1;
                }
            switch (pattern) {
#include "hq2x_cases.inc"
            }
        }
    }
}

#ifdef HQ_ALL
/* ---- hq3x and hq4x -------------------------------------------------------------------------------------- */

/* The same as hq2x for a result of 3x3 or 4x4 pixels for each pixel: the 8 neighbours that differ from the centre make the case (the same
 * test, the same bits), and the cases (hq3x_cases.inc, hq4x_cases.inc, made by wasm/tools/gen-hqx.mjs from js-hqx, which is hqx's own
 * tables) say how each pixel of the result is mixed from the nine.  The mixes and the colour test are the ones of hq2x above. */
#define HQX_PATTERN(n)                                                                          \
    int pattern = 0, flag = 1;                                                                  \
                                                                                                \
    dpIdx = j * (n) * dpL + i * (n);                                                            \
    w[0] = P(i - 1, j - 1); w[1] = P(i, j - 1); w[2] = P(i + 1, j - 1);                         \
    w[3] = P(i - 1, j);     w[4] = P(i, j);     w[5] = P(i + 1, j);                             \
    w[6] = P(i - 1, j + 1); w[7] = P(i, j + 1); w[8] = P(i + 1, j + 1);                         \
    HQ_YUV                                                                                      \
    for (k = 0; k < 9; k++)                                                                     \
        if (k != 4) {                                                                           \
            if (w[k] != w[4] && HQ_DIFFY(yv[4], yv[k], w[4], w[k]))                                \
                pattern |= flag;                                                                \
            flag <<= 1;                                                                         \
        }

static void RUN3(int width, int height, uint32_t *dp)
{
    const int dpL = 3 * width;
    int i, j, k, dpIdx;
    uint32_t w[9];
    int yv[9];

    for (j = 0; j < height; j++) {
        for (i = next_x(j, 0, width); i < width; i = next_x(j, i + 1, width)) {
            HQX_PATTERN(3)
            switch (pattern) {
#include "hq3x_cases.inc"
            }
        }
    }
}

static void RUN4(int width, int height, uint32_t *dp)
{
    const int dpL = 4 * width;
    int i, j, k, dpIdx;
    uint32_t w[9];
    int yv[9];

    for (j = 0; j < height; j++) {
        for (i = next_x(j, 0, width); i < width; i = next_x(j, i + 1, width)) {
            HQX_PATTERN(4)
            switch (pattern) {
#include "hq4x_cases.inc"
            }
        }
    }
}
#endif /* HQ_ALL */

#undef diff
#undef HQ_YUV
#undef HQX_PATTERN
