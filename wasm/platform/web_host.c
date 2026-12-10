/* Raptor WASM port - browser host glue (compiled only for the web target).
 *
 * platform.c emulates the DOS hardware; this file connects it to a browser:
 *
 *   clock     real time (performance.now) instead of the headless virtual clock
 *   yield     the game is a set of nested busy-wait loops.  wasm_pump() runs at
 *             every ISR-state poll, so it is the one place where the game can
 *             hand control back to the browser.  Asyncify (or JSPI) turns the
 *             C stack into something JS can suspend and resume; EM_ASYNC_JS
 *             below is the suspension point.
 *   input     key / pointer events arrive from JS between slices and are
 *             queued here; wasm_pump() delivers them through the game's own
 *             keyboard ISR and mouse callback.
 *   video     the page reads the VGA aperture and DAC straight from wasm
 *             memory on requestAnimationFrame (a CRT scans out continuously)
 *
 * WHEN TO YIELD.  A frame of game logic costs well under a millisecond, but
 * the game then spins until the next 70 Hz tick.  Yielding on every pump would
 * be far too slow, so a yield happens
 *   - when SPIN_LIMIT consecutive pumps found no timer service due (the game
 *     is waiting): sleep until the next service is due; or
 *   - after SLICE_MS of continuous running (long computations, level loads):
 *     yield immediately so input and painting stay responsive.
 */

#ifdef RAPTOR_WEB

#include <emscripten.h>
#include <string.h>

#define SPIN_LIMIT 48
#define SLICE_MS   10.0
#define MAX_SLEEP_MS 16

extern unsigned char wasm_vga_aperture[];
extern unsigned char wasm_vga_pal[];
extern unsigned char wasm_text_vram[];
extern int  wasm_video_mode;
extern int  wasm_stat_core(int which);
extern void wasm_inject_scancode(int sc);
extern void wasm_mouse_event(int kind, int a, int b, int buttons);

/* ---------------------------------------------------------------------- */
/*  clock                                                                  */
/* ---------------------------------------------------------------------- */

static double    base_ms = -1.0;
static long long skip_us;                 /* time the page spent hidden (not game time) */

long long web_clock_us(void)
{
    double now = emscripten_get_now();
    if (base_ms < 0.0)
        base_ms = now;
    return (long long)((now - base_ms) * 1000.0) - skip_us;
}

/* The page calls this after the tab was hidden so the game does not see the
 * pause as elapsed time. */
EMSCRIPTEN_KEEPALIVE void wasm_clock_skip(int us)
{
    skip_us += us;
}

/* ---------------------------------------------------------------------- */
/*  yield                                                                  */
/* ---------------------------------------------------------------------- */

/* Suspends the game for about `ms` milliseconds (0 = just let the browser run
 * its queued events).  While the tab is hidden the game stays suspended. */
EM_ASYNC_JS(void, host_yield, (int ms), {
    if (typeof document !== 'undefined' && document.hidden) {
        var t0 = performance.now();
        await new Promise(function (resolve) {
            var f = function () {
                if (!document.hidden) {
                    document.removeEventListener('visibilitychange', f);
                    resolve();
                }
            };
            document.addEventListener('visibilitychange', f);
        });
        Module['_wasm_clock_skip'](Math.round((performance.now() - t0) * 1000));
        return;
    }
    /* A MessageChannel hop is a full task (input events get to run) without
     * setTimeout's minimum delay. */
    var hop = Module['__hop'] || (Module['__hop'] = function () {
        var ch = new MessageChannel();
        return function () {
            return new Promise(function (resolve) {
                ch.port1.onmessage = resolve;
                ch.port2.postMessage(0);
            });
        };
    }());
    if (ms > 0) {
        /* Timers set from inside a timer callback are stretched to 4 ms once they
         * nest, and every resume of the game here runs inside the previous timer's
         * callback.  One hop first makes this a fresh task, so the timer is exact. */
        await hop();
        await new Promise(function (resolve) { setTimeout(resolve, ms); });
    } else {
        await hop();
    }
});

static int    spin;
static double last_yield_ms;
static int    yields;
static long long hint_at_us = -1;        /* absolute game-clock time something besides a timer is due */

/* A poll loop that is waiting for a hardware event at a known time (the
 * vertical-retrace bit) says when; a sleep must not run past it. */
void web_wake_hint(long long in_us)
{
    hint_at_us = web_clock_us() + in_us;
}

/* Timers fire late, and Chrome stretches setTimeout to 4 ms once timers nest.
 * Sleeping the whole way would hand the game its next tick or retrace edge a
 * few ms late; a game frame that lands on the wrong side of a tick takes an
 * extra tick.  So only the part of the wait that is comfortably longer than
 * that error is slept with a timer; the rest is covered by zero-delay yields,
 * which return within a fraction of a millisecond. */
#define TIMER_SLACK_MS 1

void web_after_pump(int fired, long long due_us)
{
    double now;
    int ms = 0;

    if (fired)
        spin = 0;
    else
        spin++;

    now = emscripten_get_now();
    if (spin < SPIN_LIMIT && now - last_yield_ms < SLICE_MS)
        return;

    if (spin >= SPIN_LIMIT) {           /* the game is waiting: sleep until something is due */
        if (hint_at_us >= 0) {
            long long rem = hint_at_us - web_clock_us();
            if (rem > 0 && rem < due_us)
                due_us = rem;
            if (rem <= 0)
                hint_at_us = -1;        /* stale: that moment already passed */
        }
        ms = (int)(due_us / 1000) - TIMER_SLACK_MS;
        if (ms < 1)
            ms = 0;                     /* too close for a timer: yield and look again */
        if (ms > MAX_SLEEP_MS)
            ms = MAX_SLEEP_MS;
    }
    yields++;
    host_yield(ms);
    last_yield_ms = emscripten_get_now();
    spin = 0;
}

/* ---------------------------------------------------------------------- */
/*  input queues                                                           */
/* ---------------------------------------------------------------------- */

/* The game never sees an event queue: it polls state ("last scancode",
 * "button is down") from its main loop, which runs 23-70 times a second, and
 * the real keyboard/mouse hardware could not change that state faster than a
 * person can press things.  A browser, though, hands over everything that
 * arrived since the last slice in one go, and automated input is far faster
 * than any hand, so unmodified delivery would lose key presses and clicks
 * whose press and release land between two polls.  So delivery paces itself:
 *   - key events are at least KEY_SPACING_MS apart (about one 70 Hz tick), so
 *     "last scancode" is seen for every key of a burst;
 *   - a key or button stays down for at least MIN_HOLD_MS (about one game
 *     frame) before its release is delivered, so a tap is never missed.
 * Nothing is dropped, events are only delayed by tens of milliseconds.
 * Keyboard and pointer are separate queues: a held-back key release must not
 * stall the mouse. */

#define KEY_SPACING_MS 12.0
#define MIN_HOLD_MS    45.0

typedef struct { int kind, a, b, c; } webev_t;

#define QN 512
typedef struct { webev_t ev[QN]; unsigned head, tail; } ring_t;

static ring_t keyq, mouseq;

static webev_t *ring_push(ring_t *r, int kind, int a, int b, int c)
{
    webev_t *e;

    if (r->tail - r->head >= QN)
        return 0;                       /* full: drop (the game drains every pump) */
    e = &r->ev[r->tail++ % QN];
    e->kind = kind; e->a = a; e->b = b; e->c = c;
    return e;
}

/* Keyboard: PC set-1 scancode, down = 1 (make) / 0 (break). */
EMSCRIPTEN_KEEPALIVE void wasm_key_event(int scancode, int down)
{
    ring_push(&keyq, 0, scancode & 0x7F, down, 0);
}

/* Pointer: kind 0 = absolute (a,b = driver units x 0..639, y 0..199),
 * kind 1 = relative motion in driver units.  buttons: bit0 left, bit1 right,
 * bit2 middle.  Consecutive motion with unchanged buttons is merged so a
 * burst of mouse events cannot flood the queue. */
EMSCRIPTEN_KEEPALIVE void wasm_pointer_event(int kind, int a, int b, int buttons)
{
    webev_t *last = (mouseq.tail != mouseq.head) ? &mouseq.ev[(mouseq.tail - 1) % QN] : 0;

    if (last && last->kind == kind && last->c == buttons) {
        if (kind == 0) { last->a = a; last->b = b; }
        else           { last->a += a; last->b += b; }
        return;
    }
    ring_push(&mouseq, kind, a, b, buttons);
}

static double last_key_ms = -1000.0;
static double key_down_ms[128];
static char   key_is_down[128];

static void drain_keys(void)
{
    while (keyq.head != keyq.tail) {
        webev_t *e = &keyq.ev[keyq.head % QN];
        int sc = e->a & 0x7F;
        double now = emscripten_get_now();

        if (now - last_key_ms < KEY_SPACING_MS)
            break;                      /* delivered by a later pump */
        if (!e->b && key_is_down[sc] && now - key_down_ms[sc] < MIN_HOLD_MS)
            break;                      /* too short a tap: hold the release */

        last_key_ms = now;
        if (e->b && !key_is_down[sc]) { /* typematic repeats keep the first press time */
            key_is_down[sc] = 1;
            key_down_ms[sc] = now;
        } else if (!e->b) {
            key_is_down[sc] = 0;
        }
        keyq.head++;
        wasm_inject_scancode(e->b ? sc : (sc | 0x80));
    }
}

static double last_btn_ms = -1000.0, btn_press_ms;
static int    btn_state;

static void drain_mouse(void)
{
    while (mouseq.head != mouseq.tail) {
        webev_t *e = &mouseq.ev[mouseq.head % QN];

        if (e->c != btn_state) {
            double now = emscripten_get_now();

            if (now - last_btn_ms < KEY_SPACING_MS)
                break;
            if ((btn_state & ~e->c) && now - btn_press_ms < MIN_HOLD_MS)
                break;                  /* a button released too soon */
            last_btn_ms = now;
            if (e->c & ~btn_state)
                btn_press_ms = now;
            btn_state = e->c;
        }
        mouseq.head++;
        wasm_mouse_event(e->kind, e->a, e->b, e->c);
    }
}

void web_drain_input(void)
{
    drain_keys();
    drain_mouse();
}

/* ---------------------------------------------------------------------- */
/*  video / diagnostics, read by the page                                  */
/* ---------------------------------------------------------------------- */

EMSCRIPTEN_KEEPALIVE unsigned char *wasm_get_fb(void)   { return wasm_vga_aperture; }   /* 320x200, 8bpp */
EMSCRIPTEN_KEEPALIVE unsigned char *wasm_get_pal(void)  { return wasm_vga_pal; }        /* 256 x RGB, 6-bit */
EMSCRIPTEN_KEEPALIVE unsigned char *wasm_get_text(void) { return wasm_text_vram; }      /* 80x25 char/attr */
EMSCRIPTEN_KEEPALIVE int wasm_get_video_mode(void)      { return wasm_video_mode; }

/* Options the page can change at any time: 0 = quick fades (skip palette loads that change nothing), 1 = mouse smoothing (the ship eases after the pointer). */
extern int wasm_quick_fades, wasm_mouse_smooth;
EMSCRIPTEN_KEEPALIVE void wasm_set_option(int id, int value)
{
    if (id == 0)
        wasm_quick_fades = value != 0;
    else if (id == 1)
        wasm_mouse_smooth = value != 0;
}

/* God mode (the Cheats section of the page): what the game does in it is in SOURCE/ (godmode in RAP.C, INPUT.C, OBJECTS.C, WINDOWS.C).  The page
 * sets it before the game starts (main reads wasm_godmode_start, see patches.mjs) and may change it at any time while the game runs. */
extern int wasm_godmode_start;
extern int godmode;
EMSCRIPTEN_KEEPALIVE void wasm_set_godmode(int on)
{
    wasm_godmode_start = on != 0;
    godmode = on != 0;
}

/* The Easter eggs (the Easter eggs section of the page; the game's side is in platform.c and patches.mjs).  which: 0 the developer's birthday (-1 by the
 * date, -2 none, 0 to 5 a developer), 1 the secret enemies of the ship computer, 2 the Taiwan edition (read as the game starts), 3 the Backspace cheat.  All
 * but the Taiwan edition work at once, in a mission too. */
extern int wasm_egg_bday, wasm_egg_secret, wasm_egg_taiwan, wasm_egg_backspace;
extern void wasm_egg_birthday_apply(void);
EMSCRIPTEN_KEEPALIVE void wasm_set_egg(int which, int value)
{
    switch (which) {
    case 0: wasm_egg_bday = value; wasm_egg_birthday_apply(); break;
    case 1: wasm_egg_secret = value != 0; break;
    case 2: wasm_egg_taiwan = value != 0; break;
    case 3: wasm_egg_backspace = value != 0; break;
    }
}

/* 0 pumps, 1 presents, 2 game clock ms, 3 FRAME_COUNT, 4 yields,
 * 5 mouse events delivered, 6 mouse handler installed, 7 driver position (y<<16|x),
 * 8 palette loads (a fade step is one) */
EMSCRIPTEN_KEEPALIVE int wasm_stat(int which)
{
    return which == 4 ? yields : wasm_stat_core(which);
}

#endif /* RAPTOR_WEB */
