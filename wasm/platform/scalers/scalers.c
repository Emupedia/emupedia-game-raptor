/* Pixel-art scalers for the browser page: C ports of the JavaScript implementations in quadplay's
 * tools/scalepix.html, so that a 320x200 picture can be enlarged 2x every frame (about a millisecond each) before
 * the page draws it with the "Sharp scaling" step.  Each port is meant to give the very same pixels as the
 * JavaScript it comes from; wasm/tools/scaler-test.mjs compares the two.
 *
 *   EPX / Scale2x     Eric Johnston, Andrea Mazzoleni; scalepix implementation (c) 2020 Morgan McGuire, MIT
 *   MMPX              Morgan McGuire, Mara Gagiu (JCGT 2021); scalepix implementation (c) 2020 Morgan McGuire, MIT
 *   bilinear          scalepix implementations (c) 2020 Morgan McGuire, MIT
 *   xBR 2x            Hyllian; JavaScript implementation xBRjs (c) 2020 Josep del Rio, MIT
 *   cleanEdge         torcado; the shader of https://gist.github.com/torcado194/e2794f5a4b22049ac0a41f972d14c329 (c) 2022 torcado, MIT
 *   Scale3x           AdvMAME3x, Andrea Mazzoleni (the rules of the Scale2x project, GPL 2 or later; the form is that of libretro's scale3x.cg)
 *   hq2x              Maxim Stepin; hq2x_cases.inc is generated from the JavaScript port in scalepix (javascript-hqx),
 *                     (c) 2003 Maxim Stepin, 2010 Cameron Zemek, 2011 Tamme Schichler, 2012 A. Eduardo Garcia,
 *                     2013 Kevin Kwok, LGPL 3 or later
 * See NOTICE.md in this folder.
 *
 * Pixels are 0xAABBGGRR (the bytes R, G, B, A of canvas ImageData).  Reads outside the picture take the nearest edge
 * pixel, which the scalers get from a copy of the picture with a border of three pixels. */

#include <math.h>
#include <stdint.h>
#include <string.h>
#include <emscripten.h>
#include "scalers.h"

#define PAD 3
#define STRIDE (SC_MAXW + 2 * PAD)

static uint32_t padbuf[STRIDE * (SC_MAXH + 2 * PAD)];
static int pad_stride;

/* the pixel at (x, y), -3 <= x < w + 3, -3 <= y < h + 3 */
#define P(x, y) (padbuf[((y) + PAD) * pad_stride + (x) + PAD])

static void make_padded(const uint32_t *src, int w, int h)
{
    int y, k;

    pad_stride = w + 2 * PAD;
    for (y = 0; y < h; y++) {
        uint32_t *row = &padbuf[(y + PAD) * pad_stride + PAD];

        memcpy(row, src + y * w, (size_t)w * 4);
        for (k = 1; k <= PAD; k++) {
            row[-k] = row[0];
            row[w - 1 + k] = row[w - 1];
        }
    }
    for (k = 1; k <= PAD; k++) {
        memcpy(&padbuf[(PAD - k) * pad_stride], &padbuf[PAD * pad_stride], (size_t)pad_stride * 4);
        memcpy(&padbuf[(PAD + h - 1 + k) * pad_stride], &padbuf[(PAD + h - 1) * pad_stride], (size_t)pad_stride * 4);
    }
}

/* The four outputs of source pixel (x, y): J K / L M. */
#define PUT4(x, y, J, K, L, M)                                              \
    do {                                                                    \
        uint32_t *o_ = dst + (size_t)(y) * 4 * w + (x) * 2;                 \
        o_[0] = (J);                                                        \
        o_[1] = (K);                                                        \
        o_[2 * w] = (L);                                                    \
        o_[2 * w + 1] = (M);                                                \
    } while (0)

/* The pixels a scaler has to work out: those in the tiles of eight pixels flagged in tile_dirty.  The scalers do each pixel
 * from a neighbourhood of three pixels around it and nothing else, so when a picture is only changed in places, the rest
 * of the result of the last picture stays as it is (see wasm_scale_run). */
#define TILE 8
#define TILES_X ((SC_MAXW + TILE - 1) / TILE)
static unsigned char tile_dirty[SC_MAXH][TILES_X];

/* the first pixel at or after x in row y that has to be worked out, or w */
static int next_x(int y, int x, int w)
{
    while (x < w && !tile_dirty[y][x / TILE])
        x = (x / TILE + 1) * TILE;
    return x < w ? x : w;
}

#define EACH_PIXEL(x, y) for (y = 0; y < h; y++) for (x = next_x(y, 0, w); x < w; x = next_x(y, x + 1, w))

static void spans_all(int w, int h)
{
    (void)w;
    (void)h;
    memset(tile_dirty, 1, sizeof tile_dirty);
}

/* ---- EPX ------------------------------------------------------------------------------------------ */

static void run_epx(int w, int h, uint32_t *dst)
{
    int x, y;

    EACH_PIXEL(x, y) {
            uint32_t B = P(x, y - 1), D = P(x - 1, y), E = P(x, y), F = P(x + 1, y), H = P(x, y + 1);
            uint32_t J = E, K = E, L = E, M = E;

            if (D == B && H != B && F != B) J = B;
            if (B == F && D != F && H != F) K = F;
            if (H == D && F != D && B != D) L = D;
            if (F == H && B != H && D != H) M = H;
            PUT4(x, y, J, K, L, M);
        }
}

/* ---- Scale3x (AdvMAME3x) ---------------------------------------------------------------------------- */

/* The 3x3 pixels of a source pixel E, from A B C / D E F / G H I around it: unless B = H or D = F (no edge goes through E) the corners and
 * the middles of the sides take the colour of the neighbour where two neighbours agree and E does not continue the edge (the rules of
 * AdvMAME3x, in the form of libretro's scale3x.cg).  The pixels are compared whole (all four channels), as EPX does. */
static void run_scale3x(int w, int h, uint32_t *dst)
{
    int x, y;

    EACH_PIXEL(x, y) {
        uint32_t A = P(x - 1, y - 1), B = P(x, y - 1), C = P(x + 1, y - 1);
        uint32_t D = P(x - 1, y),     E = P(x, y),     F = P(x + 1, y);
        uint32_t G = P(x - 1, y + 1), H = P(x, y + 1), I = P(x + 1, y + 1);
        uint32_t o[9] = { E, E, E, E, E, E, E, E, E };
        uint32_t *row = dst + (size_t)y * 3 * 3 * w + (size_t)x * 3;

        if (B != H && D != F) {
            int bd = B == D, bf = B == F, hd = H == D, hf = H == F;

            if (bd) o[0] = B;
            if ((bd && E != C) || (bf && E != A)) o[1] = B;
            if (bf) o[2] = B;
            if ((bd && E != G) || (hd && E != A)) o[3] = D;
            if ((bf && E != I) || (hf && E != C)) o[5] = F;
            if (hd) o[6] = H;
            if ((hd && E != I) || (hf && E != G)) o[7] = H;
            if (hf) o[8] = H;
        }
        memcpy(row, &o[0], 3 * 4);
        memcpy(row + 3 * w, &o[3], 3 * 4);
        memcpy(row + 6 * w, &o[6], 3 * 4);
    }
}

/* ---- MMPX ----------------------------------------------------------------------------------------- */

/* premultiplied-reverse-alpha luminance: ties go to dark curves on light backgrounds, curves against transparency always */
static int luma(uint32_t C)
{
    int alpha = (int)(C >> 24);

    return (int)(((C >> 16) & 255) + ((C >> 8) & 255) + (C & 255) + 1) * (256 - alpha);
}

#define all_eq2(B, A0, A1)             ((((B) ^ (A0)) | ((B) ^ (A1))) == 0)
#define all_eq3(B, A0, A1, A2)         ((((B) ^ (A0)) | ((B) ^ (A1)) | ((B) ^ (A2))) == 0)
#define all_eq4(B, A0, A1, A2, A3)     ((((B) ^ (A0)) | ((B) ^ (A1)) | ((B) ^ (A2)) | ((B) ^ (A3))) == 0)
#define any_eq3(B, A0, A1, A2)         ((B) == (A0) || (B) == (A1) || (B) == (A2))
#define none_eq2(B, A0, A1)            ((B) != (A0) && (B) != (A1))
#define none_eq4(B, A0, A1, A2, A3)    ((B) != (A0) && (B) != (A1) && (B) != (A2) && (B) != (A3))

static void run_mmpx(int w, int h, uint32_t *dst)
{
    int x, y;

    EACH_PIXEL(x, y) {
            /*    .
             *    P
             *   ABC
             * .QDEFR.
             *   GHI
             *    S
             *    .   */
            uint32_t A = P(x - 1, y - 1), B = P(x, y - 1), C = P(x + 1, y - 1);
            uint32_t D = P(x - 1, y), E = P(x, y), F = P(x + 1, y);
            uint32_t G = P(x - 1, y + 1), H = P(x, y + 1), I = P(x + 1, y + 1);
            uint32_t Q = P(x - 2, y), R = P(x + 2, y);
            uint32_t J = E, K = E, L = E, M = E;

            /* constant 3x3 centres stay as they are */
            if (((A ^ E) | (B ^ E) | (C ^ E) | (D ^ E) | (F ^ E) | (G ^ E) | (H ^ E) | (I ^ E)) != 0) {
                uint32_t Pp = P(x, y - 2), S = P(x, y + 2);
                int Bl = luma(B), Dl = luma(D), El = luma(E), Fl = luma(F), Hl = luma(H);

                /* 1:1 slopes: round corners, keep square ones */
                if ((D == B && D != H && D != F) && (El >= Dl || E == A) && any_eq3(E, A, C, G) && ((El < Dl) || A != D || E != Pp || E != Q)) J = D;
                if ((B == F && B != D && B != H) && (El >= Bl || E == C) && any_eq3(E, A, C, I) && ((El < Bl) || C != B || E != Pp || E != R)) K = B;
                if ((H == D && H != F && H != B) && (El >= Hl || E == G) && any_eq3(E, A, G, I) && ((El < Hl) || G != H || E != S || E != Q)) L = H;
                if ((F == H && F != B && F != D) && (El >= Fl || E == I) && any_eq3(E, C, G, I) && ((El < Fl) || I != H || E != R || E != S)) M = F;

                /* disconnected line intersections */
                if ((E != F && all_eq4(E, C, I, D, Q) && all_eq2(F, B, H)) && (F != P(x + 3, y))) K = M = F;
                if ((E != D && all_eq4(E, A, G, F, R) && all_eq2(D, B, H)) && (D != P(x - 3, y))) J = L = D;
                if ((E != H && all_eq4(E, G, I, B, Pp) && all_eq2(H, D, F)) && (H != P(x, y + 3))) L = M = H;
                if ((E != B && all_eq4(E, A, C, H, S) && all_eq2(B, D, F)) && (B != P(x, y - 3))) J = K = B;

                /* tips of bright triangles on dark backgrounds */
                if (Bl < El && all_eq4(E, G, H, I, S) && none_eq4(E, A, D, C, F)) J = K = B;
                if (Hl < El && all_eq4(E, A, B, C, Pp) && none_eq4(E, D, G, I, F)) L = M = H;
                if (Fl < El && all_eq4(E, A, D, G, Q) && none_eq4(E, B, C, I, H)) K = M = F;
                if (Dl < El && all_eq4(E, C, F, I, R) && none_eq4(E, B, A, G, H)) J = L = D;

                /* 2:1 and 1:2 slopes of constant colour; these extend colours chosen by the rules before */
                if (H != B) {
                    if (H != A && H != E && H != C) {
                        if (all_eq3(H, G, F, R) && none_eq2(H, D, P(x + 2, y - 1))) L = M;
                        if (all_eq3(H, I, D, Q) && none_eq2(H, F, P(x - 2, y - 1))) M = L;
                    }
                    if (B != I && B != G && B != E) {
                        if (all_eq3(B, A, F, R) && none_eq2(B, D, P(x + 2, y + 1))) J = K;
                        if (all_eq3(B, C, D, Q) && none_eq2(B, F, P(x - 2, y + 1))) K = J;
                    }
                }
                if (F != D) {
                    if (D != I && D != E && D != C) {
                        if (all_eq3(D, A, H, S) && none_eq2(D, B, P(x + 1, y + 2))) J = L;
                        if (all_eq3(D, G, B, Pp) && none_eq2(D, H, P(x + 1, y - 2))) L = J;
                    }
                    if (F != E && F != A && F != G) {
                        if (all_eq3(F, C, H, S) && none_eq2(F, B, P(x - 1, y + 2))) K = M;
                        if (all_eq3(F, I, B, Pp) && none_eq2(F, H, P(x - 1, y - 2))) M = K;
                    }
                }
            }
            PUT4(x, y, J, K, L, M);
        }
}

/* ---- bilinear ------------------------------------------------------------------------------------- */

/* JavaScript's Math.round for the non-negative numbers used here */
static int js_round(double v)
{
    double f = floor(v);

    return (int)(v - f >= 0.5 ? f + 1 : f);
}

/* the average of two colours, premultiplied by alpha so that blending towards transparency does not darken */
static uint32_t average2(uint32_t C, uint32_t D)
{
    int Ca, Cb, Cg, Cr, Da, Db, Dg, Dr, Ea, Er, Eg, Eb;

    if ((C | D) == 0)
        return 0;
    if (((C & D) >> 24) == 255)             /* both opaque: the plain average of every byte, rounded down */
        return (C & D) + (((C ^ D) & 0xfefefefeu) >> 1);
    Ca = (int)(C >> 24); Cb = (C >> 16) & 255; Cg = (C >> 8) & 255; Cr = C & 255;
    Da = (int)(D >> 24); Db = (D >> 16) & 255; Dg = (D >> 8) & 255; Dr = D & 255;
    Ea = Ca + Da;
    if (Ca < 255 || Da < 255) {
        double scale = 1.0 / (Ea > 1 ? Ea : 1);

        Er = js_round((Cr * Ca + Dr * Da) * scale); if (Er > 255) Er = 255;
        Eg = js_round((Cg * Ca + Dg * Da) * scale); if (Eg > 255) Eg = 255;
        Eb = js_round((Cb * Ca + Db * Da) * scale); if (Eb > 255) Eb = 255;
    } else {
        Er = (Cr + Dr) >> 1;
        Eg = (Cg + Dg) >> 1;
        Eb = (Cb + Db) >> 1;
    }
    Ea >>= 1;
    return ((uint32_t)Ea << 24) | ((uint32_t)Eb << 16) | ((uint32_t)Eg << 8) | (uint32_t)Er;
}

static uint32_t average4(uint32_t A, uint32_t B, uint32_t C, uint32_t D)
{
    return average2(average2(A, B), average2(C, D));
}

static void run_ubilinear(int w, int h, uint32_t *dst)
{
    int x, y;

    EACH_PIXEL(x, y) {
            uint32_t A = P(x - 1, y - 1), B = P(x, y - 1), C = P(x + 1, y - 1);
            uint32_t D = P(x - 1, y), E = P(x, y), F = P(x + 1, y);
            uint32_t G = P(x - 1, y + 1), H = P(x, y + 1), I = P(x + 1, y + 1);

            PUT4(x, y, average2(E, average4(A, B, D, E)), average2(E, average4(B, C, E, F)),
                 average2(E, average4(D, E, G, H)), average2(E, average4(E, F, H, I)));
        }
}

static void run_bilinear(int w, int h, uint32_t *dst)
{
    int x, y;

    EACH_PIXEL(x, y) {
            uint32_t E = P(x, y), F = P(x + 1, y), H = P(x, y + 1), I = P(x + 1, y + 1);
            uint32_t K = average2(E, F), L = average2(E, H);

            PUT4(x, y, E, K, L, average2(K, average2(H, I)));
        }
}

/* ---- xBR 2x --------------------------------------------------------------------------------------- */

#define XBR_Y 48
#define XBR_U 7
#define XBR_V 6

/* Y U V of every pixel of the padded picture, worked out once per picture (the doubles of xBRjs's getYuv) */
static double pyuv[3][STRIDE * (SC_MAXH + 2 * PAD)];

static void xbr_prepare(int w, int h)
{
    int n = pad_stride * (h + 2 * PAD), i;

    (void)w;
    for (i = 0; i < n; i++) {
        uint32_t c = padbuf[i];
        double r = c & 255, g = (c >> 8) & 255, b = (c >> 16) & 255;

        pyuv[0][i] = r * .299000 + g * .587000 + b * .114000;
        pyuv[1][i] = r * -.168736 + g * -.331264 + b * .500000;
        pyuv[2][i] = r * .500000 + g * -.418688 + b * -.081312;
    }
}

/* yuvDifference and isEqual of xBRjs for the pixels at indexes A and B of the padded picture */
static double yuv_difference(int A, int B, int scale_alpha)
{
    int alphaA = (int)(padbuf[A] >> 24), alphaB = (int)(padbuf[B] >> 24);

    if (alphaA == 0 && alphaB == 0)
        return 0;
    if (!scale_alpha && (alphaA < 255 || alphaB < 255))
        return 1000000;
    if (alphaA == 0 || alphaB == 0)
        return 1000000;
    return fabs(pyuv[0][A] - pyuv[0][B]) * XBR_Y + fabs(pyuv[1][A] - pyuv[1][B]) * XBR_U + fabs(pyuv[2][A] - pyuv[2][B]) * XBR_V;
}

static int is_equal(int A, int B, int scale_alpha)
{
    int alphaA = (int)(padbuf[A] >> 24), alphaB = (int)(padbuf[B] >> 24);

    if (alphaA == 0 && alphaB == 0)
        return 1;
    if (!scale_alpha && (alphaA < 255 || alphaB < 255))
        return 0;
    if (alphaA == 0 || alphaB == 0)
        return 0;
    if (fabs(pyuv[0][A] - pyuv[0][B]) > XBR_Y) return 0;
    if (fabs(pyuv[1][A] - pyuv[1][B]) > XBR_U) return 0;
    if (fabs(pyuv[2][A] - pyuv[2][B]) > XBR_V) return 0;
    return 1;
}

static uint32_t pixel_interpolate(uint32_t A, uint32_t B, int q1, int q2)
{
    int alphaA = (int)(A >> 24), alphaB = (int)(B >> 24);
    double r, g, b, a;

    if (alphaA == 0) {
        r = B & 255; g = (B >> 8) & 255; b = (B >> 16) & 255;
    } else if (alphaB == 0) {
        r = A & 255; g = (A >> 8) & 255; b = (A >> 16) & 255;
    } else {
        r = (double)(q2 * (int)(B & 255) + q1 * (int)(A & 255)) / (q1 + q2);
        g = (double)(q2 * (int)((B >> 8) & 255) + q1 * (int)((A >> 8) & 255)) / (q1 + q2);
        b = (double)(q2 * (int)((B >> 16) & 255) + q1 * (int)((A >> 16) & 255)) / (q1 + q2);
    }
    a = (double)(q2 * alphaB + q1 * alphaA) / (q1 + q2);
    return (uint32_t)(int)r | ((uint32_t)(int)g << 8) | ((uint32_t)(int)b << 16) | ((uint32_t)(int)a << 24);
}

static uint32_t blend32(uint32_t dst, uint32_t src, int blend)   { return blend ? pixel_interpolate(dst, src, 7, 1) : dst; }
static uint32_t blend64(uint32_t dst, uint32_t src, int blend)   { return blend ? pixel_interpolate(dst, src, 3, 1) : dst; }
static uint32_t blend128(uint32_t dst, uint32_t src, int blend)  { return blend ? pixel_interpolate(dst, src, 1, 1) : dst; }
static uint32_t blend192(uint32_t dst, uint32_t src, int blend)  { return blend ? pixel_interpolate(dst, src, 1, 3) : src; }
static uint32_t blend224(uint32_t dst, uint32_t src, int blend)  { return blend ? pixel_interpolate(dst, src, 1, 7) : src; }

/* kernel2Xv5 of xBRjs: one corner of the pixel; n1 n2 n3 are the three output pixels it may change.  The pixels around
 * it are given as indexes into the padded picture. */
static void xbr_kernel(int pe, int pi, int ph, int pf, int pg, int pc, int pd, int pb,
                       int f4, int i4, int h5, int i5, uint32_t *n1, uint32_t *n2, uint32_t *n3, int blend, int sa)
{
    double e, i;
    uint32_t px;

    if (!(padbuf[pe] != padbuf[ph] && padbuf[pe] != padbuf[pf]))
        return;
    e = (yuv_difference(pe, pc, sa) + yuv_difference(pe, pg, sa) + yuv_difference(pi, h5, sa) + yuv_difference(pi, f4, sa))
        + (double)((int)yuv_difference(ph, pf, 0) << 2);
    i = (yuv_difference(ph, pd, sa) + yuv_difference(ph, i5, sa) + yuv_difference(pf, i4, sa) + yuv_difference(pf, pb, sa))
        + (double)((int)yuv_difference(pe, pi, sa) << 2);
    px = (yuv_difference(pe, pf, sa) <= yuv_difference(pe, ph, sa)) ? padbuf[pf] : padbuf[ph];

    if ((e < i) && ((!is_equal(pf, pb, sa) && !is_equal(ph, pd, sa)) ||
                    (is_equal(pe, pi, sa) && (!is_equal(pf, i4, sa) && !is_equal(ph, i5, sa))) ||
                    is_equal(pe, pg, sa) || is_equal(pe, pc, sa))) {
        double ke = yuv_difference(pf, pg, sa), ki = yuv_difference(ph, pc, sa);
        int ke1 = (int)ke << 1, ki1 = (int)ki << 1;
        int ex2 = (padbuf[pe] != padbuf[pc] && padbuf[pb] != padbuf[pc]);
        int ex3 = (padbuf[pe] != padbuf[pg] && padbuf[pd] != padbuf[pg]);

        if ((ke1 <= ki && ex3) || (ke >= ki1 && ex2)) {
            if (ke1 <= ki && ex3) {                 /* left2_2X */
                *n3 = blend192(*n3, px, blend);
                *n2 = blend64(*n2, px, blend);
            }
            if (ke >= ki1 && ex2) {                 /* up2_2X */
                *n3 = blend192(*n3, px, blend);
                *n1 = blend64(*n1, px, blend);
            }
        } else {
            *n3 = blend128(*n3, px, blend);         /* dia_2X */
        }
    } else if (e <= i) {
        *n3 = blend64(*n3, px, blend);
    }
}

static void run_xbr(int w, int h, uint32_t *dst, int blend)
{
    int x, y;
    const int sa = 1;               /* scalepix scales the alpha too */
    const int s = pad_stride;

    xbr_prepare(w, h);
    EACH_PIXEL(x, y) {
        int pe = (y + PAD) * s + x + PAD;
        int a1 = pe - 2 * s - 1, b1 = pe - 2 * s, c1 = pe - 2 * s + 1;
        int a0 = pe - s - 2, pa = pe - s - 1, pb = pe - s, pc = pe - s + 1, c4 = pe - s + 2;
        int d0 = pe - 2, pd = pe - 1, pf = pe + 1, f4 = pe + 2;
        int g0 = pe + s - 2, pg = pe + s - 1, ph = pe + s, pi = pe + s + 1, i4 = pe + s + 2;
        int g5 = pe + 2 * s - 1, h5 = pe + 2 * s, i5 = pe + 2 * s + 1;
        uint32_t e0 = padbuf[pe], e1 = e0, e2 = e0, e3 = e0;

        xbr_kernel(pe, pi, ph, pf, pg, pc, pd, pb, f4, i4, h5, i5, &e1, &e2, &e3, blend, sa);
        xbr_kernel(pe, pc, pf, pb, pi, pa, ph, pd, b1, c1, f4, c4, &e0, &e3, &e1, blend, sa);
        xbr_kernel(pe, pa, pb, pd, pc, pg, pf, ph, d0, a0, b1, a1, &e2, &e1, &e0, blend, sa);
        xbr_kernel(pe, pg, pd, ph, pa, pi, pb, pf, h5, g5, d0, g0, &e3, &e0, &e2, blend, sa);
        PUT4(x, y, e0, e1, e2, e3);
    }
}

/* ---- Eagle, 2xSaI, Super 2xSaI, Super Eagle -------------------------------------------------------- */

/* The weighted average of up to four colours, for the SaI family.  With every colour opaque it is the average of each channel
 * rounded down, which is what the interpolation macros of DOSBox's render_scalers.cpp give on 32-bit pixels (their weights
 * add up to 2, 4 or 8, so the division of the packed channels is exact per channel); transparent colours count in
 * proportion to their alpha, so that blending towards nothing does not darken. */
static uint32_t mixn(const uint32_t *c, const unsigned *wt, int n)
{
    unsigned wsum = 0, asum = 0, rs = 0, gs = 0, bs = 0;
    int i, opaque = 1;

    for (i = 0; i < n; i++) {
        wsum += wt[i];
        if ((c[i] >> 24) != 255)
            opaque = 0;
    }
    if (opaque) {
        for (i = 0; i < n; i++) {
            rs += (c[i] & 255) * wt[i];
            gs += ((c[i] >> 8) & 255) * wt[i];
            bs += ((c[i] >> 16) & 255) * wt[i];
        }
        return 0xff000000u | ((bs / wsum) << 16) | ((gs / wsum) << 8) | (rs / wsum);
    }
    for (i = 0; i < n; i++) {
        unsigned a = c[i] >> 24, aw = a * wt[i];

        asum += aw;
        rs += (c[i] & 255) * aw;
        gs += ((c[i] >> 8) & 255) * aw;
        bs += ((c[i] >> 16) & 255) * aw;
    }
    if (asum == 0)
        return 0;
    return ((asum / wsum) << 24) | ((bs / asum) << 16) | ((gs / asum) << 8) | (rs / asum);
}

static uint32_t mix2(uint32_t a, uint32_t b, unsigned wa, unsigned wb)
{
    const uint32_t c[2] = { a, b };
    const unsigned w[2] = { wa, wb };

    return mixn(c, w, 2);
}

static uint32_t mix3(uint32_t a, uint32_t b, uint32_t d, unsigned wa, unsigned wb, unsigned wd)
{
    const uint32_t c[3] = { a, b, d };
    const unsigned w[3] = { wa, wb, wd };

    return mixn(c, w, 3);
}

static uint32_t mix4(uint32_t a, uint32_t b, uint32_t d, uint32_t e)
{
    const uint32_t c[4] = { a, b, d, e };
    static const unsigned w[4] = { 1, 1, 1, 1 };

    return mixn(c, w, 4);
}

/* Eagle 2x (Dirk Stevens): a corner of the output takes the colour of the three pixels around that corner when they
 * agree with each other, and is the centre pixel otherwise.
 *
 *     S T U
 *     V C W    ->   1 2
 *     X Y Z         3 4                                                                                     */
static void run_eagle(int w, int h, uint32_t *dst)
{
    int x, y;

    EACH_PIXEL(x, y) {
        uint32_t S = P(x - 1, y - 1), T = P(x, y - 1), U = P(x + 1, y - 1);
        uint32_t V = P(x - 1, y), C = P(x, y), W = P(x + 1, y);
        uint32_t X = P(x - 1, y + 1), Y = P(x, y + 1), Z = P(x + 1, y + 1);
        uint32_t J = C, K = C, L = C, M = C;

        if (V == S && S == T) J = S;
        if (T == U && U == W) K = U;
        if (V == X && X == Y) L = X;
        if (W == Z && Z == Y) M = Z;
        PUT4(x, y, J, K, L, M);
    }
}

/* Which side the line through A, B, C, D leans to: +1, -1 or 0 (GetResult of the original). */
static int sai_result(uint32_t A, uint32_t B, uint32_t C, uint32_t D)
{
    static const int rmap[3][3] = { { 0, 0, -1 }, { 0, 0, -1 }, { 1, 1, 0 } };
    int ac = A == C, bc = B == C, ad = A == D, bd = B == D;
    int x = ac + ad, y = (bc && !ac) + (bd && !ad);

    return rmap[y][x];
}

/* 2xSaI, Super 2xSaI and Super Eagle by Derek Liauw Kie Fa ("Kreed"), in the form DOSBox's render_templates_sai.h has
 * them.  The pixels around C4 are named as there:
 *
 *     C0 C1 C2 D3
 *     C3 C4 C5 D4
 *     C6 C7 C8 D5
 *     D0 D1 D2 D6                                                                                           */
static void run_sai(int w, int h, uint32_t *dst, int which)
{
    int x, y;

    EACH_PIXEL(x, y) {
        uint32_t C0 = P(x - 1, y - 1), C1 = P(x, y - 1), C2 = P(x + 1, y - 1), D3 = P(x + 2, y - 1);
        uint32_t C3 = P(x - 1, y), C4 = P(x, y), C5 = P(x + 1, y), D4 = P(x + 2, y);
        uint32_t C6 = P(x - 1, y + 1), C7 = P(x, y + 1), C8 = P(x + 1, y + 1), D5 = P(x + 2, y + 1);
        uint32_t D0 = P(x - 1, y + 2), D1 = P(x, y + 2), D2 = P(x + 1, y + 2), D6 = P(x + 2, y + 2);
        uint32_t line0[2], line1[2];            /* the two rows of the four output pixels */

        if (which == SC_SUPER2XSAI) {
            if (C7 == C5 && C4 != C8) {
                line1[1] = line0[1] = C7;
            } else if (C4 == C8 && C7 != C5) {
                line1[1] = line0[1] = C4;
            } else if (C4 == C8 && C7 == C5) {
                int r = 0;

                r += sai_result(C5, C4, C6, D1);
                r += sai_result(C5, C4, C3, C1);
                r += sai_result(C5, C4, D2, D5);
                r += sai_result(C5, C4, C2, D4);
                if (r > 0)
                    line1[1] = line0[1] = C5;
                else if (r < 0)
                    line1[1] = line0[1] = C4;
                else
                    line1[1] = line0[1] = mix2(C4, C5, 1, 1);
            } else {
                if (C5 == C8 && C8 == D1 && C7 != D2 && C8 != D0)
                    line1[1] = mix2(C8, C7, 3, 1);
                else if (C4 == C7 && C7 == D2 && D1 != C8 && C7 != D6)
                    line1[1] = mix2(C7, C8, 3, 1);
                else
                    line1[1] = mix2(C7, C8, 1, 1);

                if (C5 == C8 && C5 == C1 && C4 != C2 && C5 != C0)
                    line0[1] = mix2(C5, C4, 3, 1);
                else if (C4 == C7 && C4 == C2 && C1 != C5 && C4 != D3)
                    line0[1] = mix2(C4, C5, 3, 1);
                else
                    line0[1] = mix2(C4, C5, 1, 1);
            }

            if (C4 == C8 && C7 != C5 && C3 == C4 && C4 != D2)
                line1[0] = mix2(C7, C4, 1, 1);
            else if (C4 == C6 && C5 == C4 && C3 != C7 && C4 != D0)
                line1[0] = mix2(C7, C4, 1, 1);
            else
                line1[0] = C7;

            if (C7 == C5 && C4 != C8 && C6 == C7 && C7 != C2)
                line0[0] = mix2(C7, C4, 1, 1);
            else if (C3 == C7 && C8 == C7 && C6 != C4 && C7 != C0)
                line0[0] = mix2(C7, C4, 1, 1);
            else
                line0[0] = C4;
        } else if (which == SC_SUPEREAGLE) {
            if (C4 != C8) {
                if (C7 == C5) {
                    line0[1] = line1[0] = C7;
                    if (C6 == C7 || C5 == C2)
                        line0[0] = mix2(C7, C4, 3, 1);
                    else
                        line0[0] = mix2(C4, C5, 1, 1);
                    if (C5 == D4 || C7 == D1)
                        line1[1] = mix2(C7, C8, 3, 1);
                    else
                        line1[1] = mix2(C7, C8, 1, 1);
                } else {
                    line1[1] = mix3(C8, C7, C5, 6, 1, 1);
                    line0[0] = mix3(C4, C7, C5, 6, 1, 1);
                    line1[0] = mix3(C7, C4, C8, 6, 1, 1);
                    line0[1] = mix3(C5, C4, C8, 6, 1, 1);
                }
            } else {
                if (C7 != C5) {
                    line1[1] = line0[0] = C4;
                    if (C1 == C4 || C8 == D5)
                        line0[1] = mix2(C4, C5, 3, 1);
                    else
                        line0[1] = mix2(C4, C5, 1, 1);
                    if (C8 == D2 || C3 == C4)
                        line1[0] = mix2(C4, C7, 3, 1);
                    else
                        line1[0] = mix2(C7, C8, 1, 1);
                } else {
                    int r = 0;

                    r += sai_result(C5, C4, C6, D1);
                    r += sai_result(C5, C4, C3, C1);
                    r += sai_result(C5, C4, D2, D5);
                    r += sai_result(C5, C4, C2, D4);
                    if (r > 0) {
                        line0[1] = line1[0] = C7;
                        line0[0] = line1[1] = mix2(C4, C5, 1, 1);
                    } else if (r < 0) {
                        line1[1] = line0[0] = C4;
                        line0[1] = line1[0] = mix2(C4, C5, 1, 1);
                    } else {
                        line1[1] = line0[0] = C4;
                        line0[1] = line1[0] = C7;
                    }
                }
            }
        } else {                                /* SC_2XSAI */
            if (C4 == C8 && C5 != C7) {
                if ((C4 == C1 && C5 == D5) || (C4 == C7 && C4 == C2 && C5 != C1 && C5 == D3))
                    line0[1] = C4;
                else
                    line0[1] = mix2(C4, C5, 1, 1);
                if ((C4 == C3 && C7 == D2) || (C4 == C5 && C4 == C6 && C3 != C7 && C7 == D0))
                    line1[0] = C4;
                else
                    line1[0] = mix2(C4, C7, 1, 1);
                line1[1] = C4;
            } else if (C5 == C7 && C4 != C8) {
                if ((C5 == C2 && C4 == C6) || (C5 == C1 && C5 == C8 && C4 != C2 && C4 == C0))
                    line0[1] = C5;
                else
                    line0[1] = mix2(C4, C5, 1, 1);
                if ((C7 == C6 && C4 == C2) || (C7 == C3 && C7 == C8 && C4 != C6 && C4 == C0))
                    line1[0] = C7;
                else
                    line1[0] = mix2(C4, C7, 1, 1);
                line1[1] = C5;
            } else if (C4 == C8 && C5 == C7) {
                if (C4 == C5) {
                    line0[1] = line1[0] = line1[1] = C4;
                } else {
                    int r = 0;

                    r += sai_result(C4, C5, C3, C1);
                    r -= sai_result(C5, C4, D4, C2);
                    r -= sai_result(C5, C4, C6, D1);
                    r += sai_result(C4, C5, D5, D2);
                    if (r > 0)
                        line1[1] = C4;
                    else if (r < 0)
                        line1[1] = C5;
                    else
                        line1[1] = mix4(C4, C5, C7, C8);
                    line1[0] = mix2(C4, C7, 1, 1);
                    line0[1] = mix2(C4, C5, 1, 1);
                }
            } else {
                line1[1] = mix4(C4, C5, C7, C8);
                if (C4 == C7 && C4 == C2 && C5 != C1 && C5 == D3)
                    line0[1] = C4;
                else if (C5 == C1 && C5 == C8 && C4 != C2 && C4 == C0)
                    line0[1] = C5;
                else
                    line0[1] = mix2(C4, C5, 1, 1);
                if (C4 == C5 && C4 == C6 && C3 != C7 && C7 == D0)
                    line1[0] = C4;
                else if (C7 == C3 && C7 == C8 && C4 != C6 && C4 == C0)
                    line1[0] = C7;
                else
                    line1[0] = mix2(C4, C7, 1, 1);
            }
            line0[0] = C4;
        }
        PUT4(x, y, line0[0], line0[1], line1[0], line1[1]);
    }
}

/* ---- hq2x ----------------------------------------------------------------------------------------- */

/* The colour of hqx's RGBtoYUV (y << 16 | u << 8 | v) for a colour, remembered: a picture has few colours (the
 * game's palette has 256) and the hq2x cases ask for the same ones over and over.  It is a pure function of the colour,
 * so remembering it does not change a result. */
typedef struct {
    uint32_t key;
    int valid;
    int hq;
} ycolor_t;

static ycolor_t ycache[2048];

static const ycolor_t *ycolor(uint32_t c)
{
    uint32_t k = c & 0xffffffu;
    ycolor_t *e = &ycache[(k * 2654435761u) >> 21];

    if (!e->valid || e->key != k) {
        /* The pixels are 0xAABBGGRR (a canvas's bytes): the red is in bits 0-7 and the blue in bits 16-23.  The JavaScript this was ported from (and js-hqx)
         * read them the other way round, which made the colour test see red as blue; hqx's own C code, with its 0x00RRGGBB pixels, reads them as here (the
         * pictures of the two are the same: wasm/tools/hqx-compare.mjs). */
        int hr = k & 255, hg = (k >> 8) & 255, hb = (k >> 16) & 255;

        e->key = k;
        e->valid = 1;
        e->hq = (int)floor(.299 * hr + .587 * hg + .114 * hb) << 16 |
                (int)floor(-.169 * hr - .331 * hg + .5 * hb + 128) << 8 |
                (int)floor(.5 * hr - .419 * hg - .081 * hb + 128);
    }
    return e;
}

/* The mixing functions and the colour test of the JavaScript port, bit for bit (including how its signed shifts treat
 * the alpha byte). */
#define ALPHA(c, sh) ((int64_t)((int32_t)((c) & 0xff000000u) >> (sh)))
#define ALPHA_OUT(sum) ((uint32_t)(int64_t)(sum) & 0xff000000u)

/* The alpha part of a mix of pixels whose alphas are not all the same, in a function of its own that is never inlined: it is rare (the game's pictures never need it), and
 * pasted into every one of the thousands of mixes of hq3x and hq4x it was half a megabyte of code. */
static __attribute__((noinline)) uint32_t Mix3To1_alpha(uint32_t c1, uint32_t c2)
{
    return ALPHA_OUT(3 * ALPHA(c1, 2) + ALPHA(c2, 2));
}

static uint32_t Mix3To1(uint32_t c1, uint32_t c2)
{
    if (c1 == c2)
        return c1;
    return ((3 * (c1 & 0xff00) + (c2 & 0xff00)) >> 2 & 0xff00)
         | ((3 * (c1 & 0xff00ff) + (c2 & 0xff00ff)) >> 2 & 0xff00ff)
         | (((((c1) ^ (c2)) & 0xff000000u) == 0) ? (c1 & 0xff000000u) : Mix3To1_alpha(c1, c2));
}

static __attribute__((noinline)) uint32_t Mix2To1To1_alpha(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ALPHA_OUT(2 * ALPHA(c1, 2) + ALPHA(c2, 2) + ALPHA(c3, 2));
}

static uint32_t Mix2To1To1(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ((2 * (c1 & 0xff00) + (c2 & 0xff00) + (c3 & 0xff00)) >> 2 & 0xff00)
         | ((2 * (c1 & 0xff00ff) + (c2 & 0xff00ff) + (c3 & 0xff00ff)) >> 2 & 0xff00ff)
         | ((((((c1) ^ (c2)) | ((c1) ^ (c3))) & 0xff000000u) == 0) ? (c1 & 0xff000000u) : Mix2To1To1_alpha(c1, c2, c3));
}

static __attribute__((noinline)) uint32_t Mix4To2To1_alpha(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ALPHA_OUT(5 * ALPHA(c1, 3) + 2 * ALPHA(c2, 3) + ALPHA(c3, 3));
}

static uint32_t Mix4To2To1(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ((5 * (c1 & 0xff00) + 2 * (c2 & 0xff00) + (c3 & 0xff00)) >> 3 & 0xff00)
         | ((5 * (c1 & 0xff00ff) + 2 * (c2 & 0xff00ff) + (c3 & 0xff00ff)) >> 3 & 0xff00ff)
         | ((((((c1) ^ (c2)) | ((c1) ^ (c3))) & 0xff000000u) == 0) ? (c1 & 0xff000000u) : Mix4To2To1_alpha(c1, c2, c3));
}

static __attribute__((noinline)) uint32_t Mix6To1To1_alpha(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ALPHA_OUT(6 * ALPHA(c1, 3) + ALPHA(c2, 3) + ALPHA(c3, 3));
}

static uint32_t Mix6To1To1(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ((6 * (c1 & 0xff00) + (c2 & 0xff00) + (c3 & 0xff00)) >> 3 & 0xff00)
         | ((6 * (c1 & 0xff00ff) + (c2 & 0xff00ff) + (c3 & 0xff00ff)) >> 3 & 0xff00ff)
         | ((((((c1) ^ (c2)) | ((c1) ^ (c3))) & 0xff000000u) == 0) ? (c1 & 0xff000000u) : Mix6To1To1_alpha(c1, c2, c3));
}

static __attribute__((noinline)) uint32_t Mix2To3To3_alpha(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ALPHA_OUT(2 * ALPHA(c1, 3) + 3 * ALPHA(c2, 3) + 3 * ALPHA(c3, 3));
}

static uint32_t Mix2To3To3(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ((2 * (c1 & 0xff00) + 3 * (c2 & 0xff00) + 3 * (c3 & 0xff00)) >> 3 & 0xff00)
         | ((2 * (c1 & 0xff00ff) + 3 * (c2 & 0xff00ff) + 3 * (c3 & 0xff00ff)) >> 3 & 0xff00ff)
         | ((((((c1) ^ (c2)) | ((c1) ^ (c3))) & 0xff000000u) == 0) ? (c1 & 0xff000000u) : Mix2To3To3_alpha(c1, c2, c3));
}

static __attribute__((noinline)) uint32_t Mix14To1To1_alpha(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ALPHA_OUT(14 * ALPHA(c1, 4) + ALPHA(c2, 4) + ALPHA(c3, 4));
}

static uint32_t Mix14To1To1(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ((14 * (c1 & 0xff00) + (c2 & 0xff00) + (c3 & 0xff00)) >> 4 & 0xff00)
         | ((14 * (c1 & 0xff00ff) + (c2 & 0xff00ff) + (c3 & 0xff00ff)) >> 4 & 0xff00ff)
         | ((((((c1) ^ (c2)) | ((c1) ^ (c3))) & 0xff000000u) == 0) ? (c1 & 0xff000000u) : Mix14To1To1_alpha(c1, c2, c3));
}

/* The mixes that only hq3x and hq4x use (the Interp3, Interp4, Interp5 and Interp8 of hqx), made like the ones above. */
static __attribute__((noinline)) uint32_t Mix7To1_alpha(uint32_t c1, uint32_t c2)
{
    return ALPHA_OUT(7 * ALPHA(c1, 3) + ALPHA(c2, 3));
}

static uint32_t Mix7To1(uint32_t c1, uint32_t c2)
{
    if (c1 == c2)
        return c1;
    return ((7 * (c1 & 0xff00) + (c2 & 0xff00)) >> 3 & 0xff00)
         | ((7 * (c1 & 0xff00ff) + (c2 & 0xff00ff)) >> 3 & 0xff00ff)
         | (((((c1) ^ (c2)) & 0xff000000u) == 0) ? (c1 & 0xff000000u) : Mix7To1_alpha(c1, c2));
}

static __attribute__((noinline)) uint32_t Mix2To7To7_alpha(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ALPHA_OUT(2 * ALPHA(c1, 4) + 7 * ALPHA(c2, 4) + 7 * ALPHA(c3, 4));
}

static uint32_t Mix2To7To7(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ((2 * (c1 & 0xff00) + 7 * (c2 & 0xff00) + 7 * (c3 & 0xff00)) >> 4 & 0xff00)
         | ((2 * (c1 & 0xff00ff) + 7 * (c2 & 0xff00ff) + 7 * (c3 & 0xff00ff)) >> 4 & 0xff00ff)
         | ((((((c1) ^ (c2)) | ((c1) ^ (c3))) & 0xff000000u) == 0) ? (c1 & 0xff000000u) : Mix2To7To7_alpha(c1, c2, c3));
}

static __attribute__((noinline)) uint32_t Mix1To1_alpha(uint32_t c1, uint32_t c2)
{
    return ALPHA_OUT(ALPHA(c1, 1) + ALPHA(c2, 1));
}

static uint32_t Mix1To1(uint32_t c1, uint32_t c2)
{
    if (c1 == c2)
        return c1;
    return (((c1 & 0xff00) + (c2 & 0xff00)) >> 1 & 0xff00)
         | (((c1 & 0xff00ff) + (c2 & 0xff00ff)) >> 1 & 0xff00ff)
         | (((((c1) ^ (c2)) & 0xff000000u) == 0) ? (c1 & 0xff000000u) : Mix1To1_alpha(c1, c2));
}

static __attribute__((noinline)) uint32_t Mix5To3_alpha(uint32_t c1, uint32_t c2)
{
    return ALPHA_OUT(5 * ALPHA(c1, 3) + 3 * ALPHA(c2, 3));
}

static uint32_t Mix5To3(uint32_t c1, uint32_t c2)
{
    if (c1 == c2)
        return c1;
    return ((5 * (c1 & 0xff00) + 3 * (c2 & 0xff00)) >> 3 & 0xff00)
         | ((5 * (c1 & 0xff00ff) + 3 * (c2 & 0xff00ff)) >> 3 & 0xff00ff)
         | (((((c1) ^ (c2)) & 0xff000000u) == 0) ? (c1 & 0xff000000u) : Mix5To3_alpha(c1, c2));
}

/* hqx's thresholds: 48 for y, 7 for u, 6 for v, and 0 for alpha (any other alpha is another colour).  yuv1 and yuv2 are the YUV of c1 and c2 (see yplane). */
static inline int diffy_opaque(int yuv1, int yuv2, uint32_t c1, uint32_t c2)    /* (the pictures that have no transparency: the alpha is the same) */
{
    (void)c1;
    (void)c2;
    return abs((yuv1 & 0xff0000) - (yuv2 & 0xff0000)) > (48 << 16) ||
           abs((yuv1 & 0xff00) - (yuv2 & 0xff00)) > (7 << 8) ||
           abs((yuv1 & 255) - (yuv2 & 255)) > 6;
}

static inline int diffy_alpha(int yuv1, int yuv2, uint32_t c1, uint32_t c2)
{
    return abs((yuv1 & 0xff0000) - (yuv2 & 0xff0000)) > (48 << 16) ||
           abs((yuv1 & 0xff00) - (yuv2 & 0xff00)) > (7 << 8) ||
           abs((yuv1 & 255) - (yuv2 & 255)) > 6 ||
           ((c1 ^ c2) & 0xff000000u) != 0;
}

/* The YUV of every pixel of the padded picture, worked out once for the picture (a run of the same colour, which is most of a game's picture, costs one comparison):
 * the colour test used to look the YUV of both colours up again each time it was asked, up to ten times for a pixel. */
static int yplane[STRIDE * (SC_MAXH + 2 * PAD)];

static void hq_prepare(int h)
{
    int n = pad_stride * (h + 2 * PAD), i, lasty = 0;
    uint32_t last = 0xffffffffu;                       /* (no colour: they are masked to 24 bits) */

    for (i = 0; i < n; i++) {
        uint32_t c = padbuf[i] & 0xffffffu;

        if (c != last) {
            last = c;
            lasty = ycolor(c)->hq;
        }
        yplane[i] = lasty;
    }
}
#define Y(x, y) (yplane[((y) + PAD) * pad_stride + (x) + PAD])

/* the mixes for a picture that has no transparency: the same colours as the ones above, the alpha 0xff */
static uint32_t Mix3To1_o(uint32_t c1, uint32_t c2)
{
    if (c1 == c2)
        return c1;
    return ((3 * (c1 & 0xff00) + (c2 & 0xff00)) >> 2 & 0xff00)
         | ((3 * (c1 & 0xff00ff) + (c2 & 0xff00ff)) >> 2 & 0xff00ff)
         | 0xff000000u;
}

static uint32_t Mix2To1To1_o(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ((2 * (c1 & 0xff00) + (c2 & 0xff00) + (c3 & 0xff00)) >> 2 & 0xff00)
         | ((2 * (c1 & 0xff00ff) + (c2 & 0xff00ff) + (c3 & 0xff00ff)) >> 2 & 0xff00ff)
         | 0xff000000u;
}

static uint32_t Mix4To2To1_o(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ((5 * (c1 & 0xff00) + 2 * (c2 & 0xff00) + (c3 & 0xff00)) >> 3 & 0xff00)
         | ((5 * (c1 & 0xff00ff) + 2 * (c2 & 0xff00ff) + (c3 & 0xff00ff)) >> 3 & 0xff00ff)
         | 0xff000000u;
}

static uint32_t Mix6To1To1_o(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ((6 * (c1 & 0xff00) + (c2 & 0xff00) + (c3 & 0xff00)) >> 3 & 0xff00)
         | ((6 * (c1 & 0xff00ff) + (c2 & 0xff00ff) + (c3 & 0xff00ff)) >> 3 & 0xff00ff)
         | 0xff000000u;
}

static uint32_t Mix2To3To3_o(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ((2 * (c1 & 0xff00) + 3 * (c2 & 0xff00) + 3 * (c3 & 0xff00)) >> 3 & 0xff00)
         | ((2 * (c1 & 0xff00ff) + 3 * (c2 & 0xff00ff) + 3 * (c3 & 0xff00ff)) >> 3 & 0xff00ff)
         | 0xff000000u;
}

static uint32_t Mix14To1To1_o(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ((14 * (c1 & 0xff00) + (c2 & 0xff00) + (c3 & 0xff00)) >> 4 & 0xff00)
         | ((14 * (c1 & 0xff00ff) + (c2 & 0xff00ff) + (c3 & 0xff00ff)) >> 4 & 0xff00ff)
         | 0xff000000u;
}

static uint32_t Mix7To1_o(uint32_t c1, uint32_t c2)
{
    if (c1 == c2)
        return c1;
    return ((7 * (c1 & 0xff00) + (c2 & 0xff00)) >> 3 & 0xff00)
         | ((7 * (c1 & 0xff00ff) + (c2 & 0xff00ff)) >> 3 & 0xff00ff)
         | 0xff000000u;
}

static uint32_t Mix2To7To7_o(uint32_t c1, uint32_t c2, uint32_t c3)
{
    return ((2 * (c1 & 0xff00) + 7 * (c2 & 0xff00) + 7 * (c3 & 0xff00)) >> 4 & 0xff00)
         | ((2 * (c1 & 0xff00ff) + 7 * (c2 & 0xff00ff) + 7 * (c3 & 0xff00ff)) >> 4 & 0xff00ff)
         | 0xff000000u;
}

static uint32_t Mix1To1_o(uint32_t c1, uint32_t c2)
{
    if (c1 == c2)
        return c1;
    return (((c1 & 0xff00) + (c2 & 0xff00)) >> 1 & 0xff00)
         | (((c1 & 0xff00ff) + (c2 & 0xff00ff)) >> 1 & 0xff00ff)
         | 0xff000000u;
}

static uint32_t Mix5To3_o(uint32_t c1, uint32_t c2)
{
    if (c1 == c2)
        return c1;
    return ((5 * (c1 & 0xff00) + 3 * (c2 & 0xff00)) >> 3 & 0xff00)
         | ((5 * (c1 & 0xff00ff) + 3 * (c2 & 0xff00ff)) >> 3 & 0xff00ff)
         | 0xff000000u;
}

/* Whether no pixel of the picture is transparent in any way: its alpha byte is 0xff everywhere (the game's pictures are).  Then the mixes and the colour test need not look at alpha. */
static int hq_opaque(int h)
{
    int n = pad_stride * (h + 2 * PAD), i;
    uint32_t all = 0xffffffffu;

    for (i = 0; i < n; i++)
        all &= padbuf[i];
    return (all >> 24) == 0xff;
}

/* The runners, once for each kind of picture.  (A macro that the include undefines is defined again before the second pass.) */
#define Mix3To1 Mix3To1_o
#define Mix2To1To1 Mix2To1To1_o
#define Mix4To2To1 Mix4To2To1_o
#define Mix6To1To1 Mix6To1To1_o
#define Mix2To3To3 Mix2To3To3_o
#define Mix14To1To1 Mix14To1To1_o
#define Mix7To1 Mix7To1_o
#define Mix2To7To7 Mix2To7To7_o
#define Mix1To1 Mix1To1_o
#define Mix5To3 Mix5To3_o
#define HQ_DIFFY diffy_opaque
#define RUN2 run_hq2x_opaque
#define RUN3 run_hq3x_opaque
#define RUN4 run_hq4x_opaque
#include "hq_run.inc"
#undef Mix3To1
#undef Mix2To1To1
#undef Mix4To2To1
#undef Mix6To1To1
#undef Mix2To3To3
#undef Mix14To1To1
#undef Mix7To1
#undef Mix2To7To7
#undef Mix1To1
#undef Mix5To3
#undef HQ_DIFFY
#undef RUN2
#undef RUN3
#undef RUN4
#define HQ_ALL
#define HQ_DIFFY diffy_alpha
#define RUN2 run_hq2x_alpha
#define RUN3 run_hq3x_alpha
#define RUN4 run_hq4x_alpha
#include "hq_run.inc"
#undef HQ_ALL
#undef HQ_DIFFY
#undef RUN2
#undef RUN3
#undef RUN4

/* hq2x has a runner for pictures without transparency (the game's), which is a third faster; hq3x and hq4x have one only: a copy of them would add half a megabyte to the module for a seventh of the time. */
static void run_hq2x(int width, int height, uint32_t *dp)
{
    hq_prepare(height);
    if (hq_opaque(height))
        run_hq2x_opaque(width, height, dp);
    else
        run_hq2x_alpha(width, height, dp);
}

static void run_hq3x(int width, int height, uint32_t *dp)
{
    hq_prepare(height);
    run_hq3x_alpha(width, height, dp);
}

static void run_hq4x(int width, int height, uint32_t *dp)
{
    hq_prepare(height);
    run_hq4x_alpha(width, height, dp);
}

/* ---- cleanEdge -------------------------------------------------------------------------------------------- */

/* cleanEdge by torcado (https://torcado.com/cleanEdge/, MIT, Copyright (c) 2022 torcado): a pixel art upscaler for clean rotations
 * and scaling.  For every pixel of the result it looks at the pixel the result pixel is in and its neighbours (which are taken from the
 * quadrant of the pixel it is in), and checks three "slices" (the corner, the back and the up one) that can reach into this quadrant:
 * where the colours of the neighbours make a diagonal edge, a 2:1 slope or a corner, the pixel takes the colour of the side of a line
 * that it is on.  This is the shader (cleanEdge.gdshader of the gist, in float arithmetic like the card's) for a 2x result, which puts
 * the result pixels at (0.25 or 0.75, 0.25 or 0.75) in their pixel, with its defaults: SLOPE and CLEANUP on, white as the colour
 * with the highest priority, a similar colour threshold of 0 (only the same colours are similar), a line width of 1. */

typedef struct {
    float r, g, b, a;                       /* 0..1, as a texture is read */
    uint32_t raw;
} cev;

static cev pcol[STRIDE * (SC_MAXH + 2 * PAD)];

static void cleanedge_prepare(int w, int h)
{
    int n = pad_stride * (h + 2 * PAD), i;

    (void)w;
    for (i = 0; i < n; i++) {
        uint32_t c = padbuf[i];

        pcol[i].raw = c;
        pcol[i].r = (float)(c & 255) / 255.0f;
        pcol[i].g = (float)((c >> 8) & 255) / 255.0f;
        pcol[i].b = (float)((c >> 16) & 255) / 255.0f;
        pcol[i].a = (float)(c >> 24) / 255.0f;
    }
}

/* the threshold is 0: colours are similar when they are the same, or when both are transparent */
static int ce_similar(const cev *p, const cev *q)
{
    return p->raw == q->raw || (p->a == 0.0f && q->a == 0.0f);
}
static int ce_similar3(const cev *a, const cev *b, const cev *c)
{
    return ce_similar(a, b) && ce_similar(b, c);
}
static int ce_similar4(const cev *a, const cev *b, const cev *c, const cev *d)
{
    return ce_similar(a, b) && ce_similar(b, c) && ce_similar(c, d);
}

static float ce_white_dist(const cev *c)
{
    float x = c->r - 1.0f, y = c->g - 1.0f, z = c->b - 1.0f;

    return sqrtf(x * x + y * y + z * z);
}

/* is this colour of higher priority than the other: nearer to white, or less transparent */
static int ce_higher(const cev *t, const cev *o)
{
    if (ce_similar(t, o))
        return 0;
    if (t->a == o->a)
        return ce_white_dist(t) < ce_white_dist(o);
    return t->a > o->a;
}

static float ce_cd(const cev *p, const cev *q)
{
    float r = p->r - q->r, g = p->g - q->g, b = p->b - q->b, a = p->a - q->a;

    return sqrtf(r * r + g * g + b * b + a * a);
}

/* distToLine of the shader: the signed distance of test to the line through p1 and p2, positive on the side dir looks to */
static float ce_dist_to_line(float tx, float ty, float x1, float y1, float x2, float y2, float dx, float dy)
{
    float lx = x2 - x1, ly = y2 - y1;
    float px = ly, py = -lx;                        /* perpDir */
    float ox = x1 - tx, oy = y1 - ty;
    float len = sqrtf(px * px + py * py);
    float s = (px * dx + py * dy > 0.0f) ? 1.0f : -1.0f;

    return s * ((px / len) * ox + (py / len) * oy);
}

typedef struct {
    const cev *ub, *u, *uf, *uff, *b, *c, *f, *ff, *db, *d, *df, *dff, *ddb, *dd, *ddf;
} ces_t;

/* sliceDist of the shader, "based on the down-forward direction": the colour a slice gives to the point, or NULL for none */
static const cev *ce_slice(float lx, float ly, float mdx, float mdy, float pdx, float pdy, const ces_t *s)
{
    const cev *ub = s->ub, *u = s->u, *uf = s->uf, *uff = s->uff, *b = s->b, *c = s->c, *f = s->f, *ff = s->ff;
    const cev *db = s->db, *d = s->d, *df = s->df, *dff = s->dff, *ddb = s->ddb, *dd = s->dd, *ddf = s->ddf;
    const float minWidth = 0.45f, maxWidth = 1.142f;
    const float lw = fmaxf(minWidth, fminf(maxWidth, 1.0f));
    const float ptx = mdx * (lx - 0.5f) + 0.5f, pty = mdy * (ly - 0.5f) + 0.5f;     /* flip point */
    float distAgainst, distTowards, dist;
    int shouldSlice, flip = 0;

    /* the point of the line at (a, b) of the pixel's neighbourhood, in the direction pd */
#define CX(a) (0.5f + (a) * pdx)
#define CY(b) (0.5f + (b) * pdy)

    /* edge detection */
    distAgainst = 4.0f * ce_cd(f, d) + ce_cd(uf, c) + ce_cd(c, db) + ce_cd(ff, df) + ce_cd(df, dd);
    distTowards = 4.0f * ce_cd(c, df) + ce_cd(u, f) + ce_cd(f, dff) + ce_cd(b, d) + ce_cd(d, ddf);
    shouldSlice = (distAgainst < distTowards) || ((distAgainst < distTowards + 0.001f) && !ce_higher(c, f));
    if (ce_similar4(f, d, b, u) && ce_similar4(uf, df, db, ub) && !ce_similar(c, f))      /* checkerboard edge case */
        shouldSlice = 0;
    if (!shouldSlice)
        return NULL;

    if (ce_similar3(f, d, db) && !ce_similar3(f, d, b) && !ce_similar(uf, db)) {        /* lower shallow 2:1 slant */
        if (ce_similar(c, df) && ce_higher(c, f)) {                                     /* single pixel wide diagonal, dont flip */
        } else {
            if (ce_higher(c, f))
                flip = 1;
            if (ce_similar(u, f) && !ce_similar(c, df) && !ce_higher(c, u))
                flip = 1;
        }
        if (flip)
            dist = lw - ce_dist_to_line(ptx, pty, CX(1.5f), CY(-1.0f), CX(-0.5f), CY(0.0f), -pdx, -pdy);
        else
            dist = ce_dist_to_line(ptx, pty, CX(1.5f), CY(0.0f), CX(-0.5f), CY(1.0f), pdx, pdy);
        /* cleanup slant transitions */
        if (!flip && ce_similar(c, uf) && !(ce_similar3(c, uf, uff) && !ce_similar3(c, uf, ff) && !ce_similar(d, uff))) {
            float dist2 = ce_dist_to_line(ptx, pty, CX(2.0f), CY(-1.0f), CX(-0.0f), CY(1.0f), pdx, pdy);

            dist = fminf(dist, dist2);
        }
        dist -= lw / 2.0f;
        return dist <= 0.0f ? ((ce_cd(c, f) <= ce_cd(c, d)) ? f : d) : NULL;
    } else if (ce_similar3(uf, f, d) && !ce_similar3(u, f, d) && !ce_similar(uf, db)) { /* forward steep 2:1 slant */
        if (ce_similar(c, df) && ce_higher(c, d)) {
        } else {
            if (ce_higher(c, d))
                flip = 1;
            if (ce_similar(b, d) && !ce_similar(c, df) && !ce_higher(c, d))
                flip = 1;
        }
        if (flip)
            dist = lw - ce_dist_to_line(ptx, pty, CX(0.0f), CY(-0.5f), CX(-1.0f), CY(1.5f), -pdx, -pdy);
        else
            dist = ce_dist_to_line(ptx, pty, CX(1.0f), CY(-0.5f), CX(0.0f), CY(1.5f), pdx, pdy);
        if (!flip && ce_similar(c, db) && !(ce_similar3(c, db, ddb) && !ce_similar3(c, db, dd) && !ce_similar(f, ddb))) {
            float dist2 = ce_dist_to_line(ptx, pty, CX(1.0f), CY(0.0f), CX(-1.0f), CY(2.0f), pdx, pdy);

            dist = fminf(dist, dist2);
        }
        dist -= lw / 2.0f;
        return dist <= 0.0f ? ((ce_cd(c, f) <= ce_cd(c, d)) ? f : d) : NULL;
    } else if (ce_similar(f, d)) {                                                      /* 45 diagonal */
        if (ce_similar(c, df) && ce_higher(c, f)) {
            if (!ce_similar(c, dd) && !ce_similar(c, ff))                               /* line against triple colour stripe */
                flip = 1;
        } else {
            if (ce_higher(c, f))
                flip = 1;
            if (!ce_similar(c, b) && ce_similar4(b, f, d, u))
                flip = 1;
        }
        if (((ce_similar(f, db) && ce_similar3(u, f, df)) || (ce_similar(uf, d) && ce_similar3(b, d, df))) && !ce_similar(c, df))
            flip = 1;                                                                   /* single pixel 2:1 slope, dont flip */
        if (flip)
            dist = lw - ce_dist_to_line(ptx, pty, CX(1.0f), CY(-1.0f), CX(-1.0f), CY(1.0f), -pdx, -pdy);
        else
            dist = ce_dist_to_line(ptx, pty, CX(1.0f), CY(0.0f), CX(0.0f), CY(1.0f), pdx, pdy);
        if (!flip && ce_similar3(c, uf, uff) && !ce_similar3(c, uf, ff) && !ce_similar(d, uff)) {   /* shallow */
            float dist2 = ce_dist_to_line(ptx, pty, CX(1.5f), CY(0.0f), CX(-0.5f), CY(1.0f), pdx, pdy);

            dist = fmaxf(dist, dist2);
        }
        if (!flip && ce_similar3(ddb, db, c) && !ce_similar3(dd, db, c) && !ce_similar(ddb, f)) {   /* steep */
            float dist2 = ce_dist_to_line(ptx, pty, CX(1.0f), CY(-0.5f), CX(0.0f), CY(1.5f), pdx, pdy);

            dist = fmaxf(dist, dist2);
        }
        dist -= lw / 2.0f;
        return dist <= 0.0f ? ((ce_cd(c, f) <= ce_cd(c, d)) ? f : d) : NULL;
    } else if (ce_similar3(ff, df, d) && !ce_similar3(ff, df, c) && !ce_similar(uff, d)) {  /* far corner of shallow slant */
        if (ce_similar(f, dff) && ce_higher(f, ff)) {
        } else {
            if (ce_higher(f, ff))
                flip = 1;
            if (ce_similar(uf, ff) && !ce_similar(f, dff) && !ce_higher(f, uf))
                flip = 1;
        }
        if (flip)
            dist = lw - ce_dist_to_line(ptx, pty, CX(1.5f + 1.0f), CY(-1.0f), CX(-0.5f + 1.0f), CY(0.0f), -pdx, -pdy);
        else
            dist = ce_dist_to_line(ptx, pty, CX(1.5f + 1.0f), CY(0.0f), CX(-0.5f + 1.0f), CY(1.0f), pdx, pdy);
        dist -= lw / 2.0f;
        return dist <= 0.0f ? ((ce_cd(f, ff) <= ce_cd(f, df)) ? ff : df) : NULL;
    } else if (ce_similar3(f, df, dd) && !ce_similar3(c, df, dd) && !ce_similar(f, ddb)) { /* far corner of steep slant */
        if (ce_similar(d, ddf) && ce_higher(d, dd)) {
        } else {
            if (ce_higher(d, dd))
                flip = 1;
            if (ce_similar(db, dd) && !ce_similar(d, ddf) && !ce_higher(d, dd))
                flip = 1;
        }
        if (flip)
            dist = lw - ce_dist_to_line(ptx, pty, CX(0.0f), CY(-0.5f + 1.0f), CX(-1.0f), CY(1.5f + 1.0f), -pdx, -pdy);
        else
            dist = ce_dist_to_line(ptx, pty, CX(1.0f), CY(-0.5f + 1.0f), CX(0.0f), CY(1.5f + 1.0f), pdx, pdy);
        dist -= lw / 2.0f;
        return dist <= 0.0f ? ((ce_cd(d, df) <= ce_cd(d, dd)) ? df : dd) : NULL;
    }
    return NULL;
#undef CX
#undef CY
}

static void run_cleanedge(int w, int h, uint32_t *dst)
{
    int x, y;
    const int s = pad_stride;

    cleanedge_prepare(w, h);
    EACH_PIXEL(x, y) {
        const int pe = (y + PAD) * s + x + PAD;
        uint32_t out[4];
        int o;

        for (o = 0; o < 4; o++) {
            const float pdx = (o & 1) ? 1.0f : -1.0f, pdy = (o & 2) ? 1.0f : -1.0f;      /* which quadrant of the pixel */
            const float lx = (o & 1) ? 0.75f : 0.25f, ly = (o & 2) ? 0.75f : 0.25f;      /* where in it */
#define N(dx, dy) (&pcol[pe + (int)((dy) * pdy) * s + (int)((dx) * pdx)])
            const cev *uub = N(-1, -2), *uu = N(0, -2), *uuf = N(1, -2);
            const cev *ubb = N(-2, -1), *ub = N(-1, -1), *u = N(0, -1), *uf = N(1, -1), *uff = N(2, -1);
            const cev *bb = N(-2, 0), *b = N(-1, 0), *c = N(0, 0), *f = N(1, 0), *ff = N(2, 0);
            const cev *dbb = N(-2, 1), *db = N(-1, 1), *d = N(0, 1), *df = N(1, 1), *dff = N(2, 1);
            const cev *ddb = N(-1, 2), *dd = N(0, 2), *ddf = N(1, 2);
            const ces_t cs = { ub, u, uf, uff, b, c, f, ff, db, d, df, dff, ddb, dd, ddf };
            const ces_t bs = { uf, u, ub, ubb, f, c, b, bb, df, d, db, dbb, ddf, dd, ddb };
            const ces_t us = { db, d, df, dff, b, c, f, ff, ub, u, uf, uff, uub, uu, uuf };
            const cev *col = c, *r;
#undef N
            r = ce_slice(lx, ly, 1.0f, 1.0f, pdx, pdy, &cs);
            if (r)
                col = r;
            r = ce_slice(lx, ly, -1.0f, 1.0f, pdx, pdy, &bs);
            if (r)
                col = r;
            r = ce_slice(lx, ly, 1.0f, -1.0f, pdx, pdy, &us);
            if (r)
                col = r;
            out[o] = col->raw;
        }
        PUT4(x, y, out[0], out[1], out[2], out[3]);
    }
}

/* ---- entry points --------------------------------------------------------------------------------- */

static int run_algo(int algo, int w, int h, uint32_t *dst)
{
    switch (algo) {
    case SC_EPX:        run_epx(w, h, dst); break;
    case SC_MMPX:       run_mmpx(w, h, dst); break;
    case SC_XBR:        run_xbr(w, h, dst, 0); break;
    case SC_XBR_AA:     run_xbr(w, h, dst, 1); break;
    case SC_HQ2X:       run_hq2x(w, h, dst); break;
    case SC_BILINEAR:   run_bilinear(w, h, dst); break;
    case SC_UBILINEAR:  run_ubilinear(w, h, dst); break;
    case SC_EAGLE:      run_eagle(w, h, dst); break;
    case SC_2XSAI:      run_sai(w, h, dst, SC_2XSAI); break;
    case SC_SUPER2XSAI: run_sai(w, h, dst, SC_SUPER2XSAI); break;
    case SC_SUPEREAGLE: run_sai(w, h, dst, SC_SUPEREAGLE); break;
    case SC_CLEANEDGE:  run_cleanedge(w, h, dst); break;
    case SC_HQ3X:       run_hq3x(w, h, dst); break;
    case SC_HQ4X:       run_hq4x(w, h, dst); break;
    case SC_SCALE3X:    run_scale3x(w, h, dst); break;
    default:            return 0;
    }
    return 1;
}

int sc_scale(int algo, const uint32_t *src, int w, int h, uint32_t *dst)
{
    if (w < 1 || h < 1 || w > SC_MAXW || h > SC_MAXH)
        return 0;
    if (algo == SC_DEPIXEL || algo == SC_DEPIXEL4)
        return sc_depixel(src, w, h, algo == SC_DEPIXEL4 ? 4 : 2, dst);
    make_padded(src, w, h);
    spans_all(w, h);
    return run_algo(algo, w, h, dst);
}

/* For the page: two 320x200 inputs (the picture, and the information bar with transparency) and their 640x400
 * results.  A slot remembers the picture and the algorithm of its last call and, when only parts of the picture have
 * changed since, works out only the tiles around the changes (three pixels is as far as any scaler looks), which is
 * most of the playfield between two frames of a game tick. */
static uint32_t in_buf[2][SC_MAXW * SC_MAXH];
static uint32_t prev_in[2][SC_MAXW * SC_MAXH];
static int prev_algo[2];
static uint32_t out_buf[2][16 * SC_MAXW * SC_MAXH];     /* room for the 4x of SC_DEPIXEL4 */

/* How many times as large (in each direction) the result of `algo` is. */
EMSCRIPTEN_KEEPALIVE int wasm_scale_factor(int algo)
{
    return algo == SC_DEPIXEL4 || algo == SC_HQ4X ? 4 : algo == SC_HQ3X || algo == SC_SCALE3X ? 3 : 2;
}

EMSCRIPTEN_KEEPALIVE uint32_t *wasm_scale_input(int slot)
{
    return in_buf[slot & 1];
}

EMSCRIPTEN_KEEPALIVE uint32_t *wasm_scale_run(int slot, int algo)
{
    static unsigned char changed[SC_MAXH][TILES_X];
    const uint32_t *in;
    int y, t, r, u;

    slot &= 1;
    in = in_buf[slot];
    if (algo <= SC_NONE || algo >= SC_COUNT)
        return 0;
    if (algo == SC_DEPIXEL || algo == SC_DEPIXEL4) {
        /* Depixelizing looks along curves of any length for its decisions, so a changed place cannot be redone alone: the whole
         * picture, or nothing when it is the same as the last one. */
        if (prev_algo[slot] == algo && memcmp(in, prev_in[slot], sizeof prev_in[slot]) == 0)
            return out_buf[slot];
        if (!sc_depixel(in, SC_MAXW, SC_MAXH, algo == SC_DEPIXEL4 ? 4 : 2, out_buf[slot])) {
            prev_algo[slot] = 0;
            return 0;
        }
        memcpy(prev_in[slot], in, sizeof prev_in[slot]);
        prev_algo[slot] = algo;
        return out_buf[slot];
    }
    if (prev_algo[slot] != algo) {
        spans_all(SC_MAXW, SC_MAXH);
    } else {
        for (y = 0; y < SC_MAXH; y++)                   /* which tiles differ from the last picture? */
            for (t = 0; t < TILES_X; t++)
                changed[y][t] = memcmp(in + y * SC_MAXW + t * TILE, prev_in[slot] + y * SC_MAXW + t * TILE, TILE * 4) != 0;
        for (y = 0; y < SC_MAXH; y++)                   /* and which are within three pixels of one that does */
            for (t = 0; t < TILES_X; t++) {
                int dirty = 0;

                for (r = y - 3; r <= y + 3 && !dirty; r++)
                    if (r >= 0 && r < SC_MAXH)
                        for (u = t - 1; u <= t + 1; u++)
                            if (u >= 0 && u < TILES_X && changed[r][u]) {
                                dirty = 1;
                                break;
                            }
                tile_dirty[y][t] = (unsigned char)dirty;
            }
    }
    make_padded(in, SC_MAXW, SC_MAXH);
    if (!run_algo(algo, SC_MAXW, SC_MAXH, out_buf[slot])) {
        prev_algo[slot] = 0;
        return 0;
    }
    memcpy(prev_in[slot], in, sizeof prev_in[slot]);
    prev_algo[slot] = algo;
    return out_buf[slot];
}
