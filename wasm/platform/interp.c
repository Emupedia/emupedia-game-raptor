/* Raptor WASM port - smooth frames between game ticks ("frame interpolation").
 *
 * The game logic runs at 70 / 3 = 23.3 ticks a second and draws one picture per tick.  To
 * show more pictures without touching the logic, the drawing calls of a tick are recorded
 * (the game still draws them as it always did, so the real picture is unchanged), each with
 * the identity of the object it belongs to.  The recorded list of a tick is matched with the
 * one before it, and between ticks the page asks for pictures in which every matched object
 * is drawn at a position between its two places (wasm_interp_render), the way raptor-web
 * does it (src/interp.cpp there, from which the idea and the list of operations come).
 *
 * The game draws a tick's picture right after thinking and presents it three ticks later
 * (the loop in RAP.C waits for FRAME_COUNT).  Interpolating from the previous picture to
 * the new one over that wait costs no extra latency: at its end the new picture is exactly
 * what the game presents.
 *
 * Hooks: the primitives (sprite, shade, tile, shadow, flame, line, box) record themselves,
 * the loops that draw objects tag them (INTERP_Key), and RAP.C marks a tick's start and
 * end, the HUD and the present.  wasm/patches.mjs puts those calls into the mirrored
 * sources.  Everything here is inert unless the page (or RAPTOR_INTERP=1) enables it. */

#include <emscripten.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../compat/interp.h"

/* the game's own drawing routines and state; all arguments are 32-bit ints */
extern unsigned char *displaybuffer;
extern unsigned char *displayscreen;
extern int g_mapleft;
void GFX_PutSprite(unsigned char *inmem, int x, int y);
void GFX_ShadeShape(int opt, unsigned char *inmem, int x, int y);
void GFX_ColorBox(int x, int y, int lx, int ly, int color);
void GFX_VLine(int x, int y, int ly, int color);
void GFX_Line(int x, int y, int x2, int y2, int color);
void FLAME_Up(int ix, int iy, int width, int frame);
void FLAME_Down(int ix, int iy, int width, int frame);
void SHADOW_Draw(unsigned char *pic, int x, int y);
void TILE_Put(unsigned char *inpic, int x, int y);
void TILE_DisplayScreen(void);
void TILE_ShakeScreen(void);

#define MAX_OPS   6144
#define MAX_JUMP  48                    /* farther than this between ticks: a new object, not interpolated */
#define TICK_MS   (3000.0 / 70.0)       /* the game presents every 3 ticks of its 70 Hz clock */
#define STALE_MS  250.0                 /* no tick for this long: the game left the mission loop */
#define MAP_LEFT  16
#define MAP_WIDTH 288

typedef struct {
    unsigned char  op, kind;
    intptr_t       id;
    int            sub;                 /* n-th operation of the same object in this tick */
    unsigned char *pic;
    int            v[5];
    int            prev;                /* the same operation in the previous tick, or -1 */
} iop_t;

int interp_recording;

static iop_t    lists[3][MAX_OPS];
static int      counts[3];
static int      rec, ready = -1, prev = -1;     /* lists: being recorded, newest complete, the one before it */
static int      enabled, env_done, check_picture;
static int      key_kind, key_sub;
static intptr_t key_id;
static double   present_ms, ready_base_ms, ready_ms;
static int      ready_shake, ready_mapleft;
static unsigned tick_no, frames_rendered;
static int      matched_ops;

static unsigned char scratch[64000];            /* the picture being rebuilt */
static unsigned char out8[64000];               /* the picture that goes to the page: the real screen with the playfield replaced */

EMSCRIPTEN_KEEPALIVE void wasm_interp_enable(int on)
{
    enabled = on != 0;
    if (!enabled)
        interp_recording = 0;
}

static void env_init(void)
{
    if (env_done)
        return;
    env_done = 1;
    if (getenv("RAPTOR_INTERP") && atoi(getenv("RAPTOR_INTERP")))
        enabled = 1;
    check_picture = getenv("RAPTOR_INTERP_CHECK") && atoi(getenv("RAPTOR_INTERP_CHECK"));
}

void interp_reset(void)
{
    env_init();
    interp_recording = 0;
    counts[0] = counts[1] = counts[2] = 0;
    rec = 0;
    ready = prev = -1;
}

void interp_begin_tick(void)
{
    env_init();
    if (!enabled)
        return;
    rec = (rec + 1) % 3;                        /* never the newest or the one before it: three lists */
    counts[rec] = 0;
    key_kind = IK_NONE;
    key_id = 0;
    key_sub = 0;
    interp_recording = 1;
}

void interp_key(int kind, intptr_t id)
{
    key_kind = kind;
    key_id = id;
    key_sub = 0;
}

/* The HUD follows: its operations belong to no object. */
void interp_overlay(int on)
{
    (void)on;
    key_kind = IK_NONE;
    key_id = 0;
    key_sub = 0;
}

void interp_op(int op, void *pic, int a, int b, int c, int d, int e)
{
    iop_t *r;

    if (counts[rec] >= MAX_OPS)
        return;
    r = &lists[rec][counts[rec]++];
    r->op = (unsigned char)op;
    r->kind = (unsigned char)key_kind;
    r->id = key_id;
    r->sub = key_sub++;
    r->pic = (unsigned char *)pic;
    r->v[0] = a;
    r->v[1] = b;
    r->v[2] = c;
    r->v[3] = d;
    r->v[4] = e;
    r->prev = -1;
}

/* ---- matching an operation with the same one of the previous tick -------------------------- */

#define HSIZE 16384                             /* a power of two, more than twice MAX_OPS */
static int htab[HSIZE];                         /* index + 1 into the previous list, 0 = empty */

static unsigned hash_of(const iop_t *r)
{
    unsigned h = (unsigned)r->id * 2654435761u;

    h ^= (unsigned)r->kind * 40503u;
    h ^= (unsigned)r->sub * 9973u;
    h ^= (unsigned)r->op * 131u;
    return h ^ (h >> 15);
}

static int same_key(const iop_t *a, const iop_t *b)
{
    return a->kind == b->kind && a->id == b->id && a->sub == b->sub && a->op == b->op;
}

static void match(const iop_t *old, int nold, iop_t *now, int nnow)
{
    int i;

    memset(htab, 0, sizeof htab);
    for (i = 0; i < nold; i++) {
        unsigned h;

        if (old[i].kind == IK_NONE)
            continue;
        h = hash_of(&old[i]) & (HSIZE - 1);
        while (htab[h] && !same_key(&old[htab[h] - 1], &old[i]))
            h = (h + 1) & (HSIZE - 1);
        htab[h] = i + 1;
    }
    matched_ops = 0;
    for (i = 0; i < nnow; i++) {
        unsigned h;

        if (now[i].kind == IK_NONE)
            continue;
        h = hash_of(&now[i]) & (HSIZE - 1);
        while (htab[h] && !same_key(&old[htab[h] - 1], &now[i]))
            h = (h + 1) & (HSIZE - 1);
        if (htab[h]) {
            const iop_t *was = &old[htab[h] - 1];

            if (abs(was->v[0] - now[i].v[0]) <= MAX_JUMP && abs(was->v[1] - now[i].v[1]) <= MAX_JUMP) {
                now[i].prev = htab[h] - 1;
                matched_ops++;
            }
        }
    }
}

/* ---- replaying a list ---------------------------------------------------------------------- */

static void replay(const iop_t *r, int x, int y, int x2, int y2)
{
    switch (r->op) {
    case IOP_SPRITE:     GFX_PutSprite(r->pic, x, y); break;
    case IOP_SHADESHAPE: GFX_ShadeShape(r->v[2], r->pic, x, y); break;
    case IOP_TILE:       TILE_Put(r->pic, x, y); break;
    case IOP_SHADOW:     SHADOW_Draw(r->pic, x, y); break;
    case IOP_LINE:       GFX_Line(x, y, x2, y2, r->v[4]); break;
    case IOP_FLAMEUP:    FLAME_Up(x, y, r->v[2], r->v[3]); break;
    case IOP_FLAMEDOWN:  FLAME_Down(x, y, r->v[2], r->v[3]); break;
    case IOP_COLORBOX:   GFX_ColorBox(x, y, r->v[2], r->v[3], r->v[4]); break;
    case IOP_VLINE:      GFX_VLine(x, y, r->v[2], r->v[3]); break;
    }
}

static int lerp(int from, int to, double alpha)
{
    return (int)floor(from + (to - from) * alpha + 0.5);
}

/* Draws list `now` into the display buffer, objects that were in `old` at their place between the two. */
static void draw_list(const iop_t *old, const iop_t *now, int nnow, double alpha)
{
    int i;

    for (i = 0; i < nnow; i++) {
        const iop_t *r = &now[i];
        int x = r->v[0], y = r->v[1], x2 = r->v[2], y2 = r->v[3];

        if (r->prev >= 0 && old) {
            const iop_t *was = &old[r->prev];

            x = lerp(was->v[0], r->v[0], alpha);
            y = lerp(was->v[1], r->v[1], alpha);
            if (r->op == IOP_LINE) {
                x2 = lerp(was->v[2], r->v[2], alpha);
                y2 = lerp(was->v[3], r->v[3], alpha);
            }
        }
        replay(r, x, y, x2, y2);
    }
}

/* Rebuilding a tick's picture from its list at alpha = 1 must give the picture the game drew:
 * the check that every drawing routine is hooked.  RAPTOR_INTERP_CHECK=1 reports differences. */
static void self_check(void)
{
    static unsigned checked, bad, worst;
    unsigned char *real = displaybuffer;
    int x, y, diff = 0, first = -1;

    memset(scratch, 0xA7, sizeof scratch);
    displaybuffer = scratch;
    draw_list(NULL, lists[rec], counts[rec], 1.0);
    displaybuffer = real;
    for (y = 0; y < 200; y++)
        for (x = MAP_LEFT; x < MAP_LEFT + MAP_WIDTH; x++)
            if (scratch[y * 320 + x] != real[y * 320 + x]) {
                if (first < 0)
                    first = y * 320 + x;
                diff++;
            }
    checked++;
    if (diff) {
        bad++;
        if ((unsigned)diff > worst)
            worst = (unsigned)diff;
        if (bad <= 12)
            fprintf(stderr, "[interp] tick %u: %d ops, %d of %d playfield pixels differ (first at x=%d y=%d)\n",
                    tick_no, counts[rec], diff, MAP_WIDTH * 200, first % 320, first / 320);
    }
    if (checked % 200 == 0)
        fprintf(stderr, "[interp] check: %u ticks, %u with differences, worst %u pixels\n", checked, bad, worst);
}

void interp_end_tick(int shake, int mapleft)
{
    if (!enabled || !interp_recording)
        return;
    interp_recording = 0;
    if (ready >= 0)
        match(lists[ready], counts[ready], lists[rec], counts[rec]);
    if (check_picture)
        self_check();
    prev = ready;
    ready = rec;
    ready_base_ms = present_ms;                 /* the picture before this tick's was presented then */
    ready_ms = emscripten_get_now();
    ready_shake = shake;
    ready_mapleft = mapleft;
    tick_no++;
}

void interp_presented(void)
{
    present_ms = emscripten_get_now();
}

/* ---- for the page -------------------------------------------------------------------------- */

/* The picture to show at `now_ms` (the page's performance.now), as 320x200 palette indexes, or NULL when
 * the game is not in a mission or has not drawn two ticks yet (the page then shows the screen as it is). */
EMSCRIPTEN_KEEPALIVE const unsigned char *wasm_interp_render(double now_ms)
{
    unsigned char *real_buf = displaybuffer, *real_scr = displayscreen;
    int real_mapleft = g_mapleft;
    double alpha;

    if (!enabled || ready < 0 || prev < 0 || now_ms - ready_ms > STALE_MS)
        return NULL;
    alpha = (now_ms - ready_base_ms) / TICK_MS;
    alpha = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;

    interp_recording = 0;                       /* the game may be suspended in the middle of a tick: do not record this */
    memcpy(out8, real_scr, sizeof out8);        /* the screen as it is: the sides keep what the game put there */
    memcpy(scratch, real_buf, sizeof scratch);
    displaybuffer = scratch;
    displayscreen = out8;
    draw_list(lists[prev], lists[ready], counts[ready], alpha);
    g_mapleft = ready_mapleft;
    if (ready_shake)
        TILE_ShakeScreen();
    else
        TILE_DisplayScreen();
    g_mapleft = real_mapleft;
    displaybuffer = real_buf;
    displayscreen = real_scr;
    interp_recording = 0;
    frames_rendered++;
    return out8;
}

/* 0 ticks recorded, 1 operations in the newest tick, 2 of them matched with the tick before, 3 pictures rendered */
EMSCRIPTEN_KEEPALIVE int wasm_interp_info(int which)
{
    switch (which) {
    case 0: return (int)tick_no;
    case 1: return ready >= 0 ? counts[ready] : 0;
    case 2: return matched_ops;
    case 3: return (int)frames_rendered;
    default: return 0;
    }
}
