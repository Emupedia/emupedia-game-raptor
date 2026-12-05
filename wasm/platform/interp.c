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
 * Scrolling moves the ground one pixel per tick, which cannot be shown in between at 320x200.
 * So the playfield is drawn at whole pixels and the page shifts it down by the fraction
 * (wasm_interp_shift) when it scales the picture up.  Only what moves down as the ground does
 * can be shifted with it.  Anything else would come out up to half a pixel above and below its
 * place in turn, once a tick (the player's ship, standing still, jiggled), so it goes with the
 * HUD into a layer of its own (wasm_interp_hud / wasm_interp_mask) that stays where it is.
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
    unsigned char  op, kind, overlay;      /* overlay: part of the HUD */
    intptr_t       id;
    int            sub;                 /* n-th operation of the same object in this tick */
    unsigned char *pic;
    unsigned       fp;                  /* fingerprint of the start of *pic when it was recorded (see pic_fp) */
    int            v[5];
    int            prev;                /* the same operation in the previous tick, or -1 */
} iop_t;

int interp_recording;

static iop_t    lists[3][MAX_OPS];
static int      counts[3];
static int      rec, ready = -1, prev = -1;     /* lists: being recorded, newest complete, the one before it */
static int      enabled, env_done, check_picture;
static int      key_kind, key_sub, overlay;
static intptr_t key_id;
static double   present_ms, ready_base_ms, ready_ms;
static int      ready_shake, ready_mapleft, ready_scroll;
static int      subpixel = 1;           /* shift the playfield by the fraction of a pixel (wasm_interp_subpixel) */
static int      follow;                 /* the page wants the pictures in layers for lines that follow the ground (wasm_interp_follow) */
static int      layered;                /* the last picture came as playfield + HUD layer + shift */
static double   last_shift, last_phase;
static unsigned hud_tick;               /* the tick the HUD layer was built for */
static unsigned tick_no, frames_rendered;
static int      matched_ops;

static unsigned char scratch[64000];            /* the picture being rebuilt */
static unsigned char out8[64000];               /* the picture that goes to the page: the real screen with the playfield replaced */
static unsigned char hud0[64000], hud255[64000], hudmask[64000];   /* the HUD drawn over 0 and over 255, and where it drew */
static unsigned char lay[64000], laymask[64000];  /* the layer the page leaves unmoved: the HUD and what does not move with the ground */
static unsigned lay_serial;                       /* goes up when that layer changes */
static int      lay_still;                        /* the layer holds more than the HUD */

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
    overlay = 0;
    interp_recording = 1;
}

void interp_key(int kind, intptr_t id)
{
    key_kind = kind;
    key_id = id;
    key_sub = 0;
}

/* A shadow has nothing of its own to be known by but its place in the list that SHADOWS.C draws, and the places move up
 * when a ship ahead in that list goes: matched by place, every shadow behind a destroyed ship set out from its neighbour's
 * spot for a tick, and blinked.  So whoever adds a shadow says first whose it is (INTERP_ShadowOf), the list remembers
 * that by place, and the shadow is drawn under its owner's identity. */
#define SHADOW_PLACES 64                        /* SHADOWS.C holds at most 50 shadows in the air and 25 on the ground */
static intptr_t shadow_owner;
static intptr_t shadow_owners[2][SHADOW_PLACES];

void interp_shadow_of(intptr_t owner)
{
    shadow_owner = owner;
}

void interp_shadow_added(int ground, int place)
{
    if (place >= 0 && place < SHADOW_PLACES)
        shadow_owners[ground != 0][place] = shadow_owner;
}

void interp_shadow_key(int ground, int place)
{
    if (place >= 0 && place < SHADOW_PLACES)
        interp_key(ground ? IK_GSHADOW : IK_SHADOW, shadow_owners[ground != 0][place]);
}

/* The HUD follows: its operations belong to no object. */
void interp_overlay(int on)
{
    overlay = on != 0;
    key_kind = IK_NONE;
    key_id = 0;
    key_sub = 0;
}

/* The sprites a tick drew are in the game's memory for graphics, which the game may free and fill with something else
 * (leaving a mission, a dialog, a purge for new graphics).  Replaying a picture from changed memory draws rubbish or
 * reads outside memory, so the start of each picture (its size and first line, 24 bytes) is remembered and compared
 * before every redraw. */
static unsigned pic_fp(const unsigned char *p)
{
    unsigned h = 2166136261u;
    int i;

    for (i = 0; i < 24; i++)
        h = (h ^ p[i]) * 16777619u;
    return h;
}

static int pics_stale;                          /* a redraw found a picture whose memory has changed */

void interp_op(int op, void *pic, int a, int b, int c, int d, int e)
{
    iop_t *r;

    if (counts[rec] >= MAX_OPS)
        return;
    r = &lists[rec][counts[rec]++];
    r->op = (unsigned char)op;
    r->kind = (unsigned char)key_kind;
    r->overlay = (unsigned char)overlay;
    r->id = key_id;
    r->sub = key_sub++;
    r->pic = (unsigned char *)pic;
    r->fp = pic ? pic_fp((const unsigned char *)pic) : 0;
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
static int scroll_moves[3];                     /* tiles that moved 0, 1 or 2 pixels since the previous tick */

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
    scroll_moves[0] = scroll_moves[1] = scroll_moves[2] = 0;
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
                if (now[i].kind == IK_TILE) {
                    int dy = now[i].v[1] - was->v[1];

                    if (dy >= 0 && dy <= 2)
                        scroll_moves[dy]++;
                }
            }
        }
    }
}

/* ---- replaying a list ---------------------------------------------------------------------- */

static void replay(const iop_t *r, int x, int y, int x2, int y2)
{
    if (r->pic && pic_fp(r->pic) != r->fp) {    /* its memory has been reused: draw nothing, and the page will not use this picture */
        pics_stale = 1;
        return;
    }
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

static int lerp(int from, int to, double alpha, double shift)
{
    return (int)floor(from + (to - from) * alpha - shift + 0.5);
}

/* Does this operation move down the screen as the ground does, `scroll` pixels a tick?  Tiles and ground shadows
 * are the ground; an operation new in this tick has no movement to judge by and goes with it.  An air shadow never
 * does: SHADOW_Draw projects it from its ship's place on the screen, so it goes at its own pace whatever the ship's.
 * Going by the ship's steps, as other things do, put it now with the ground, now apart, and it blinked. */
static int rides_ground(const iop_t *old, const iop_t *r, int scroll)
{
    if (r->kind == IK_SHADOW)
        return 0;
    if (r->kind == IK_TILE || r->kind == IK_GSHADOW || r->prev < 0 || !old)
        return 1;
    return r->v[1] - old[r->prev].v[1] == scroll;
}

enum { PART_ALL, PART_GROUND, PART_STILL };

/* Draws list `now` into the display buffer, objects that were in `old` at their place between the two.
 * which: 0 = the playfield (every operation that is not the HUD, drawn `shift` pixels higher, because the
 * page will move the whole playfield down by that much), 1 = the HUD (where it was drawn), 2 = everything
 * in the order it was recorded (no shift: the picture the game presents).  `part` narrows a pass to the
 * operations that move with the ground at `scroll`, or to those that do not (rides_ground). */
static void draw_pass(const iop_t *old, const iop_t *now, int nnow, double alpha, double shift, int which,
                      int part, int scroll)
{
    int i;

    for (i = 0; i < nnow; i++) {
        const iop_t *r = &now[i];
        int x = r->v[0], y = r->v[1], x2 = r->v[2], y2 = r->v[3];

        if (which == 0 && r->overlay)
            continue;
        if (which == 1 && !r->overlay)
            continue;
        if (part != PART_ALL && rides_ground(old, r, scroll) != (part == PART_GROUND))
            continue;
        if (which != 1 && r->prev >= 0 && old) {
            const iop_t *was = &old[r->prev];

            x = lerp(was->v[0], r->v[0], alpha, 0);
            y = lerp(was->v[1], r->v[1], alpha, which == 0 ? shift : 0);
            if (r->op == IOP_LINE) {
                x2 = lerp(was->v[2], r->v[2], alpha, 0);
                y2 = lerp(was->v[3], r->v[3], alpha, which == 0 ? shift : 0);
            }
        } else if (which == 0 && shift > 0) {       /* new this tick: held where the ground will carry it */
            y = lerp(r->v[1], r->v[1], alpha, shift);
            if (r->op == IOP_LINE)
                y2 = lerp(r->v[3], r->v[3], alpha, shift);
        }
        replay(r, x, y, x2, y2);
    }
}

/* Draws the HUD of a list over 0 and over 255: what came out the same on both, the HUD drew. */
static void build_hud(const iop_t *now, int nnow)
{
    int i;

    memset(hud0, 0, sizeof hud0);
    displaybuffer = hud0;
    draw_pass(NULL, now, nnow, 1.0, 0, 1, PART_ALL, 0);
    memset(hud255, 255, sizeof hud255);
    displaybuffer = hud255;
    draw_pass(NULL, now, nnow, 1.0, 0, 1, PART_ALL, 0);
    for (i = 0; i < 64000; i++) {           /* only the playfield's columns ever reach the screen (TILE_DisplayScreen) */
        int col = i % 320;

        hudmask[i] = hud0[i] == hud255[i] && col >= MAP_LEFT && col < MAP_LEFT + MAP_WIDTH;
    }
}

/* Composes the layer the page puts over the shifted playfield, unmoved: the HUD (build_hud) and, with `still`, whatever
 * does not move with the ground.  The latter is taken from the whole picture drawn unshifted, so that what lies over
 * what stays as the game drew it, wherever such an object drew: a sprite is where its pixels come out the same over 0
 * and over 255, and what shades the picture under it (air shadows, flames) where the whole picture differs from the
 * ground alone.  `base` is a picture to draw both over.  The caller restores displaybuffer. */
static void build_layer(const iop_t *old, const iop_t *now, int nnow, double alpha, int still, int scroll,
                        const unsigned char *base)
{
    static unsigned char full[64000], ground[64000], over0[64000], over255[64000];
    int i, changed = 0;

    if (still) {
        memcpy(full, base, sizeof full);
        displaybuffer = full;
        draw_pass(old, now, nnow, alpha, 0, 2, PART_ALL, scroll);
        memcpy(ground, base, sizeof ground);
        displaybuffer = ground;
        draw_pass(old, now, nnow, alpha, 0, 0, PART_GROUND, scroll);
        memset(over0, 0, sizeof over0);
        displaybuffer = over0;
        draw_pass(old, now, nnow, alpha, 0, 0, PART_STILL, scroll);
        memset(over255, 255, sizeof over255);
        displaybuffer = over255;
        draw_pass(old, now, nnow, alpha, 0, 0, PART_STILL, scroll);
    }
    for (i = 0; i < 64000; i++) {
        int col = i % 320;
        unsigned char m = 0, v = 0;

        if (hudmask[i]) {
            m = 1;
            v = hud0[i];
        } else if (still && col >= MAP_LEFT && col < MAP_LEFT + MAP_WIDTH &&
                   (over0[i] == over255[i] || full[i] != ground[i])) {
            m = 1;
            v = full[i];
        }
        changed |= (m ^ laymask[i]) | (v ^ lay[i]);
        laymask[i] = m;
        lay[i] = v;
    }
    if (changed)
        lay_serial++;
    lay_still = still;
}

static unsigned layered_bad, layered_worst;      /* the results of layered_check, reported with those of self_check */

/* Rebuilding a tick's picture from its list at alpha = 1 must give the picture the game drew:
 * the check that every drawing routine is hooked.  RAPTOR_INTERP_CHECK=1 reports differences. */
static void self_check(void)
{
    static unsigned checked, bad, worst;
    unsigned char *real = displaybuffer;
    int x, y, diff = 0, first = -1;

    memset(scratch, 0xA7, sizeof scratch);
    displaybuffer = scratch;
    draw_pass(NULL, lists[rec], counts[rec], 1.0, 0, 2, PART_ALL, 0);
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
        fprintf(stderr, "[interp] check: %u ticks, %u with differences, worst %u pixels; in layers: %u, worst %u\n",
                checked, bad, worst, layered_bad, layered_worst);
}

/* The same check for the picture in layers: the playfield pass drawn with the ground's full shift, moved down by that
 * (what the page does at alpha = 1) with the unmoved layer over it, must give the picture the game drew, but for the first
 * `shift` rows, which the page fills from the unmoved picture.  And but for what depends on where on the screen it is
 * drawn: air shadows are projected in perspective from the middle of the screen (SHADOW_Draw), and the flames shade
 * in steps worked out from the height left after clipping (FLAME_Up / FLAME_Down, at the top and bottom edge).  Their
 * pixels are allowed to differ where they land, drawn at the place or one row higher. */
static void shadow_footprint(unsigned char *allowed, int dy)
{
    static unsigned char buf[64000];
    static const unsigned char fills[2] = { 100, 150 };
    int k, f, i;

    for (k = 0; k < counts[rec]; k++) {
        const iop_t *r = &lists[rec][k];

        if ((r->op != IOP_SHADOW && r->op != IOP_FLAMEUP && r->op != IOP_FLAMEDOWN) || r->overlay)
            continue;
        for (f = 0; f < 2; f++) {
            memset(buf, fills[f], sizeof buf);
            displaybuffer = buf;
            replay(r, r->v[0], r->v[1] - dy, r->v[2], r->v[3]);
            for (i = 0; i < 64000 - dy * 320; i++)
                if (buf[i] != fills[f])
                    allowed[i + dy * 320] = 1;
        }
    }
}

static void layered_check(void)
{
    static unsigned char pf[64000], allowed[64000];
    unsigned char *real = displaybuffer;
    const iop_t *old = ready >= 0 ? lists[ready] : NULL;
    int sc = 0, sh, x, y, diff = 0, first = -1;

    if (scroll_moves[1] > scroll_moves[sc])
        sc = 1;
    if (scroll_moves[2] > scroll_moves[sc])
        sc = 2;
    sh = sc > 1 ? 1 : sc;
    memset(pf, 0xA7, sizeof pf);
    displaybuffer = pf;
    draw_pass(old, lists[rec], counts[rec], 1.0, sh, 0, sc ? PART_GROUND : PART_ALL, sc);
    build_hud(lists[rec], counts[rec]);
    build_layer(old, lists[rec], counts[rec], 1.0, sc > 0, sc, real);
    hud_tick = tick_no - 1;                 /* the page's redraw builds the HUD of its own tick again */
    memset(allowed, 0, sizeof allowed);
    shadow_footprint(allowed, 0);
    shadow_footprint(allowed, sh);
    displaybuffer = real;
    for (y = sh; y < 200; y++)
        for (x = MAP_LEFT; x < MAP_LEFT + MAP_WIDTH; x++) {
            int i = y * 320 + x, v = pf[(y - sh) * 320 + x];

            if (laymask[i])
                v = lay[i];
            if (v != real[i] && !allowed[i]) {
                if (first < 0)
                    first = i;
                diff++;
            }
        }
    if (diff) {
        layered_bad++;
        if ((unsigned)diff > layered_worst)
            layered_worst = (unsigned)diff;
        if (layered_bad <= 12)
            fprintf(stderr, "[interp] tick %u: layered picture (scroll %d): %d playfield pixels differ (first at x=%d y=%d)\n",
                    tick_no, sc, diff, first % 320, first / 320);
    }
}

void interp_end_tick(int shake, int mapleft)
{
    if (!enabled || !interp_recording)
        return;
    interp_recording = 0;
    if (ready >= 0)
        match(lists[ready], counts[ready], lists[rec], counts[rec]);
    if (check_picture) {
        self_check();
        layered_check();
    }
    prev = ready;
    ready = rec;
    ready_base_ms = present_ms;                 /* the picture before this tick's was presented then */
    ready_ms = emscripten_get_now();
    ready_shake = shake;
    ready_mapleft = mapleft;
    ready_scroll = 0;                           /* the ground moved by what most tiles moved */
    if (scroll_moves[1] > scroll_moves[ready_scroll])
        ready_scroll = 1;
    if (scroll_moves[2] > scroll_moves[ready_scroll])
        ready_scroll = 2;
    tick_no++;
}

void interp_presented(void)
{
    present_ms = emscripten_get_now();
}

/* ---- for the page -------------------------------------------------------------------------- */

/* The picture to show at `now_ms` (the page's performance.now), as 320x200 palette indexes, or NULL when
 * the game is not in a mission or has not drawn two ticks yet (the page then shows the screen as it is). */
extern int wasm_present_quiet;

static unsigned char *saved_buf, *saved_scr;      /* the game's own buffers while a render has them swapped */
static int saved_mapleft, in_render;

/* Puts the game's buffers back and forgets the ticks: for after a render was cut short, by a picture whose memory
 * had changed or (the page calls it) by a trap, which would leave the game drawing into the render's buffers. */
EMSCRIPTEN_KEEPALIVE void wasm_interp_recover(void)
{
    if (in_render) {
        displaybuffer = saved_buf;
        displayscreen = saved_scr;
        g_mapleft = saved_mapleft;
        in_render = 0;
    }
    wasm_present_quiet = 0;
    interp_recording = 0;
    interp_reset();
}

EMSCRIPTEN_KEEPALIVE const unsigned char *wasm_interp_render(double now_ms)
{
    unsigned char *real_buf = displaybuffer, *real_scr = displayscreen;
    int real_mapleft = g_mapleft;
    int was_recording = interp_recording;
    double alpha, shift = 0, phase = 0;
    int still;

    if (!enabled || ready < 0 || prev < 0 || now_ms - ready_ms > STALE_MS)
        return NULL;
    saved_buf = real_buf;
    saved_scr = real_scr;
    saved_mapleft = real_mapleft;
    in_render = 1;
    pics_stale = 0;
    alpha = (now_ms - ready_base_ms) / TICK_MS;
    alpha = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    /* in layers (playfield, HUD, shift) unless the screen is shaking or fading: then the picture as a whole */
    /* The scroll's phase, how far through one pixel of ground movement this picture is, 0 to 1.  The playfield is moved by it
     * (sub-pixel scroll), or only reported (the page's CRT scanlines glide with the ground though the ground itself steps by
     * whole rows); that needs the playfield apart from the information bar, the same layers. */
    layered = (subpixel || follow) && !ready_shake;
    if (layered) {
        phase = ready_scroll * alpha;
        phase = phase > 1 ? 1 : phase;
        shift = subpixel ? phase : 0;
    }
    last_shift = shift;
    last_phase = phase;

    interp_recording = 0;                       /* the redraw's own drawing is not the game's: do not record it (the game may be
                                                 * suspended in the middle of a tick, which goes on recording afterwards) */
    memcpy(out8, real_scr, sizeof out8);        /* the screen as it is: the sides keep what the game put there */
    memcpy(scratch, real_buf, sizeof scratch);
    displaybuffer = scratch;
    displayscreen = out8;
    /* with the playfield about to be shifted, only what moves with the ground is drawn into it */
    still = layered && subpixel && ready_scroll > 0;
    draw_pass(lists[prev], lists[ready], counts[ready], alpha, shift, layered ? 0 : 2,
              still ? PART_GROUND : PART_ALL, ready_scroll);
    g_mapleft = ready_mapleft;
    wasm_present_quiet = 1;                     /* not a frame of the game: it must not count as one */
    if (ready_shake)
        TILE_ShakeScreen();
    else
        TILE_DisplayScreen();
    wasm_present_quiet = 0;
    g_mapleft = real_mapleft;

    if (layered) {
        int fresh = hud_tick != tick_no;        /* the HUD does not change between two ticks: built once per tick */

        if (fresh) {
            build_hud(lists[ready], counts[ready]);
            hud_tick = tick_no;
        }
        if (fresh || still || lay_still)        /* a layer that is only the HUD stays as it is until the next tick */
            build_layer(lists[prev], lists[ready], counts[ready], alpha, still, ready_scroll, real_buf);
    }
    displaybuffer = real_buf;
    displayscreen = real_scr;
    interp_recording = was_recording;
    in_render = 0;
    if (pics_stale) {                           /* a picture was gone from memory: this tick cannot be shown */
        pics_stale = 0;
        interp_reset();
        return NULL;
    }
    frames_rendered++;
    return out8;
}

/* The page shows the unmoved layer of the last picture (the HUD and what does not move with the ground) over the
 * playfield, which it moves down by wasm_interp_shift() pixels (columns 16 to 303 only): NULL unless the last picture
 * was made in layers.  wasm_interp_layer() goes up whenever that layer changes. */
EMSCRIPTEN_KEEPALIVE const unsigned char *wasm_interp_hud(void)  { return layered ? lay : NULL; }
EMSCRIPTEN_KEEPALIVE const unsigned char *wasm_interp_mask(void) { return layered ? laymask : NULL; }
EMSCRIPTEN_KEEPALIVE int wasm_interp_layer(void)                 { return (int)lay_serial; }
EMSCRIPTEN_KEEPALIVE double wasm_interp_shift(void)              { return last_shift; }
EMSCRIPTEN_KEEPALIVE double wasm_interp_phase(void)              { return last_phase; }
EMSCRIPTEN_KEEPALIVE void wasm_interp_follow(int on)             { follow = on != 0; }
EMSCRIPTEN_KEEPALIVE int wasm_interp_tick(void)                  { return (int)tick_no; }
EMSCRIPTEN_KEEPALIVE void wasm_interp_subpixel(int on)           { subpixel = on != 0; }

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

/* For wasm/patches.mjs's test-only hook (RAPTOR_TEST_BOMB): the page sets this to make the next mission frame set off the
 * mega bomb's flash and shake. */
int wasm_test_bomb;
EMSCRIPTEN_KEEPALIVE void wasm_test_set_bomb(int on) { wasm_test_bomb = on; }
