/* Depixelizing Pixel Art (Johannes Kopf and Dani Lischinski, SIGGRAPH 2011), in the form Felix Kreuzer gave it on the GPU ("Depixelizing
 * Pixel Art on GPUs", 2014; https://github.com/falichs/Depixelizing-Pixel-Art-on-GPUs, MIT) and Jimb Esser's JavaScript port of that
 * with improvements, depixel-js (https://github.com/Jimbly/depixel-js, MIT), which this file follows function by function and
 * line by line, also where it is odd, so that wasm/tools/scaler-test.mjs can compare the output pixel for pixel.  Nothing
 * of the repository's vectorization is used: like theirs this is the raster path (similarity graph, removing the crossings of
 * diagonals by the heuristics of the paper, the graph of the cells of the pixels, one pass of moving the spline nodes, and
 * a rendering of the smooth shapes at the size asked for).  What the JavaScript does with splines for debugging and with
 * a similarity mask is left out, as is its border padding.  See NOTICE.md.
 *
 * Pixels are 0xAABBGGRR; the picture is w x h (at most SC_MAXW x SC_MAXH), the result scale times as large each way. */

#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "scalers.h"

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#define DP_EXPORT EMSCRIPTEN_KEEPALIVE
#else
#define DP_EXPORT
#endif

#define EDGE_HORVERT        16
#define EDGE_DIAGONAL_ULLR  32
#define EDGE_DIAGONAL_LLUR  64

#define HAS_NORTHERN_NEIGHBOR 1
#define HAS_EASTERN_NEIGHBOR  2
#define HAS_SOUTHERN_NEIGHBOR 4
#define HAS_WESTERN_NEIGHBOR  8
#define HAS_NORTHERN_SPLINE   16
#define HAS_EASTERN_SPLINE    32
#define HAS_SOUTHERN_SPLINE   64
#define HAS_WESTERN_SPLINE    128
#define HAS_CORRECTED_POSITION 256
#define DONT_OPTIMIZE_N       512
#define DONT_OPTIMIZE_E       1024
#define DONT_OPTIMIZE_S       2048
#define DONT_OPTIMIZE_W       4096

#define NORTH     128
#define NORTHEAST 64
#define EAST      32
#define SOUTHEAST 16
#define SOUTH     8
#define SOUTHWEST 4
#define WEST      2
#define NORTHWEST 1

/* offsets of the 8 neighbours of a pixel, and the matching similarity graph edge flags */
static const int RING_DX[8] = { 0, 1, 1, 1, 0, -1, -1, -1 };
static const int RING_DY[8] = { 1, 1, 0, -1, -1, -1, 0, 1 };
static const int RING_FLAG[8] = { NORTH, NORTHEAST, EAST, SOUTHEAST, SOUTH, SOUTHWEST, WEST, NORTHWEST };

#define STEP 0.2
#define DIAGONAL_NODE_SHIFT 0.25
#define ISOLATED_NODE_SHIFT 0.0
#define ISOLATED_MIN_NEIGHBOR_GROUP 6
#define DEFAULT_BLEND_SIGMA 0.7
#define POSITIONAL_ENERGY_SCALING 2.5
#define LIMIT_SEARCH_ITERATIONS 20.0
#define GOLDEN_R 0.61803399
#define GOLDEN_C (1 - GOLDEN_R)
#define TOL 0.0001
#define BRACKET_SEARCH_A 0.1
#define BRACKET_SEARCH_B -0.1
#define GOLD 1.618034
#define GLIMIT 10.0
#define TINY 0.000000001
#define ONEo255 (1.0 / 255.0)

#define SGW_MAX (2 * SC_MAXW + 1)
#define SGH_MAX (2 * SC_MAXH + 1)
#define SG_MAX (SGW_MAX * SGH_MAX)
#define NODES_MAX ((SC_MAXW - 1) * (SC_MAXH - 1) * 2)

/* ---- the similarity graph (nodes in a (2w+1) x (2h+1) grid: r holds the kind of edge or the valence, g the edges of a pixel) ---- */

typedef struct { uint8_t *r, *g; int w, h; } sim_t;

static uint8_t sim_buf_r[3][SG_MAX], sim_buf_g[3][SG_MAX];

static int sim_r(const sim_t *s, int x, int y)
{
    return (x < 0 || y < 0 || x >= s->w || y >= s->h) ? 0 : s->r[y * s->w + x];
}

static int sim_g(const sim_t *s, int x, int y)
{
    return (x < 0 || y < 0 || x >= s->w || y >= s->h) ? 0 : s->g[y * s->w + x];
}

static int clamp_int(int v, int lo, int hi)
{
    return v < lo ? lo : v > hi ? hi : v;
}

static void fetch_rgba(const uint32_t *src, int w, int h, int x, int y, double out[4])
{
    uint32_t p = src[clamp_int(y, 0, h - 1) * w + clamp_int(x, 0, w - 1)];

    out[0] = (p & 255) * ONEo255;
    out[1] = ((p >> 8) & 255) * ONEo255;
    out[2] = ((p >> 16) & 255) * ONEo255;
    out[3] = (p >> 24) * ONEo255;
}

#define THRESHOLD_a (32.0 / 255)
#define THRESHOLD_y (48.0 / 255)
#define THRESHOLD_u (7.0 / 255)
#define THRESHOLD_v (6.0 / 255)

static int is_similar(const double a[4], const double b[4], double threshold)
{
    double yA = 0.299 * a[0] + 0.587 * a[1] + 0.114 * a[2];
    double uA = 0.493 * (a[2] - yA);
    double vA = 0.877 * (a[0] - yA);
    double yB = 0.299 * b[0] + 0.587 * b[1] + 0.114 * b[2];
    double uB = 0.493 * (b[2] - yB);
    double vB = 0.877 * (b[0] - yB);

    if (fabs(a[3] - b[3]) <= THRESHOLD_a * threshold) {
        if (a[3] + b[3] <= THRESHOLD_a * threshold)
            return 1;                           /* all fully transparent pixels are similar, whatever their colour */
        if (fabs(yA - yB) <= THRESHOLD_y * threshold)
            if (fabs(uA - uB) <= THRESHOLD_u * threshold)
                if (fabs(vA - vB) <= THRESHOLD_v * threshold)
                    return 1;
    }
    return 0;
}

#define THRESHOLD_CONTOUR (100.0 / 255)
#define THRESHOLD_CONTOUR_SQ (THRESHOLD_CONTOUR * THRESHOLD_CONTOUR)

static int is_contour(const uint32_t *src, int w, int h, const int pL[2], const int pR[2])
{
    double a[4], b[4], yA, uA, vA, yB, uB, vB, dy, du, dv;

    fetch_rgba(src, w, h, pL[0], pL[1], a);
    fetch_rgba(src, w, h, pR[0], pR[1], b);
    yA = 0.299 * a[0] + 0.587 * a[1] + 0.114 * a[2];
    uA = 0.493 * (a[2] - yA);
    vA = 0.877 * (a[0] - yA);
    yB = 0.299 * b[0] + 0.587 * b[1] + 0.114 * b[2];
    uB = 0.493 * (b[2] - yB);
    vB = 0.877 * (b[0] - yB);
    dy = yA - yB;
    du = uA - uB;
    dv = vA - vB;
    return dy * dy + du * du + dv * dv > THRESHOLD_CONTOUR_SQ;
}

static int similar_at(const uint32_t *src, int w, int h, int ax, int ay, int bx, int by, double threshold)
{
    double a[4], b[4];

    fetch_rgba(src, w, h, ax, ay, a);
    fetch_rgba(src, w, h, bx, by, b);
    return is_similar(a, b, threshold);
}

/* floor((g - 1) / 2) as the JavaScript has it (g may be 0: -1) */
static int pixel_of(int g)
{
    return (int)floor((g - 1) / 2.0);
}

static void build_similarity(const uint32_t *src, int w, int h, double threshold, sim_t *out)
{
    int x, y, sgW = 2 * w + 1, sgH = 2 * h + 1;

    out->w = sgW;
    out->h = sgH;
    for (y = 0; y < sgH; y++)
        for (x = 0; x < sgW; x++) {
            int idx = y * sgW + x, evalX, evalY, rv = 0;

            out->g[idx] = 0;
            if (x == 0 || x == sgW - 1 || y == 0 || y == sgH - 1) {
                out->r[idx] = 0;
                continue;
            }
            evalX = x & 1;
            evalY = y & 1;
            if (evalX == 1 && evalY == 1) {
                rv = 0;
            } else if (evalX == 0 && evalY == 0) {
                int diagonal = 0;

                if (similar_at(src, w, h, pixel_of(x - 1), pixel_of(y + 1), pixel_of(x + 1), pixel_of(y - 1), threshold))
                    diagonal = EDGE_DIAGONAL_ULLR;
                if (similar_at(src, w, h, pixel_of(x - 1), pixel_of(y - 1), pixel_of(x + 1), pixel_of(y + 1), threshold))
                    diagonal |= EDGE_DIAGONAL_LLUR;
                rv = diagonal;
            } else if (evalX == 0 && evalY == 1) {
                rv = similar_at(src, w, h, pixel_of(x - 1), pixel_of(y), pixel_of(x + 1), pixel_of(y), threshold) ? EDGE_HORVERT : 0;
            } else if (evalX == 1 && evalY == 0) {
                rv = similar_at(src, w, h, pixel_of(x), pixel_of(y - 1), pixel_of(x), pixel_of(y + 1), threshold) ? EDGE_HORVERT : 0;
            }
            out->r[idx] = (uint8_t)rv;
        }
}

static void valence_update(const sim_t *in, sim_t *out)
{
    int x, y, sgW = in->w, sgH = in->h;

    out->w = sgW;
    out->h = sgH;
    for (y = 0; y < sgH; y++)
        for (x = 0; x < sgW; x++) {
            int idx = y * sgW + x;

            if (x == 0 || x == sgW - 1 || y == 0 || y == sgH - 1) {
                out->r[idx] = 0;
                out->g[idx] = 0;
                continue;
            }
            if ((x & 1) == 1 && (y & 1) == 1) {
                int valence = 0, edges = 0, edgeValue;

                edgeValue = sim_r(in, x - 1, y + 1);
                if ((edgeValue & EDGE_DIAGONAL_ULLR) == EDGE_DIAGONAL_ULLR) { valence++; edges |= NORTHWEST; }
                if (sim_r(in, x, y + 1) > 0) { valence++; edges |= NORTH; }
                edgeValue = sim_r(in, x + 1, y + 1);
                if ((edgeValue & EDGE_DIAGONAL_LLUR) == EDGE_DIAGONAL_LLUR) { valence++; edges |= NORTHEAST; }
                if (sim_r(in, x + 1, y) > 0) { valence++; edges |= EAST; }
                edgeValue = sim_r(in, x + 1, y - 1);
                if ((edgeValue & EDGE_DIAGONAL_ULLR) == EDGE_DIAGONAL_ULLR) { valence++; edges |= SOUTHEAST; }
                if (sim_r(in, x, y - 1) > 0) { valence++; edges |= SOUTH; }
                edgeValue = sim_r(in, x - 1, y - 1);
                if ((edgeValue & EDGE_DIAGONAL_LLUR) == EDGE_DIAGONAL_LLUR) { valence++; edges |= SOUTHWEST; }
                if (sim_r(in, x - 1, y) > 0) { valence++; edges |= WEST; }
                out->r[idx] = (uint8_t)valence;
                out->g[idx] = (uint8_t)edges;
            } else {
                out->r[idx] = in->r[idx];
                out->g[idx] = in->g[idx];
            }
        }
}

/* ---- removing the crossing diagonals: when both diagonals of a block connect, the heuristics of the paper vote for one ---- */

typedef struct { const sim_t *s; int x, y, voteA, voteB, sizeA, sizeB; } ec_t;

#define COUNT_COMPONENT(c) do { if ((c) == 1) ec->sizeA++; else if ((c) == 2) ec->sizeB++; } while (0)
/* the cases of the neighbour search of voteSparsePixels, with `nhood` the edges of the pixel looked at, L the labels, `ci` the
 * pixel's own label (`cur`): the first neighbour with a label gives it, then it is passed on to the neighbours without */
#define ADOPT(flag, idx) if ((nhood & (flag)) && L[idx] != 0) { cur = L[idx]; L[ci] = cur; COUNT_COMPONENT(cur); }
#define SPREAD(flag, idx) if (nhood & (flag)) { if (L[idx] == 0) { L[idx] = cur; COUNT_COMPONENT(cur); } }

static void vote_islands(ec_t *ec)
{
    int x = ec->x, y = ec->y;

    if (sim_r(ec->s, x - 1, y + 1) == 1) { ec->voteA += 5; return; }
    if (sim_r(ec->s, x + 1, y - 1) == 1) { ec->voteA += 5; return; }
    if (sim_r(ec->s, x - 1, y - 1) == 1) { ec->voteB += 5; return; }
    if (sim_r(ec->s, x + 1, y + 1) == 1) { ec->voteB += 5; return; }
}

static void vote_sparse_pixels(ec_t *ec)
{
    int L[64] = { 0 };
    int x = ec->x, y = ec->y, level, i;
    int nNW, nW, nSW, nS, nSE, nE, nNE, nN;

    L[27] = 1; L[28] = 2; L[35] = 2; L[36] = 1;
    for (level = 0; level < 2; level++) {
        int xOFF = -(1 + 2 * level), yOFF = 1 + 2 * level;
        int nhood = sim_g(ec->s, x + xOFF, y + yOFF);
        int ci = 8 * (3 - level) + (3 - level);
        int cur = L[ci];

        nS = 8 * (4 - level) + (3 - level);
        nSW = 8 * (4 - level) + (2 - level);
        nW = 8 * (3 - level) + (2 - level);
        nNW = 8 * (2 - level) + (2 - level);
        nN = 8 * (2 - level) + (3 - level);
        nNE = 8 * (2 - level) + (4 - level);
        nE = 8 * (3 - level) + (4 - level);
        if (cur == 0) {
            ADOPT(SOUTH, nS) else ADOPT(SOUTHWEST, nSW) else ADOPT(WEST, nW) else ADOPT(NORTHWEST, nNW) else ADOPT(NORTH, nN) else ADOPT(NORTHEAST, nNE) else ADOPT(EAST, nE)
        }
        if (cur != 0) {
            SPREAD(SOUTHWEST, nSW) SPREAD(WEST, nW) SPREAD(NORTHWEST, nNW) SPREAD(NORTH, nN) SPREAD(NORTHEAST, nNE)
        }
        if (level > 0) {
            for (i = 0; i < level * 2; i++) {
                xOFF = -(2 * level - 1) + 2 * i;
                yOFF = 1 + 2 * level;
                nhood = sim_g(ec->s, x + xOFF, y + yOFF);
                ci = 8 * (3 - level) + (i + 4 - level);
                cur = L[ci];
                nW = 8 * (3 - level) + (i + 3 - level);
                nNW = 8 * (2 - level) + (i + 3 - level);
                nN = 8 * (2 - level) + (i + 4 - level);
                nNE = 8 * (2 - level) + (i + 5 - level);
                nE = 8 * (3 - level) + (i + 5 - level);
                if (cur == 0) {
                    ADOPT(WEST, nW) else ADOPT(NORTHWEST, nNW) else ADOPT(NORTH, nN) else ADOPT(NORTHEAST, nNE) else ADOPT(EAST, nE)
                }
                if (cur != 0) {
                    SPREAD(NORTHWEST, nNW) SPREAD(NORTH, nN) SPREAD(NORTHEAST, nNE)
                }
            }
        }

        xOFF = 1 + 2 * level;
        yOFF = 1 + 2 * level;
        nhood = sim_g(ec->s, x + xOFF, y + yOFF);
        ci = 8 * (3 - level) + (4 + level);
        cur = L[ci];
        nW = 8 * (3 - level) + (3 + level);
        nNW = 8 * (2 - level) + (3 + level);
        nN = 8 * (2 - level) + (4 + level);
        nNE = 8 * (2 - level) + (5 + level);
        nE = 8 * (3 - level) + (5 + level);
        nSE = 8 * (4 - level) + (5 + level);
        nS = 8 * (4 - level) + (4 + level);
        if (cur == 0) {
            /* (the original tests the label of the north-west neighbour here and takes the west one) */
            if ((nhood & WEST) && L[nNW] != 0) { cur = L[nW]; L[ci] = cur; COUNT_COMPONENT(cur); }
            else ADOPT(NORTHWEST, nNW) else ADOPT(NORTH, nN) else ADOPT(NORTHEAST, nNE) else ADOPT(EAST, nE) else ADOPT(SOUTHEAST, nSE) else ADOPT(SOUTH, nS)
        }
        if (cur != 0) {
            SPREAD(NORTHWEST, nNW) SPREAD(NORTH, nN) SPREAD(NORTHEAST, nNE) SPREAD(EAST, nE) SPREAD(SOUTHEAST, nSE)
        }
        if (level > 0) {
            for (i = 0; i < level * 2; i++) {
                xOFF = 1 + 2 * level;
                yOFF = 2 * level - 1 - 2 * i;
                nhood = sim_g(ec->s, x + xOFF, y + yOFF);
                ci = 8 * (i + 4 - level) + (4 + level);
                cur = L[ci];
                nN = 8 * (i + 3 - level) + (4 + level);
                nNE = 8 * (i + 3 - level) + (5 + level);
                nE = 8 * (i + 4 - level) + (5 + level);
                nSE = 8 * (i + 5 - level) + (5 + level);
                nS = 8 * (i + 5 - level) + (4 + level);
                if (cur == 0) {
                    ADOPT(NORTH, nN) else ADOPT(NORTHEAST, nNE) else ADOPT(EAST, nE) else ADOPT(SOUTHEAST, nSE) else ADOPT(SOUTH, nS)
                }
                if (cur != 0) {
                    SPREAD(NORTHEAST, nNE) SPREAD(EAST, nE) SPREAD(SOUTHEAST, nSE)
                }
            }
        }

        xOFF = 1 + 2 * level;
        yOFF = -(1 + 2 * level);
        nhood = sim_g(ec->s, x + xOFF, y + yOFF);
        ci = 8 * (4 + level) + (4 + level);
        cur = L[ci];
        nN = 8 * (3 + level) + (4 + level);
        nNE = 8 * (3 + level) + (5 + level);
        nE = 8 * (4 + level) + (5 + level);
        nSE = 8 * (5 + level) + (5 + level);
        nS = 8 * (5 + level) + (4 + level);
        nSW = 8 * (5 + level) + (3 + level);
        nW = 8 * (4 + level) + (3 + level);
        if (cur == 0) {
            ADOPT(NORTH, nN) else ADOPT(NORTHEAST, nNE) else ADOPT(EAST, nE) else ADOPT(SOUTHEAST, nSE) else ADOPT(SOUTH, nS) else ADOPT(SOUTHWEST, nSW) else ADOPT(WEST, nW)
        }
        if (cur != 0) {
            SPREAD(NORTHEAST, nNE) SPREAD(EAST, nE) SPREAD(SOUTHEAST, nSE) SPREAD(SOUTH, nS) SPREAD(SOUTHWEST, nSW)
        }
        if (level > 0) {
            for (i = 0; i < level * 2; i++) {
                xOFF = -(2 * level - 1) + 2 * i;
                yOFF = -(1 + 2 * level);
                nhood = sim_g(ec->s, x + xOFF, y + yOFF);
                ci = 8 * (4 + level) + (i + 4 - level);
                cur = L[ci];
                nE = 8 * (4 + level) + (i + 5 - level);
                nSE = 8 * (5 + level) + (i + 5 - level);
                nS = 8 * (5 + level) + (i + 4 - level);
                nSW = 8 * (5 + level) + (i + 3 - level);
                nW = 8 * (4 + level) + (i + 3 - level);
                if (cur == 0) {
                    ADOPT(EAST, nE) else ADOPT(SOUTHEAST, nSE) else ADOPT(SOUTH, nS) else ADOPT(SOUTHWEST, nSW) else ADOPT(WEST, nW)
                }
                if (cur != 0) {
                    SPREAD(EAST, nE) SPREAD(SOUTHEAST, nSE) SPREAD(SOUTH, nS) SPREAD(SOUTHWEST, nSW) SPREAD(WEST, nW)
                }
            }
        }

        xOFF = -(1 + 2 * level);
        yOFF = -(1 + 2 * level);
        nhood = sim_g(ec->s, x + xOFF, y + yOFF);
        ci = 8 * (4 + level) + (3 - level);
        cur = L[ci];
        nN = 8 * (3 + level) + (3 - level);
        nNW = 8 * (3 + level) + (2 - level);
        nW = 8 * (4 + level) + (2 - level);
        nSW = 8 * (5 + level) + (2 - level);
        nS = 8 * (5 + level) + (3 - level);
        nSE = 8 * (5 + level) + (4 - level);
        nE = 8 * (4 + level) + (4 - level);
        if (cur == 0) {
            ADOPT(NORTH, nN) else ADOPT(NORTHWEST, nNW) else ADOPT(WEST, nW) else ADOPT(SOUTHWEST, nSW) else ADOPT(SOUTH, nS) else ADOPT(SOUTHEAST, nSE) else ADOPT(EAST, nE)
        }
        if (cur != 0) {
            SPREAD(NORTH, nN) SPREAD(NORTHWEST, nNW) SPREAD(WEST, nW) SPREAD(SOUTHWEST, nSW) SPREAD(SOUTH, nS)
        }
        if (level > 0) {
            for (i = 0; i < level * 2; i++) {
                xOFF = -(1 + 2 * level);
                yOFF = 2 * level - 1 - 2 * i;
                nhood = sim_g(ec->s, x + xOFF, y + yOFF);
                ci = 8 * (i + 4 - level) + (3 - level);
                cur = L[ci];
                nN = 8 * (i + 3 - level) + (3 - level);
                nNW = 8 * (i + 3 - level) + (2 - level);
                nW = 8 * (i + 4 - level) + (2 - level);
                nSW = 8 * (i + 5 - level) + (2 - level);
                nS = 8 * (i + 5 - level) + (3 - level);
                if (cur == 0) {
                    ADOPT(NORTH, nN) else ADOPT(NORTHWEST, nNW) else ADOPT(WEST, nW) else ADOPT(SOUTHWEST, nSW) else ADOPT(SOUTH, nS)
                }
                if (cur != 0) {
                    SPREAD(NORTH, nN) SPREAD(NORTHWEST, nNW) SPREAD(WEST, nW) SPREAD(SOUTHWEST, nSW) SPREAD(SOUTH, nS)
                }
            }
        }
    }
    if (ec->sizeA < ec->sizeB)
        ec->voteA += ec->sizeB - ec->sizeA;
    else if (ec->sizeA > ec->sizeB)
        ec->voteB += ec->sizeA - ec->sizeB;
}

/* how many nodes a chain of valence-2 nodes runs on from `nodeX, nodeY`, having come from direction `pred` */
static int trace_nodes(const ec_t *ec, int nodeX, int nodeY, int pred)
{
    int total = 0, cx = nodeX, cy = nodeY;
    int vx = sim_r(ec->s, cx, cy), vy = sim_g(ec->s, cx, cy);

    while (vx == 2) {
        int next = vy ^ pred, nx, ny, dir;

        switch (next) {
        case 1:   nx = cx - 1; ny = cy + 1; dir = 16; break;
        case 2:   nx = cx - 1; ny = cy;     dir = 32; break;
        case 4:   nx = cx - 1; ny = cy - 1; dir = 64; break;
        case 8:   nx = cx;     ny = cy - 1; dir = 128; break;
        case 16:  nx = cx + 1; ny = cy - 1; dir = 1; break;
        case 32:  nx = cx + 1; ny = cy;     dir = 2; break;
        case 64:  nx = cx + 1; ny = cy + 1; dir = 4; break;
        case 128: nx = cx;     ny = cy + 1; dir = 8; break;
        default:  return 0;
        }
        cx = nx;
        cy = ny;
        pred = dir;
        vx = sim_r(ec->s, cx, cy);
        vy = sim_g(ec->s, cx, cy);
        total++;
    }
    return total;
}

static void vote_curves(ec_t *ec)
{
    int x = ec->x, y = ec->y, lengthA = 1, lengthB = 1;

    lengthA += trace_nodes(ec, x - 1, y + 1, 16);
    lengthA += trace_nodes(ec, x + 1, y - 1, 1);
    lengthB += trace_nodes(ec, x - 1, y - 1, 64);
    lengthB += trace_nodes(ec, x + 1, y + 1, 4);
    if (lengthA == lengthB)
        return;
    if (lengthA > lengthB)
        ec->voteA += lengthA - lengthB;
    else
        ec->voteB += lengthB - lengthA;
}

static void eliminate_crossings(const sim_t *in, sim_t *out)
{
    int x, y, sgW = in->w, sgH = in->h;
    ec_t ec;

    out->w = sgW;
    out->h = sgH;
    ec.s = in;
    for (y = 0; y < sgH; y++)
        for (x = 0; x < sgW; x++) {
            int idx = y * sgW + x, fragment = sim_r(in, x, y), rv, gv;

            ec.x = x;
            ec.y = y;
            ec.voteA = ec.voteB = 0;
            ec.sizeA = ec.sizeB = 2;
            rv = fragment;
            gv = sim_g(in, x, y);
            if (fragment == 96) {
                if (sim_r(in, x, y + 1) != 0) {                 /* isFullyConnectedCD */
                    rv = 0;
                    gv = 0;
                } else {
                    vote_curves(&ec);
                    vote_islands(&ec);
                    vote_sparse_pixels(&ec);
                    gv = 0;
                    if (ec.voteA == ec.voteB)
                        rv = 0;
                    else if (ec.voteA > ec.voteB)
                        rv = EDGE_DIAGONAL_ULLR;
                    else
                        rv = EDGE_DIAGONAL_LLUR;
                }
            } else if (fragment == EDGE_DIAGONAL_ULLR || fragment == EDGE_DIAGONAL_LLUR) {
                if (sim_r(in, x, y + 1) == EDGE_HORVERT && sim_r(in, x + 1, y) == EDGE_HORVERT &&
                    sim_r(in, x, y - 1) == EDGE_HORVERT && sim_r(in, x - 1, y) == EDGE_HORVERT) {
                    rv = 0;
                    gv = 0;
                }
            }
            out->r[idx] = (uint8_t)rv;
            out->g[idx] = (uint8_t)gv;
        }
}

/* ---- the graph of the cells: two nodes in each 2x2 block of pixels ------------------------------------------------------------- */

typedef struct { float *pos; int *nb; int *flags; int count; } cell_t;

static float cg_pos[2 * NODES_MAX], cg_opt[2 * NODES_MAX], cg_cor[2 * NODES_MAX];
static int cg_nb[4 * NODES_MAX], cg_flags[NODES_MAX];

typedef struct { const uint32_t *src; int w, h; const sim_t *sim; } cg_ctx_t;

static int cg_sim_r(const cg_ctx_t *c, int x, int y)
{
    return sim_r(c->sim, x, y);
}

static int cg_neighbor_index(const cg_ctx_t *c, int cx, int cy, char dir, int sector)
{
    int dy = c->w - 1;

    switch (dir) {
    case 'N': return ((cy + 1) * dy + cx) * 2 + sector;
    case 'E': return (cy * dy + cx + 1) * 2 + sector;
    case 'S': return ((cy - 1) * dy + cx) * 2 + sector;
    case 'W': return (cy * dy + cx - 1) * 2 + sector;
    default:  return (cy * dy + cx) * 2 + sector;
    }
}

static void adjusted_point(const double p0[2], const double p1[2], const double p2[2], double out[2])
{
    out[0] = 0.125 * p0[0] + 0.75 * p1[0] + 0.125 * p2[0];
    out[1] = 0.125 * p0[1] + 0.75 * p1[1] + 0.125 * p2[1];
}

static int cg_corner_expandable(const cg_ctx_t *c, int cx, int cy, int position)
{
    int simX, simY, diag, north, east, south, west;

    if (cx < 0 || cy < 0 || cx >= c->w - 1 || cy >= c->h - 1)
        return 0;
    simX = cx * 2 + 2;
    simY = cy * 2 + 2;
    diag = cg_sim_r(c, simX, simY);
    north = cg_sim_r(c, simX, simY + 1) != 0;
    east = cg_sim_r(c, simX + 1, simY) != 0;
    south = cg_sim_r(c, simX, simY - 1) != 0;
    west = cg_sim_r(c, simX - 1, simY) != 0;
    switch (position) {
    case 0: return diag == EDGE_DIAGONAL_ULLR && north && east;
    case 3: return diag == EDGE_DIAGONAL_ULLR && south && west;
    case 2: return diag == EDGE_DIAGONAL_LLUR && south && east;
    case 1: return diag == EDGE_DIAGONAL_LLUR && north && west;
    }
    return 0;
}

static int cg_ring_index(int kx, int ky)
{
    int i;

    for (i = 0; i < 8; i++)
        if (RING_DX[i] == kx && RING_DY[i] == ky)
            return i;
    return -1;
}

static int cg_largest_neighbor_group(const cg_ctx_t *c, int px, int py)
{
    int groupOf[8] = { -1, -1, -1, -1, -1, -1, -1, -1 }, best = 0, ii;

    for (ii = 0; ii < 8; ++ii) {
        int nx = px + RING_DX[ii], ny = py + RING_DY[ii], size = 0, stack[16], sp = 0;

        if (groupOf[ii] != -1 || nx < 0 || ny < 0 || nx >= c->w || ny >= c->h)
            continue;
        stack[sp++] = ii;
        groupOf[ii] = ii;
        while (sp) {
            int jj = stack[--sp], jx = px + RING_DX[jj], jy = py + RING_DY[jj], kk;
            int edges = sim_g(c->sim, jx * 2 + 1, jy * 2 + 1);

            size++;
            for (kk = 0; kk < 8; ++kk) {
                int kx, ky, idx;

                if (!(edges & RING_FLAG[kk]))
                    continue;
                kx = jx + RING_DX[kk] - px;
                ky = jy + RING_DY[kk] - py;
                if (abs(kx) > 1 || abs(ky) > 1 || (!kx && !ky))
                    continue;
                idx = cg_ring_index(kx, ky);
                if (groupOf[idx] == -1) {
                    groupOf[idx] = ii;
                    stack[sp++] = idx;
                }
            }
        }
        if (size > best)
            best = size;
    }
    return best;
}

static int cg_expandable_pixel(const cg_ctx_t *c, int px, int py)
{
    return px >= 0 && py >= 0 && px < c->w && py < c->h && cg_sim_r(c, px * 2 + 1, py * 2 + 1) == 0 &&
           cg_largest_neighbor_group(c, px, py) >= ISOLATED_MIN_NEIGHBOR_GROUP;
}

/* how far (along each axis) the two nodes of a block with a diagonal connection are from the block's centre */
static void cg_diagonal_shifts(const cg_ctx_t *c, int cx, int cy, double *sh0, double *sh1, int *exp0, int *exp1)
{
    int diag = cg_sim_r(c, cx * 2 + 2, cy * 2 + 2), e0, e1;

    if (diag == EDGE_DIAGONAL_ULLR) {
        e0 = cg_corner_expandable(c, cx, cy, 0) && cg_expandable_pixel(c, cx, cy);
        e1 = cg_corner_expandable(c, cx, cy, 3) && cg_expandable_pixel(c, cx + 1, cy + 1);
    } else if (diag == EDGE_DIAGONAL_LLUR) {
        e0 = cg_corner_expandable(c, cx, cy, 2) && cg_expandable_pixel(c, cx, cy + 1);
        e1 = cg_corner_expandable(c, cx, cy, 1) && cg_expandable_pixel(c, cx + 1, cy);
    } else {
        *sh0 = *sh1 = DIAGONAL_NODE_SHIFT;
        *exp0 = *exp1 = 0;
        return;
    }
    *sh0 = e0 ? ISOLATED_NODE_SHIFT : DIAGONAL_NODE_SHIFT;
    *sh1 = e1 ? ISOLATED_NODE_SHIFT : DIAGONAL_NODE_SHIFT;
    *exp0 = e0;
    *exp1 = e1;
}

static int check_for_corner(const double s1[2], const double s2[2])
{
    double n1 = hypot(s1[0], s1[1]), n2 = hypot(s2[0], s2[1]), dp;

    if (n1 == 0 || n2 == 0)
        return 0;
    dp = (s1[0] / n1) * (s2[0] / n2) + (s1[1] / n1) * (s2[1] / n2);
    if (dp > -0.7072 && dp < -0.7070)
        return 1;
    if (dp > -0.3163 && dp < -0.3161)
        return 1;
    if (dp > -0.0001 && dp < 0.0001)
        return 1;
    return 0;
}

static void compute_cell_graph(const uint32_t *src, int w, int h, const sim_t *sim, cell_t *cell)
{
    cg_ctx_t c;
    int cx, cy;

    c.src = src; c.w = w; c.h = h; c.sim = sim;
    cell->pos = cg_pos; cell->nb = cg_nb; cell->flags = cg_flags;
    cell->count = (w - 1) * (h - 1) * 2;

    for (cy = 0; cy < h - 1; cy++) {
        for (cx = 0; cx < w - 1; cx++) {
            int simX = cx * 2 + 2, simY = cy * 2 + 2;
            int eCenter = cg_sim_r(&c, simX, simY);
            int eNorth = cg_sim_r(&c, simX, simY + 1), eNorthCenter = cg_sim_r(&c, simX, simY + 2);
            int eEast = cg_sim_r(&c, simX + 1, simY), eEastCenter = cg_sim_r(&c, simX + 2, simY);
            int eSouth = cg_sim_r(&c, simX, simY - 1), eSouthCenter = cg_sim_r(&c, simX, simY - 2);
            int eWest = cg_sim_r(&c, simX - 1, simY), eWestCenter = cg_sim_r(&c, simX - 2, simY);
            double v0_pos[2] = { -1, -1 }, v1_pos[2] = { -1, -1 };
            int v0_nb[4] = { -1, -1, -1, -1 }, v1_nb[4] = { -1, -1, -1, -1 };
            int v0_flags = 0, v1_flags = 0;
            int ignoreN = cy > h - 3, ignoreE = cx > w - 3, ignoreS = cy < 1, ignoreW = cx < 1;
            int neighborsFound = 0, nFound = 0, wFound = 0, sFound = 0, eFound = 0, neighborCount = 0;
            int nIdx = -1, wIdx = -1, sIdx = -1, eIdx = -1;
            double nVec[2] = { 0, 0 }, eVec[2] = { 0, 0 }, sVec[2] = { 0, 0 }, wVec[2] = { 0, 0 };
            double sh, a, b;
            int ea, eb;

            if (!ignoreN && eNorth == 0) {
                nFound = neighborsFound = 1;
                neighborCount++;
                if (eNorthCenter == EDGE_DIAGONAL_ULLR) {
                    nIdx = cg_neighbor_index(&c, cx, cy, 'N', 0);
                    cg_diagonal_shifts(&c, cx, cy + 1, &sh, &a, &ea, &eb);
                    nVec[0] = -sh; nVec[1] = 1 - sh;
                } else if (eNorthCenter == EDGE_DIAGONAL_LLUR) {
                    nIdx = cg_neighbor_index(&c, cx, cy, 'N', 1);
                    cg_diagonal_shifts(&c, cx, cy + 1, &a, &sh, &ea, &eb);
                    nVec[0] = sh; nVec[1] = 1 - sh;
                } else {
                    nIdx = cg_neighbor_index(&c, cx, cy, 'N', 0);
                    nVec[0] = 0.0; nVec[1] = 1.0;
                }
            }
            if (!ignoreW && eWest == 0) {
                wFound = neighborsFound = 1;
                neighborCount++;
                if (eWestCenter == EDGE_DIAGONAL_ULLR) {
                    wIdx = cg_neighbor_index(&c, cx, cy, 'W', 1);
                    cg_diagonal_shifts(&c, cx - 1, cy, &a, &sh, &ea, &eb);
                    wVec[0] = -1 + sh; wVec[1] = sh;
                } else if (eWestCenter == EDGE_DIAGONAL_LLUR) {
                    wIdx = cg_neighbor_index(&c, cx, cy, 'W', 1);
                    cg_diagonal_shifts(&c, cx - 1, cy, &a, &sh, &ea, &eb);
                    wVec[0] = -1 + sh; wVec[1] = -sh;
                } else {
                    wIdx = cg_neighbor_index(&c, cx, cy, 'W', 0);
                    wVec[0] = -1.0; wVec[1] = 0.0;
                }
            }
            if (!ignoreS && eSouth == 0) {
                sFound = neighborsFound = 1;
                neighborCount++;
                if (eSouthCenter == EDGE_DIAGONAL_ULLR) {
                    sIdx = cg_neighbor_index(&c, cx, cy, 'S', 1);
                    cg_diagonal_shifts(&c, cx, cy - 1, &a, &sh, &ea, &eb);
                    sVec[0] = sh; sVec[1] = -1 + sh;
                } else if (eSouthCenter == EDGE_DIAGONAL_LLUR) {
                    sIdx = cg_neighbor_index(&c, cx, cy, 'S', 0);
                    cg_diagonal_shifts(&c, cx, cy - 1, &sh, &a, &ea, &eb);
                    sVec[0] = -sh; sVec[1] = -1 + sh;
                } else {
                    sIdx = cg_neighbor_index(&c, cx, cy, 'S', 0);
                    sVec[0] = 0.0; sVec[1] = -1.0;
                }
            }
            if (!ignoreE && eEast == 0) {
                eFound = neighborsFound = 1;
                neighborCount++;
                if (eEastCenter == EDGE_DIAGONAL_ULLR) {
                    eIdx = cg_neighbor_index(&c, cx, cy, 'E', 0);
                    cg_diagonal_shifts(&c, cx + 1, cy, &sh, &a, &ea, &eb);
                    eVec[0] = 1 - sh; eVec[1] = -sh;
                } else if (eEastCenter == EDGE_DIAGONAL_LLUR) {
                    eIdx = cg_neighbor_index(&c, cx, cy, 'E', 0);
                    cg_diagonal_shifts(&c, cx + 1, cy, &sh, &a, &ea, &eb);
                    eVec[0] = 1 - sh; eVec[1] = sh;
                } else {
                    eIdx = cg_neighbor_index(&c, cx, cy, 'E', 0);
                    eVec[0] = 1.0; eVec[1] = 0.0;
                }
            }

            if (neighborsFound) {
                const int LL[2] = { cx, cy }, UL[2] = { cx, cy + 1 }, LR[2] = { cx + 1, cy }, UR[2] = { cx + 1, cy + 1 };
                const double centerPos[2] = { cx + 0.5, cy + 0.5 };
                double sh0, sh1;
                int exp0, exp1;

                cg_diagonal_shifts(&c, cx, cy, &sh0, &sh1, &exp0, &exp1);
                if (eCenter == EDGE_DIAGONAL_ULLR) {
                    int twoNeighbors = 1;
                    double ca[2], cb[2];

                    v0_pos[0] = centerPos[0] - sh0; v0_pos[1] = centerPos[1] - sh0;
                    if (sFound) v0_flags = HAS_SOUTHERN_NEIGHBOR | HAS_SOUTHERN_SPLINE; else twoNeighbors = 0;
                    if (wFound) v0_flags |= HAS_WESTERN_NEIGHBOR | HAS_WESTERN_SPLINE; else twoNeighbors = 0;
                    if (twoNeighbors) {
                        ca[0] = sVec[0] + sh0; ca[1] = sVec[1] + sh0; cb[0] = wVec[0] + sh0; cb[1] = wVec[1] + sh0;
                        if (exp0 || check_for_corner(ca, cb))
                            v0_flags |= DONT_OPTIMIZE_S | DONT_OPTIMIZE_W;
                    }
                    v0_nb[0] = -1; v0_nb[1] = -1; v0_nb[2] = sIdx; v0_nb[3] = wIdx;

                    twoNeighbors = 1;
                    v1_pos[0] = centerPos[0] + sh1; v1_pos[1] = centerPos[1] + sh1;
                    if (nFound) v1_flags = HAS_NORTHERN_NEIGHBOR | HAS_NORTHERN_SPLINE; else twoNeighbors = 0;
                    if (eFound) v1_flags |= HAS_EASTERN_NEIGHBOR | HAS_EASTERN_SPLINE; else twoNeighbors = 0;
                    if (twoNeighbors) {
                        ca[0] = nVec[0] - sh1; ca[1] = nVec[1] - sh1; cb[0] = eVec[0] - sh1; cb[1] = eVec[1] - sh1;
                        if (exp1 || check_for_corner(ca, cb))
                            v1_flags |= DONT_OPTIMIZE_N | DONT_OPTIMIZE_E;
                    }
                    v1_nb[0] = nIdx; v1_nb[1] = eIdx; v1_nb[2] = -1; v1_nb[3] = -1;
                } else if (eCenter == EDGE_DIAGONAL_LLUR) {
                    int twoNeighbors = 1;
                    double ca[2], cb[2];

                    v0_pos[0] = centerPos[0] - sh0; v0_pos[1] = centerPos[1] + sh0;
                    if (nFound) v0_flags = HAS_NORTHERN_NEIGHBOR | HAS_NORTHERN_SPLINE; else twoNeighbors = 0;
                    if (wFound) v0_flags |= HAS_WESTERN_NEIGHBOR | HAS_WESTERN_SPLINE; else twoNeighbors = 0;
                    if (twoNeighbors) {
                        ca[0] = nVec[0] + sh0; ca[1] = nVec[1] - sh0; cb[0] = wVec[0] + sh0; cb[1] = wVec[1] - sh0;
                        if (exp0 || check_for_corner(ca, cb))
                            v0_flags |= DONT_OPTIMIZE_N | DONT_OPTIMIZE_W;
                    }
                    v0_nb[0] = nIdx; v0_nb[1] = -1; v0_nb[2] = -1; v0_nb[3] = wIdx;

                    twoNeighbors = 1;
                    v1_pos[0] = centerPos[0] + sh1; v1_pos[1] = centerPos[1] - sh1;
                    if (sFound) v1_flags = HAS_SOUTHERN_NEIGHBOR | HAS_SOUTHERN_SPLINE; else twoNeighbors = 0;
                    if (eFound) v1_flags |= HAS_EASTERN_NEIGHBOR | HAS_EASTERN_SPLINE; else twoNeighbors = 0;
                    if (twoNeighbors) {
                        ca[0] = sVec[0] - sh1; ca[1] = sVec[1] + sh1; cb[0] = eVec[0] - sh1; cb[1] = eVec[1] + sh1;
                        if (exp1 || check_for_corner(ca, cb))
                            v1_flags |= DONT_OPTIMIZE_S | DONT_OPTIMIZE_E;
                    }
                    v1_nb[0] = -1; v1_nb[1] = eIdx; v1_nb[2] = sIdx; v1_nb[3] = -1;
                } else {
                    v0_pos[0] = centerPos[0]; v0_pos[1] = centerPos[1];
                    if (nFound) v0_flags |= HAS_NORTHERN_NEIGHBOR;
                    if (eFound) v0_flags |= HAS_EASTERN_NEIGHBOR;
                    if (sFound) v0_flags |= HAS_SOUTHERN_NEIGHBOR;
                    if (wFound) v0_flags |= HAS_WESTERN_NEIGHBOR;
                    if (neighborCount == 2) {
                        if (nFound) v0_flags |= HAS_NORTHERN_SPLINE;
                        if (eFound) v0_flags |= HAS_EASTERN_SPLINE;
                        if (sFound) v0_flags |= HAS_SOUTHERN_SPLINE;
                        if (wFound) v0_flags |= HAS_WESTERN_SPLINE;
                    } else if (neighborCount == 3) {
                        int contours = 0, contourCount = 0;
                        const double *p[3] = { 0, 0, 0 };
                        double q0[2], q2[2];

                        if (nFound && is_contour(src, w, h, UL, UR)) { p[contourCount++] = nVec; contours |= HAS_NORTHERN_SPLINE; }
                        if (eFound && is_contour(src, w, h, UR, LR)) { p[contourCount++] = eVec; contours |= HAS_EASTERN_SPLINE; }
                        if (sFound && is_contour(src, w, h, LR, LL)) { p[contourCount++] = sVec; contours |= HAS_SOUTHERN_SPLINE; }
                        if (wFound && is_contour(src, w, h, LL, UL)) { p[contourCount++] = wVec; contours |= HAS_WESTERN_SPLINE; }
                        if (contourCount == 2) {
                            v0_flags |= contours | HAS_CORRECTED_POSITION;
                            q0[0] = centerPos[0] + p[0][0]; q0[1] = centerPos[1] + p[0][1];
                            q2[0] = centerPos[0] + p[1][0]; q2[1] = centerPos[1] + p[1][1];
                            adjusted_point(q0, centerPos, q2, v1_pos);
                            v1_flags = -1;
                        } else if (nFound && sFound) {
                            v0_flags |= HAS_NORTHERN_SPLINE | HAS_SOUTHERN_SPLINE | HAS_CORRECTED_POSITION;
                            q0[0] = centerPos[0] + nVec[0]; q0[1] = centerPos[1] + nVec[1];
                            q2[0] = centerPos[0] + sVec[0]; q2[1] = centerPos[1] + sVec[1];
                            adjusted_point(q0, centerPos, q2, v1_pos);
                            v1_flags = -1;
                        } else {
                            v0_flags |= HAS_EASTERN_SPLINE | HAS_WESTERN_SPLINE | HAS_CORRECTED_POSITION;
                            q0[0] = centerPos[0] + eVec[0]; q0[1] = centerPos[1] + eVec[1];
                            q2[0] = centerPos[0] + wVec[0]; q2[1] = centerPos[1] + wVec[1];
                            adjusted_point(q0, centerPos, q2, v1_pos);
                            v1_flags = -1;
                        }
                    }
                    v0_nb[0] = nIdx; v0_nb[1] = eIdx; v0_nb[2] = sIdx; v0_nb[3] = wIdx;
                }
            }
            {
                int base = (cy * (w - 1) + cx) * 2, k;

                cg_pos[base * 2] = (float)v0_pos[0];
                cg_pos[base * 2 + 1] = (float)v0_pos[1];
                for (k = 0; k < 4; k++) {
                    cg_nb[base * 4 + k] = v0_nb[k];
                    cg_nb[(base + 1) * 4 + k] = v1_nb[k];
                }
                cg_flags[base] = v0_flags;
                cg_pos[(base + 1) * 2] = (float)v1_pos[0];
                cg_pos[(base + 1) * 2 + 1] = (float)v1_pos[1];
                cg_flags[base + 1] = v1_flags;
            }
        }
    }
}

/* ---- moving the nodes of the splines: one pass of a line search that evens out the curve and keeps near the node's old place ---- */

static void get_pos(const float *p, int count, int idx, double out[2])
{
    if (idx < 0 || idx >= count) {                  /* what the JavaScript's typed arrays give for an index outside: NaN */
        out[0] = out[1] = NAN;
        return;
    }
    out[0] = p[idx * 2];
    out[1] = p[idx * 2 + 1];
}

static int get_flags(const cell_t *cell, int idx)
{
    return (idx < 0 || idx >= cell->count) ? 0 : cell->flags[idx];
}

static double positional_energy(const double pNew[2], const double pOld[2])
{
    double dx = pNew[0] - pOld[0], dy = pNew[1] - pOld[1];
    double distSq = POSITIONAL_ENERGY_SCALING * POSITIONAL_ENERGY_SCALING * (dx * dx + dy * dy);

    return distSq * distSq;
}

static double segment_curve_energy(const double n1[2], const double n2[2], const double n3[2])
{
    double tx = n1[0] - 2 * n2[0] + n3[0], ty = n1[1] - 2 * n2[1] + n3[1];

    return tx * tx + ty * ty;
}

/* the energy with the node moved `u` along minus the (normalised) gradient */
static double energy_at(const double pos[2], const double grad[2], double u, const double sn[2][2])
{
    double pOpt[2];

    pOpt[0] = pos[0] - grad[0] * u;
    pOpt[1] = pos[1] - grad[1] * u;
    return segment_curve_energy(sn[0], pOpt, sn[1]) + positional_energy(pOpt, pos);
}

static double js_sign(double v)
{
    return v > 0 ? 1 : v < 0 ? -1 : v;
}

static double js_max(double a, double b)
{
    return (a != a || b != b) ? NAN : (a > b ? a : b);
}

static void find_bracket(const double pos[2], const double sn[2][2], const double grad[2], double out[3])
{
    double ax = BRACKET_SEARCH_A, bx = BRACKET_SEARCH_B, cx, fa, fb, fc, dum;

    fa = energy_at(pos, grad, ax, sn);
    fb = energy_at(pos, grad, bx, sn);
    if (fb > fa) {
        dum = ax; ax = bx; bx = dum;
        dum = fb; fb = fa; fa = dum;
    }
    cx = bx + GOLD * (bx - ax);
    fc = energy_at(pos, grad, cx, sn);
    while (fb > fc) {
        double r = (bx - ax) * (fb - fc), q = (bx - cx) * (fb - fa), qr = q - r;
        double den = 2.0 * js_sign(qr) * js_max(fabs(qr), TINY);
        double u = bx - ((bx - cx) * q - (bx - ax) * r) / den;
        double ulim = bx + GLIMIT * (cx - bx), fu;

        if ((bx - u) * (u - cx) > 0.0) {
            fu = energy_at(pos, grad, u, sn);
            if (fu < fc) { out[0] = bx; out[1] = u; out[2] = cx; return; }
            if (fu > fb) { out[0] = ax; out[1] = bx; out[2] = u; return; }
            u = cx + GOLD * (cx - bx);
            fu = energy_at(pos, grad, u, sn);
        } else if ((cx - u) * (u - ulim) > 0.0) {
            fu = energy_at(pos, grad, u, sn);
            if (fu < fc) {
                dum = cx + GOLD * (cx - bx);
                bx = cx; cx = u; u = dum;
                fb = fc; fc = fu;
                fu = energy_at(pos, grad, u, sn);
            }
        } else if ((u - ulim) * (ulim - cx) >= 0.0) {
            u = ulim;
            fu = energy_at(pos, grad, u, sn);
        } else {
            u = cx + GOLD * (cx - bx);
            fu = energy_at(pos, grad, u, sn);
        }
        ax = bx; bx = cx; cx = u;
        fa = fb; fb = fc; fc = fu;
    }
    out[0] = ax; out[1] = bx; out[2] = cx;
}

/* returns the unit gradient and the distance to move along it in out[0..2] */
static void search_offset(const double pos[2], const double sn[2][2], double out[3])
{
    double grad[2], glen, br[3], x0, x1, x2, x3, f1, f2, fx, offset;
    int counter = 0;

    grad[0] = 8 * pos[0] - 4 * sn[0][0] - 4 * sn[1][0];
    grad[1] = 8 * pos[1] - 4 * sn[0][1] - 4 * sn[1][1];
    glen = hypot(grad[0], grad[1]);
    if (glen <= 0.0) {
        out[0] = out[1] = out[2] = 0;
        return;
    }
    grad[0] /= glen;
    grad[1] /= glen;
    find_bracket(pos, sn, grad, br);
    x0 = br[0];
    x3 = br[2];
    if (fabs(br[2] - br[1]) > fabs(br[1] - br[0])) {
        x1 = br[1];
        x2 = br[1] + GOLDEN_C * (br[2] - br[1]);
    } else {
        x1 = br[1] - GOLDEN_C * (br[1] - br[0]);
        x2 = br[1];
    }
    f1 = energy_at(pos, grad, x1, sn);
    f2 = energy_at(pos, grad, x2, sn);
    while (fabs(x3 - x0) > TOL * (fabs(x1) + fabs(x2)) && counter < LIMIT_SEARCH_ITERATIONS) {
        counter++;
        if (f2 < f1) {
            x0 = x1; x1 = x2; x2 = GOLDEN_R * x1 + GOLDEN_C * x3;
            fx = energy_at(pos, grad, x2, sn);
            f1 = f2; f2 = fx;
        } else {
            x3 = x2; x2 = x1; x1 = GOLDEN_R * x2 + GOLDEN_C * x0;
            fx = energy_at(pos, grad, x1, sn);
            f2 = f1; f1 = fx;
        }
    }
    offset = f1 < f2 ? x1 : x2;
    out[0] = grad[0];
    out[1] = grad[1];
    out[2] = offset;
}

static void optimize_cell_graph(const cell_t *cell)
{
    int i, count = cell->count;

    memcpy(cg_opt, cell->pos, sizeof(float) * 2 * (size_t)count);
    for (i = 0; i < count; i++) {
        int flags = cell->flags[i];

        if (flags & (HAS_NORTHERN_SPLINE | HAS_EASTERN_SPLINE | HAS_SOUTHERN_SPLINE | HAS_WESTERN_SPLINE)) {
            const int *nb = &cell->nb[i * 4];
            double pos[2], sn[2][2], shift[3];
            int splineCount = 0, noOpt = 0, dir;
            static const int hasSpline[4] = { HAS_NORTHERN_SPLINE, HAS_EASTERN_SPLINE, HAS_SOUTHERN_SPLINE, HAS_WESTERN_SPLINE };
            static const int dontOpt[4] = { DONT_OPTIMIZE_N, DONT_OPTIMIZE_E, DONT_OPTIMIZE_S, DONT_OPTIMIZE_W };
            static const int dontOptBack[4] = { DONT_OPTIMIZE_S, DONT_OPTIMIZE_W, DONT_OPTIMIZE_N, DONT_OPTIMIZE_E };
            static const int splineBack[4] = { HAS_SOUTHERN_SPLINE, HAS_WESTERN_SPLINE, HAS_NORTHERN_SPLINE, HAS_EASTERN_SPLINE };

            get_pos(cg_opt, count, i, pos);
            for (dir = 0; dir < 4; dir++) {
                if (flags & hasSpline[dir]) {
                    int nf = get_flags(cell, nb[dir]);

                    if ((flags & dontOpt[dir]) || (nf & dontOptBack[dir]))
                        noOpt = 1;
                    if (!noOpt) {
                        if (splineCount < 2) {
                            if ((nf & HAS_CORRECTED_POSITION) && !(nf & splineBack[dir]))
                                get_pos(cell->pos, count, nb[dir] + 1, sn[splineCount]);
                            else
                                get_pos(cell->pos, count, nb[dir], sn[splineCount]);
                        }
                        splineCount++;
                    }
                }
            }
            if (splineCount == 2 && !noOpt) {
                search_offset(pos, sn, shift);
                cg_opt[i * 2] = (float)(pos[0] - shift[0] * shift[2]);
                cg_opt[i * 2 + 1] = (float)(pos[1] - shift[1] * shift[2]);
            }
        }
    }
}

static void compute_corrected_positions(const cell_t *cell, const float *optimized)
{
    int i, count = cell->count;

    memcpy(cg_cor, optimized, sizeof(float) * 2 * (size_t)count);
    for (i = 0; i < count; i++) {
        if (cell->flags[i] == -1) {
            int parentId = i - 1, parentFlags = get_flags(cell, parentId), countSp = 0;
            const int *pn = &cell->nb[parentId * 4];
            double parent[2], sp[2][2], p[2];

            get_pos(optimized, count, parentId, parent);
            if (parentFlags & HAS_NORTHERN_SPLINE) { if (countSp < 2) get_pos(optimized, count, pn[0], sp[countSp]); countSp++; }
            if (parentFlags & HAS_EASTERN_SPLINE) { if (countSp < 2) get_pos(optimized, count, pn[1], sp[countSp]); countSp++; }
            if (parentFlags & HAS_SOUTHERN_SPLINE) { if (countSp < 2) get_pos(optimized, count, pn[2], sp[countSp]); countSp++; }
            if (parentFlags & HAS_WESTERN_SPLINE) { if (countSp < 2) get_pos(optimized, count, pn[3], sp[countSp]); countSp++; }
            if (countSp == 2) {
                adjusted_point(sp[0], parent, sp[1], p);
                cg_cor[i * 2] = (float)p[0];
                cg_cor[i * 2 + 1] = (float)p[1];
            } else {
                cg_cor[i * 2] = (float)parent[0];
                cg_cor[i * 2 + 1] = (float)parent[1];
            }
        }
    }
}

/* ---- the rendering: for every pixel of the result, the pixels it can see (not behind a spline) blended with Gaussian weights ---- */

#define WIN_MAX 6                               /* the window of source pixels a result pixel looks at, 2 + 2 * margin, for sigma 0.7 */
#define REACH_PAIRS (WIN_MAX * WIN_MAX)

static int neighbor_of(const cell_t *cell, int sourceIndex, int dir)
{
    int base = sourceIndex * 4;

    if (sourceIndex < 0 || sourceIndex >= cell->count)
        return -1;                              /* (undefined in the JavaScript, which nothing then uses) */
    if (dir == NORTH) return cell->nb[base];
    if (dir == EAST) return cell->nb[base + 1];
    if (dir == SOUTH) return cell->nb[base + 2];
    if (dir == WEST) return cell->nb[base + 3];
    return -1;
}

static void spline_point(const double p0[2], const double p1[2], const double p2[2], double t, double out[2])
{
    double t2 = 0.5 * t * t, a = t2 - t + 0.5, b = -2.0 * t2 + t + 0.5;

    out[0] = a * p0[0] + b * p1[0] + t2 * p2[0];
    out[1] = a * p0[1] + b * p1[1] + t2 * p2[1];
}

/* do the segments a0-a1 and b0-b1 cross (also true when a number is NaN, as in the JavaScript) */
static int intersects(const double a0[2], const double a1[2], const double b0[2], const double b1[2])
{
    double r0 = a1[0] - a0[0], r1 = a1[1] - a0[1], s0 = b1[0] - b0[0], s1 = b1[1] - b0[1];
    double rXs = r0 * s1 - r1 * s0, ba0, ba1, t, u;

    if (rXs == 0.0)
        return 0;
    ba0 = b0[0] - a0[0];
    ba1 = b0[1] - a0[1];
    t = (ba0 * s1 - ba1 * s0) / rXs;
    if (t < 0.0 || t > 1.0)
        return 0;
    u = (ba0 * r1 - ba1 * r0) / rXs;
    if (u < 0.0 || u > 1.0)
        return 0;
    return 1;
}

static int compute_valence(int flags)
{
    return ((flags & HAS_NORTHERN_NEIGHBOR) != 0) + ((flags & HAS_EASTERN_NEIGHBOR) != 0) +
           ((flags & HAS_SOUTHERN_NEIGHBOR) != 0) + ((flags & HAS_WESTERN_NEIGHBOR) != 0);
}

/* the control points that go with the node at `node0neighborIndex` for the spline leaving in direction `dir` */
static void get_cps(const cell_t *cell, int node0neighborIndex, int dir, int cp[2])
{
    int checkFwd[3] = { 0, 0, 0 }, chkdirs[2] = { 0, 0 }, checkBack = 0, nf;

    cp[0] = node0neighborIndex;
    cp[1] = -1;
    if (dir == NORTH) {
        checkFwd[0] = HAS_NORTHERN_SPLINE; checkFwd[1] = HAS_EASTERN_SPLINE; checkFwd[2] = HAS_WESTERN_SPLINE;
        checkBack = HAS_SOUTHERN_SPLINE; chkdirs[0] = EAST; chkdirs[1] = WEST;
    } else if (dir == EAST) {
        checkFwd[0] = HAS_EASTERN_SPLINE; checkFwd[1] = HAS_SOUTHERN_SPLINE; checkFwd[2] = HAS_NORTHERN_SPLINE;
        checkBack = HAS_WESTERN_SPLINE; chkdirs[0] = SOUTH; chkdirs[1] = NORTH;
    } else if (dir == SOUTH) {
        checkFwd[0] = HAS_SOUTHERN_SPLINE; checkFwd[1] = HAS_WESTERN_SPLINE; checkFwd[2] = HAS_EASTERN_SPLINE;
        checkBack = HAS_NORTHERN_SPLINE; chkdirs[0] = WEST; chkdirs[1] = EAST;
    } else if (dir == WEST) {
        checkFwd[0] = HAS_WESTERN_SPLINE; checkFwd[1] = HAS_NORTHERN_SPLINE; checkFwd[2] = HAS_SOUTHERN_SPLINE;
        checkBack = HAS_EASTERN_SPLINE; chkdirs[0] = NORTH; chkdirs[1] = SOUTH;
    }
    nf = get_flags(cell, node0neighborIndex);
    if ((nf & checkBack) == checkBack) {
        int which = -1, nn;

        if ((nf & checkFwd[0]) == checkFwd[0])
            nn = neighbor_of(cell, node0neighborIndex, dir), which = 0;
        else if ((nf & checkFwd[1]) == checkFwd[1])
            nn = neighbor_of(cell, node0neighborIndex, chkdirs[0]), which = 1;
        else if ((nf & checkFwd[2]) == checkFwd[2])
            nn = neighbor_of(cell, node0neighborIndex, chkdirs[1]), which = 2;
        else
            nn = -1;
        if (which >= 0)
            cp[1] = (get_flags(cell, nn) & HAS_CORRECTED_POSITION) ? nn + 1 : nn;
    } else if (nf & HAS_CORRECTED_POSITION) {
        cp[0]++;
    }
}

typedef struct {
    int influencing[4];                         /* UL, UR, LL, LR can be seen from the fragment */
    double cs[2];                               /* the fragment in the picture's coordinates */
    double UL[2], UR[2], LL[2], LR[2];
} frag_t;

/* The splines of a block of cells do not depend on where in the block a fragment is, so they are collected once for the block (as
 * the segments of the polylines the JavaScript tests against, 0.2 of the parameter apart), keeping the ones that are near enough
 * to the block that a segment from a fragment to one of the corners of the block could meet them. */
typedef struct { double a[2], b[2]; } seg_t;
typedef struct { seg_t *s; int n; double x0, y0; } seglist_t;

#define SEGS_PER_CELL 128

static void collect_segments(seglist_t *sl, const double p0[2], const double p1[2], const double p2[2])
{
    double pointA[2], pointB[2], t;

    /* the curve is a weighted average of its three control points (all weights positive): when their bounding box is clear of the block,
     * so is the curve (unless a number is not one, which keeps it for the JavaScript's sake) */
    if (p0[0] == p0[0] && p0[1] == p0[1] && p1[0] == p1[0] && p1[1] == p1[1] && p2[0] == p2[0] && p2[1] == p2[1]) {
        double eps = 1e-6, lo, hi;

        lo = fmin(p0[0], fmin(p1[0], p2[0])); hi = fmax(p0[0], fmax(p1[0], p2[0]));
        if (hi < sl->x0 - eps || lo > sl->x0 + 1 + eps)
            return;
        lo = fmin(p0[1], fmin(p1[1], p2[1])); hi = fmax(p0[1], fmax(p1[1], p2[1]));
        if (hi < sl->y0 - eps || lo > sl->y0 + 1 + eps)
            return;
    }
    spline_point(p0, p1, p2, 0.0, pointA);
    for (t = STEP; t < (1.0 + STEP); t += STEP) {
        spline_point(p0, p1, p2, t, pointB);
        if (sl->n < SEGS_PER_CELL) {
            int nan = pointA[0] != pointA[0] || pointA[1] != pointA[1] || pointB[0] != pointB[0] || pointB[1] != pointB[1];
            double eps = 1e-6;
            int apart = !nan &&
                        ((pointA[0] < sl->x0 - eps && pointB[0] < sl->x0 - eps) || (pointA[0] > sl->x0 + 1 + eps && pointB[0] > sl->x0 + 1 + eps) ||
                         (pointA[1] < sl->y0 - eps && pointB[1] < sl->y0 - eps) || (pointA[1] > sl->y0 + 1 + eps && pointB[1] > sl->y0 + 1 + eps));

            if (!apart) {                           /* (a segment with a number that is not one is kept: the JavaScript's tests say "crossing" then) */
                seg_t *g = &sl->s[sl->n++];

                g->a[0] = pointA[0]; g->a[1] = pointA[1];
                g->b[0] = pointB[0]; g->b[1] = pointB[1];
            }
        }
        pointA[0] = pointB[0];
        pointA[1] = pointB[1];
    }
}

/* The splines near the block of cells whose node 0 is `fragmentBaseKnotIndex` (what the fragment loop of the JavaScript works out for each
 * fragment, the same for every fragment of the block). */
static void build_cell_segments(seglist_t *sl, const cell_t *cell, const float *positions, int fragmentBaseKnotIndex)
{
    int count = cell->count, node0flags = get_flags(cell, fragmentBaseKnotIndex), hasCorrectedPosition = 0;
    double node0pos[2];

    sl->n = 0;
    if (node0flags > 0) {
        const int *nb0 = &cell->nb[fragmentBaseKnotIndex * 4];
        int node0valence = compute_valence(node0flags), cp[2], cp2[2];
        double pm1[2], p1[2], p2[2], pm2[2];

        get_pos(positions, count, fragmentBaseKnotIndex, node0pos);
        if (node0valence == 1) {
            cp[0] = cp[1] = -1;
            if (node0flags & HAS_NORTHERN_NEIGHBOR) get_cps(cell, nb0[0], NORTH, cp);
            else if (node0flags & HAS_EASTERN_NEIGHBOR) get_cps(cell, nb0[1], EAST, cp);
            else if (node0flags & HAS_SOUTHERN_NEIGHBOR) get_cps(cell, nb0[2], SOUTH, cp);
            else if (node0flags & HAS_WESTERN_NEIGHBOR) get_cps(cell, nb0[3], WEST, cp);
            get_pos(positions, count, cp[0], p1);
            collect_segments(sl, node0pos, node0pos, p1);
            if (cp[1] > -1) { get_pos(positions, count, cp[1], p2); collect_segments(sl, node0pos, p1, p2); }
            else collect_segments(sl, node0pos, p1, p1);
        } else if (node0valence == 2 || node0valence == 3) {
            int cpArray[4] = { -1, -1, -1, -1 }, foundFirst = 0, tBaseDir = 0, tBaseNeighborIndex = -1, tCP[2];
            int v3 = node0valence == 3;
            static const int nbFlag[4] = { HAS_NORTHERN_NEIGHBOR, HAS_EASTERN_NEIGHBOR, HAS_SOUTHERN_NEIGHBOR, HAS_WESTERN_NEIGHBOR };
            static const int spFlag[4] = { HAS_NORTHERN_SPLINE, HAS_EASTERN_SPLINE, HAS_SOUTHERN_SPLINE, HAS_WESTERN_SPLINE };
            static const int dirs[4] = { NORTH, EAST, SOUTH, WEST };
            int d;

            if (v3)
                hasCorrectedPosition = 1;
            for (d = 0; d < 4; d++) {
                if (!(node0flags & nbFlag[d]))
                    continue;
                if (v3 && !(node0flags & spFlag[d])) {
                    tBaseDir = dirs[d];
                    tBaseNeighborIndex = nb0[d];
                } else {
                    int tmp[2];

                    get_cps(cell, nb0[d], dirs[d], tmp);
                    if (d == 3) {                                   /* the western one always goes second */
                        cpArray[2] = tmp[0]; cpArray[3] = tmp[1];
                    } else if (foundFirst) {
                        cpArray[2] = tmp[0]; cpArray[3] = tmp[1];
                    } else {
                        cpArray[0] = tmp[0]; cpArray[1] = tmp[1]; foundFirst = 1;
                    }
                }
            }
            get_pos(positions, count, cpArray[0], pm1);
            get_pos(positions, count, cpArray[2], p1);
            collect_segments(sl, pm1, node0pos, p1);
            if (cpArray[1] > -1) { get_pos(positions, count, cpArray[1], pm2); collect_segments(sl, node0pos, pm1, pm2); }
            else collect_segments(sl, node0pos, pm1, pm1);
            if (cpArray[3] > -1) { get_pos(positions, count, cpArray[3], p2); collect_segments(sl, node0pos, p1, p2); }
            else collect_segments(sl, node0pos, p1, p1);
            if (v3) {
                double p1pos2[2], p2pos2[2];

                get_cps(cell, tBaseNeighborIndex, tBaseDir, tCP);
                get_pos(positions, count, fragmentBaseKnotIndex + 1, node0pos);
                get_pos(positions, count, tCP[0], p1pos2);
                collect_segments(sl, node0pos, node0pos, p1pos2);
                if (tCP[1] > -1) { get_pos(positions, count, tCP[1], p2pos2); collect_segments(sl, node0pos, p1pos2, p2pos2); }
                else collect_segments(sl, node0pos, p1pos2, p1pos2);
            }
        } else {
            static const int dirs[4] = { NORTH, EAST, SOUTH, WEST };
            int d;

            for (d = 0; d < 4; d++) {
                get_cps(cell, nb0[d], dirs[d], cp2);
                get_pos(positions, count, cp2[0], p1);
                collect_segments(sl, node0pos, node0pos, p1);
                if (cp2[1] > -1) { get_pos(positions, count, cp2[1], p2); collect_segments(sl, node0pos, p1, p2); }
                else collect_segments(sl, node0pos, p1, p1);
            }
        }
    }

    if (!hasCorrectedPosition) {
        int node1flags = get_flags(cell, fragmentBaseKnotIndex + 1);

        if (node1flags > 0) {
            const int *nb1 = &cell->nb[(fragmentBaseKnotIndex + 1) * 4];
            int node1valence = compute_valence(node1flags);
            double node1pos[2], pm1[2], p1[2], p2[2], pm2[2];

            get_pos(positions, count, fragmentBaseKnotIndex + 1, node1pos);
            if (node1valence == 1) {
                int cp[2] = { -1, -1 };

                if (node1flags & HAS_NORTHERN_NEIGHBOR) get_cps(cell, nb1[0], NORTH, cp);
                else if (node1flags & HAS_EASTERN_NEIGHBOR) get_cps(cell, nb1[1], EAST, cp);
                else if (node1flags & HAS_SOUTHERN_NEIGHBOR) get_cps(cell, nb1[2], SOUTH, cp);
                else if (node1flags & HAS_WESTERN_NEIGHBOR) get_cps(cell, nb1[3], WEST, cp);
                get_pos(positions, count, cp[0], p1);
                collect_segments(sl, node1pos, node1pos, p1);
                if (cp[1] > -1) { get_pos(positions, count, cp[1], p2); collect_segments(sl, node1pos, p1, p2); }
                else collect_segments(sl, node1pos, p1, p1);
            } else if (node1valence == 2) {
                int cpArray[4] = { -1, -1, -1, -1 }, foundFirst = 0, tmp[2];

                if (node1flags & HAS_NORTHERN_NEIGHBOR) { get_cps(cell, nb1[0], NORTH, tmp); cpArray[0] = tmp[0]; cpArray[1] = tmp[1]; foundFirst = 1; }
                if (node1flags & HAS_EASTERN_NEIGHBOR) {
                    get_cps(cell, nb1[1], EAST, tmp);
                    if (foundFirst) { cpArray[2] = tmp[0]; cpArray[3] = tmp[1]; } else { cpArray[0] = tmp[0]; cpArray[1] = tmp[1]; foundFirst = 1; }
                }
                if (node1flags & HAS_SOUTHERN_NEIGHBOR) {
                    get_cps(cell, nb1[2], SOUTH, tmp);
                    if (foundFirst) { cpArray[2] = tmp[0]; cpArray[3] = tmp[1]; } else { cpArray[0] = tmp[0]; cpArray[1] = tmp[1]; foundFirst = 1; }
                }
                if (node1flags & HAS_WESTERN_NEIGHBOR) { get_cps(cell, nb1[3], WEST, tmp); cpArray[2] = tmp[0]; cpArray[3] = tmp[1]; }
                get_pos(positions, count, cpArray[0], pm1);
                get_pos(positions, count, cpArray[2], p1);
                collect_segments(sl, pm1, node1pos, p1);
                if (cpArray[1] > -1) { get_pos(positions, count, cpArray[1], pm2); collect_segments(sl, node1pos, pm1, pm2); }
                else collect_segments(sl, node1pos, pm1, pm1);
                if (cpArray[3] > -1) { get_pos(positions, count, cpArray[3], p2); collect_segments(sl, node1pos, p1, p2); }
                else collect_segments(sl, node1pos, p1, p1);
            }
        }
    }

}

/* a cache of the pixels reachable from a window position, per source cell of one row and set of visible nearest pixels */
static int reach_pool[((SC_MAXW + 2) * 16) * REACH_PAIRS * 3 + 64];   /* per pixel: its index in the picture and its place in the window */
static int reach_off[(SC_MAXW + 2) * 16], reach_len[(SC_MAXW + 2) * 16];
static int reach_pool_n;
static int visited_stamp[WIN_MAX * WIN_MAX], stamp_counter;
static int bfs_stack[WIN_MAX * WIN_MAX * 2];

/* every pixel in the window reachable through the similarity graph from the nearest visible pixels, in the order of the JavaScript's
 * depth-first walk (the sums below depend on the order); returns the offset into reach_pool, the length in pairs in *len */
static int find_reachable(const sim_t *sim, const int srcW, const int srcH, int winSize, int winX, int winY, int seedMask, const int UL[2], const int UR[2], const int LL[2], const int LR[2], int *len)
{
    int stackLen = 0, start = reach_pool_n, n = 0, k;
    const int *seeds[4] = { UL, UR, LL, LR };

    ++stamp_counter;
    for (k = 0; k < 4; k++) {
        if (seedMask & (1 << k)) {
            int idx = (seeds[k][1] - winY) * winSize + seeds[k][0] - winX;

            if (visited_stamp[idx] != stamp_counter) {
                visited_stamp[idx] = stamp_counter;
                bfs_stack[stackLen++] = seeds[k][0];
                bfs_stack[stackLen++] = seeds[k][1];
            }
        }
    }
    while (stackLen) {
        int py = bfs_stack[--stackLen], px = bfs_stack[--stackLen], edges, ii;

        reach_pool[start + n * 3] = clamp_int(py, 0, srcH - 1) * srcW + clamp_int(px, 0, srcW - 1);
        reach_pool[start + n * 3 + 1] = px - winX;
        reach_pool[start + n * 3 + 2] = py - winY;
        n++;
        edges = sim_g(sim, 2 * px + 1, 2 * py + 1);
        for (ii = 0; ii < 8; ++ii) {
            int lx, ly, idx;

            if (!(edges & RING_FLAG[ii]))
                continue;
            lx = px + RING_DX[ii] - winX;
            ly = py + RING_DY[ii] - winY;
            if (lx < 0 || ly < 0 || lx >= winSize || ly >= winSize)
                continue;
            idx = ly * winSize + lx;
            if (visited_stamp[idx] != stamp_counter) {
                visited_stamp[idx] = stamp_counter;
                bfs_stack[stackLen++] = px + RING_DX[ii];
                bfs_stack[stackLen++] = py + RING_DY[ii];
            }
        }
    }
    reach_pool_n += n * 3;
    *len = n;
    return start;
}

static double col_weights[SC_MAXW * 4 * WIN_MAX], row_weights[SC_MAXH * 4 * WIN_MAX];

static void build_weights(double *weights, int outSize, int inSize, int winSize, int margin, double gaussMultiplier)
{
    int o, ii;

    for (o = 0; o < outSize; o++) {
        double c = (inSize * (o + 0.5) / outSize) - 0.5 + 0.00001;
        int start = (int)floor(c) - margin;

        for (ii = 0; ii < winSize; ii++) {
            double d = c - (start + ii);

            weights[o * winSize + ii] = exp(-d * d * gaussMultiplier);
        }
    }
}

static int js_round_int(double v)
{
    return (int)floor(v + 0.5);
}

static void gauss_rasterize(const uint32_t *src, int w, int h, const sim_t *sim, const cell_t *cell, const float *positions,
                            int outW, int outH, uint32_t *dst)
{
    const double blendSigma = DEFAULT_BLEND_SIGMA;
    const double gaussMultiplier = 1 / (2 * blendSigma * blendSigma);
    int margin = (int)fmax(1, ceil(sqrt(7 / gaussMultiplier)) - 1);
    static seglist_t cell_list[SC_MAXW + 2];
    static int cell_ready[SC_MAXW + 2];
    static seg_t seg_pool[(SC_MAXW + 2) * SEGS_PER_CELL];
    int seg_pool_n = 0;
    int winSize = 2 + 2 * margin, ox, oy, count = cell->count, cacheRow = -100000;

    build_weights(col_weights, outW, w, winSize, margin, gaussMultiplier);
    build_weights(row_weights, outH, h, winSize, margin, gaussMultiplier);
    memset(visited_stamp, 0, sizeof visited_stamp);
    stamp_counter = 0;

    for (oy = 0; oy < outH; oy++) {
        for (ox = 0; ox < outW; ox++) {
            frag_t f;
            int fragmentBaseKnotIndex, seedMask;
            double cs0 = (w * (ox + 0.5) / outW) - 0.5 + 0.00001, cs1 = (h * (oy + 0.5) / outH) - 0.5 + 0.00001;
            int ULc[2], URc[2], LLc[2], LRc[2];

            f.influencing[0] = f.influencing[1] = f.influencing[2] = f.influencing[3] = 1;
            if ((int)floor(cs1) != cacheRow) {                                  /* a new row of cells: the caches of the old row go */
                int ii;

                cacheRow = (int)floor(cs1);
                reach_pool_n = 0;
                seg_pool_n = 0;
                for (ii = 0; ii < (w + 2) * 16; ii++) reach_off[ii] = -1;
                for (ii = 0; ii < w + 2; ii++) cell_ready[ii] = 0;
            }
            f.cs[0] = cs0; f.cs[1] = cs1;
            fragmentBaseKnotIndex = (int)(2 * floor(cs0) + floor(cs1) * 2 * (w - 1));
            ULc[0] = (int)floor(cs0); ULc[1] = (int)ceil(cs1);
            URc[0] = (int)ceil(cs0);  URc[1] = (int)ceil(cs1);
            LLc[0] = (int)floor(cs0); LLc[1] = (int)floor(cs1);
            LRc[0] = (int)ceil(cs0);  LRc[1] = (int)floor(cs1);
            f.UL[0] = ULc[0]; f.UL[1] = ULc[1];
            f.UR[0] = URc[0]; f.UR[1] = URc[1];
            f.LL[0] = LLc[0]; f.LL[1] = LLc[1];
            f.LR[0] = LRc[0]; f.LR[1] = LRc[1];
            {
                int ci = LLc[0] + 1, k;
                seglist_t *sl = &cell_list[ci];

                if (!cell_ready[ci]) {
                    sl->s = seg_pool + seg_pool_n;
                    sl->x0 = LLc[0];
                    sl->y0 = LLc[1];
                    build_cell_segments(sl, cell, positions, fragmentBaseKnotIndex);
                    seg_pool_n += sl->n;
                    cell_ready[ci] = 1;
                }
                for (k = 0; k < sl->n && (f.influencing[0] | f.influencing[1] | f.influencing[2] | f.influencing[3]); k++) {
                    const seg_t *g = &sl->s[k];

                    if (f.influencing[0] && intersects(f.cs, f.UL, g->a, g->b)) f.influencing[0] = 0;
                    if (f.influencing[1] && intersects(f.cs, f.UR, g->a, g->b)) f.influencing[1] = 0;
                    if (f.influencing[2] && intersects(f.cs, f.LL, g->a, g->b)) f.influencing[2] = 0;
                    if (f.influencing[3] && intersects(f.cs, f.LR, g->a, g->b)) f.influencing[3] = 0;
                }
            }

            {
                double sum0 = 0, sum1 = 0, sum2 = 0, sum3 = 0, weightSum = 0.0;
                int winX = LLc[0] - margin, winY = LLc[1] - margin;
                int colBase = ox * winSize - winX, rowBase = oy * winSize - winY;
                uint32_t result;

                seedMask = (f.influencing[0] ? 1 : 0) | (f.influencing[1] ? 2 : 0) | (f.influencing[2] ? 4 : 0) | (f.influencing[3] ? 8 : 0);
                if (seedMask) {
                    int cacheKey, off, len, ii;

                    cacheKey = ((LLc[0] + 1) << 4) | seedMask;
                    if (reach_off[cacheKey] < 0) {
                        off = find_reachable(sim, w, h, winSize, winX, winY, seedMask, ULc, URc, LLc, LRc, &len);
                        reach_off[cacheKey] = off;
                        reach_len[cacheKey] = len;
                    }
                    off = reach_off[cacheKey];
                    len = reach_len[cacheKey];
                    {
                        const double *cw = &col_weights[ox * winSize], *rw = &row_weights[oy * winSize];
                        const int *rp = &reach_pool[off];

                        for (ii = 0; ii < len; ii++, rp += 3) {
                            uint32_t p = src[rp[0]];
                            double weight = cw[rp[1]] * rw[rp[2]];

                            sum0 += (p & 255) * weight;
                            sum1 += ((p >> 8) & 255) * weight;
                            sum2 += ((p >> 16) & 255) * weight;
                            sum3 += (p >> 24) * weight;
                            weightSum += weight;
                        }
                    }
                }
                if (weightSum == 0) {
                    result = src[clamp_int(js_round_int(cs1), 0, h - 1) * w + clamp_int(js_round_int(cs0), 0, w - 1)];
                } else {
                    result = (uint32_t)clamp_int(js_round_int(sum0 / weightSum), 0, 255) |
                             ((uint32_t)clamp_int(js_round_int(sum1 / weightSum), 0, 255) << 8) |
                             ((uint32_t)clamp_int(js_round_int(sum2 / weightSum), 0, 255) << 16) |
                             ((uint32_t)clamp_int(js_round_int(sum3 / weightSum), 0, 255) << 24);
                }
                dst[oy * outW + ox] = result;
            }
        }
    }
}

/* ---- entry point --------------------------------------------------------------------------------------------------------------- */

/* The graph stages alone (everything before the rendering), for a renderer that draws the result on the graphics card: the card gets the
 * final similarity graph (the g channel of the (2w+1) x (2h+1) grid), and the nodes of the cell graph with their corrected positions, flags and
 * neighbours, which is all the rendering below reads.  Returns the number of nodes, 0 when the picture does not fit. */
static int dp_graph_count;

DP_EXPORT int sc_depixel_graph(const uint32_t *src, int w, int h)
{
    sim_t s0, s1, s2;
    cell_t cell;

    if (w < 2 || h < 2 || w > SC_MAXW || h > SC_MAXH)
        return 0;
    s0.r = sim_buf_r[0]; s0.g = sim_buf_g[0];
    s1.r = sim_buf_r[1]; s1.g = sim_buf_g[1];
    s2.r = sim_buf_r[2]; s2.g = sim_buf_g[2];
    build_similarity(src, w, h, 255.0 / 255, &s0);
    valence_update(&s0, &s1);
    eliminate_crossings(&s1, &s2);
    valence_update(&s2, &s0);
    compute_cell_graph(src, w, h, &s0, &cell);
    optimize_cell_graph(&cell);
    compute_corrected_positions(&cell, cg_opt);
    dp_graph_count = cell.count;
    return dp_graph_count;
}

DP_EXPORT const uint8_t *sc_depixel_sim(void)   { return sim_buf_g[0]; }    /* (2w+1) x (2h+1) bytes: the edges of every pixel */
DP_EXPORT const float *sc_depixel_pos(void)     { return cg_cor; }          /* x, y of every node */
DP_EXPORT const int *sc_depixel_flags(void)     { return cg_flags; }
DP_EXPORT const int *sc_depixel_nb(void)        { return cg_nb; }           /* north, east, south, west neighbour of every node (-1: none) */
DP_EXPORT int sc_depixel_count(void)            { return dp_graph_count; }

int sc_depixel(const uint32_t *src, int w, int h, int scale, uint32_t *dst)
{
    sim_t s0, s1, s2;
    cell_t cell;

    if (w < 2 || h < 2 || w > SC_MAXW || h > SC_MAXH || scale < 1 || scale > 4)
        return 0;
    s0.r = sim_buf_r[0]; s0.g = sim_buf_g[0];
    s1.r = sim_buf_r[1]; s1.g = sim_buf_g[1];
    s2.r = sim_buf_r[2]; s2.g = sim_buf_g[2];
    build_similarity(src, w, h, 255.0 / 255, &s0); /* the default threshold: every colour that the paper's thresholds allow */
    valence_update(&s0, &s1);
    eliminate_crossings(&s1, &s2);
    valence_update(&s2, &s0); /* the final graph is in s0 */
    compute_cell_graph(src, w, h, &s0, &cell);
    optimize_cell_graph(&cell);
    compute_corrected_positions(&cell, cg_opt);
    gauss_rasterize(src, w, h, &s0, &cell, cg_cor, w * scale, h * scale, dst);
    return 1;
}
