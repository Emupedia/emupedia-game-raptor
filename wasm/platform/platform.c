/* Raptor WASM port (Phase 0 spike) - emulated DOS platform layer.
 *
 * Instead of rewriting the GFX/KBD/PTR/TSM modules, this file emulates the
 * hardware *beneath* them at the same boundaries the DOS binary used:
 *
 *   VGA DAC ports 0x3C7/0x3C8/0x3C9, retrace 0x3DA   -> shadow palette
 *   keyboard controller port 0x60 + IRQ1 vector      -> scripted/host scancodes
 *   BIOS INT 10h / mouse INT 33h                      -> recorded, no mouse
 *   DPMI DOS-memory allocation                        -> aligned heap memory
 *   TSM timer services (70/15/26 Hz ...)              -> virtual-time scheduler
 *
 * TIME MODEL.  The game busy-waits on FRAME_COUNT, which a timer ISR bumps.
 * Here FRAME_COUNT is redefined (GFXAPI.H) to call wasm_framecount_ref(),
 * which runs wasm_pump(): it advances a *virtual* clock by a fixed step and
 * fires any due TSM services.  A spin loop therefore always terminates, runs
 * as fast as the CPU allows, and is fully deterministic.  In the browser port
 * wasm_pump() is where the real host_yield_tick() (JSPI/Asyncify/worker wait)
 * goes.
 *
 * Headless test hooks are driven by environment variables (Node only):
 *   RAPTOR_OUT          directory for PNG frame dumps
 *   RAPTOR_DUMP         comma list of present numbers to dump, e.g. 1,30,90
 *   RAPTOR_DUMP_EVERY   also dump every Nth present
 *   RAPTOR_DUMP_VSEC    dump the screen every N virtual seconds (even without presents)
 *   RAPTOR_MAX_PRESENTS exit(0) after this many presents (default 600)
 *   RAPTOR_MAX_VSEC     exit(0) after this many virtual seconds (default 120)
 *   RAPTOR_KEYS         scripted input "ms:scancode,..." (negative = release)
 *   RAPTOR_MOUSE        presence of a mouse; value is a script "ms:x:y:buttons,..."
 *                       (x,y in 320x200 pixels, buttons bit0=left bit1=right)
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <emscripten.h>

#include "dos.h"

/* ====================================================================== */
/*  Host (Node) helpers                                                    */
/* ====================================================================== */

#ifdef RAPTOR_WEB
/* Browser build: no environment, no PNG dumps; see web_host.c for the clock,
 * the yield and the input queue. */
extern long long web_clock_us(void);
extern void      web_drain_input(void);
extern void      web_after_pump(int fired, long long due_us);
extern void      web_wake_hint(long long in_us);

static int host_getenv(const char *name, char *out, int cap)
{
    (void)name; (void)out; (void)cap;
    return 0;
}
#else
EM_JS(int, host_getenv, (const char *name, char *out, int cap), {
    var n = '';
    for (var p = name; HEAPU8[p]; p++) n += String.fromCharCode(HEAPU8[p]);
    var v = process.env[n];
    if (v === undefined) return 0;
    var i = 0;
    for (; i < v.length && i < cap - 1; i++) HEAPU8[out + i] = v.charCodeAt(i) & 0x7f;
    HEAPU8[out + i] = 0;
    return i + 1;
});

/* Writes the 320x200 8bpp frame + 6-bit VGA palette as an upscaled PNG. */
EM_JS(void, host_dump_png, (const unsigned char *fb, const unsigned char *pal, const char *path, int scale), {
    var fs = require('fs'), zlib = require('zlib');
    var p = '';
    for (var q = path; HEAPU8[q]; q++) p += String.fromCharCode(HEAPU8[q]);
    var W = 320, H = 200, S = scale, w = W * S, h = H * S, row = w * 3 + 1;
    var raw = Buffer.alloc(row * h);
    for (var y = 0; y < H; y++) {
        var base = y * S * row;
        raw[base] = 0;
        for (var x = 0; x < W; x++) {
            var c = HEAPU8[fb + y * W + x];
            var r = HEAPU8[pal + c * 3] & 63, g = HEAPU8[pal + c * 3 + 1] & 63, b = HEAPU8[pal + c * 3 + 2] & 63;
            var R = (r << 2) | (r >> 4), G = (g << 2) | (g >> 4), B = (b << 2) | (b >> 4);
            for (var sx = 0; sx < S; sx++) {
                var o = base + 1 + (x * S + sx) * 3;
                raw[o] = R; raw[o + 1] = G; raw[o + 2] = B;
            }
        }
        for (var sy = 1; sy < S; sy++) {
            raw[(y * S + sy) * row] = 0;
            raw.copy(raw, (y * S + sy) * row + 1, base + 1, base + row);
        }
    }
    var table = [];
    for (var n = 0; n < 256; n++) {
        var cc = n;
        for (var k = 0; k < 8; k++) cc = (cc & 1) ? (0xEDB88320 ^ (cc >>> 1)) : (cc >>> 1);
        table[n] = cc >>> 0;
    }
    function crc(buf) {
        var c = 0xFFFFFFFF;
        for (var i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 255] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    }
    function chunk(type, data) {
        var len = Buffer.alloc(4); len.writeUInt32BE(data.length);
        var td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
        var cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td));
        return Buffer.concat([len, td, cr]);
    }
    var ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    var png = Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))
    ]);
    fs.writeFileSync(p, png);
});
#endif /* !RAPTOR_WEB */

static int getenv_str(const char *name, char *out, int cap)
{
    return host_getenv(name, out, cap);
}

static int getenv_int(const char *name, int dflt)
{
    char buf[64];
    if (!getenv_str(name, buf, sizeof buf))
        return dflt;
    return atoi(buf);
}

/* ====================================================================== */
/*  Emulated video memory / VGA                                            */
/* ====================================================================== */

unsigned char wasm_vga_aperture[65536];   /* stands in for segment 0xA000 */
unsigned char wasm_text_vram[8192];       /* stands in for segment 0xB800 */
unsigned char wasm_vga_pal[768];          /* 6-bit DAC */
int           wasm_quick_fades;           /* option: skip palette loads that change nothing (see patches.mjs) */
int           wasm_godmode_start;         /* option: the game starts in its god mode (the original reads the S_HOST variable; see patches.mjs) */
int           wasm_mouse_smooth = 1;      /* option: mouse steering eases the ship after the pointer, as the original does (0: see patches.mjs, IPT_GetMouse) */

static unsigned dac_r_idx, dac_r_sub, dac_w_idx, dac_w_sub;
static unsigned palette_sets;               /* writes to the DAC index port: one per GFX_SetPalette */
static unsigned kbd_port60;
int             wasm_video_mode = 3;

/* Clock state lives up here because port 0x3DA (vertical retrace) reads it.
 * vclock_us is virtual time in the headless build and real time (microseconds
 * since the first pump) in the browser build. */
#define RETRACE_PERIOD_US  14286            /* 70 Hz refresh, mode 13h */
#define RETRACE_BLANK_US    1430            /* vertical blanking closes each period */
static long long vclock_us;
static int       in_pump;
static int       irq_off;                   /* _disable(): no virtual interrupts delivered */
extern void      wasm_pump(void);

unsigned inp(unsigned port)
{
    unsigned v;

    switch (port) {
    case 0x3C9:
        v = wasm_vga_pal[(dac_r_idx & 255) * 3 + dac_r_sub];
        if (++dac_r_sub == 3) { dac_r_sub = 0; dac_r_idx = (dac_r_idx + 1) & 255; }
        return v;
    case 0x3DA:                 /* vertical retrace on a real 70 Hz cadence: palette fades take real time */
        wasm_pump();            /* time must pass (and the browser must get control) while the game polls */
#ifdef RAPTOR_WEB
        v = (unsigned)(web_clock_us() % RETRACE_PERIOD_US);
        /* If the game ends up sleeping in this poll loop it must wake exactly at the next
         * edge of the bit: the retrace window is only 1.4 ms of every 14.3 ms, and sleeping
         * through it costs the game a whole refresh per palette step. */
        web_wake_hint(v < RETRACE_PERIOD_US - RETRACE_BLANK_US
                          ? RETRACE_PERIOD_US - RETRACE_BLANK_US - v
                          : RETRACE_PERIOD_US - v);
#else
        if (in_pump || irq_off)
            vclock_us += 50;    /* pump suppressed: port reads still take time, or this could never end */
        v = (unsigned)(vclock_us % RETRACE_PERIOD_US);
#endif
        return (v >= RETRACE_PERIOD_US - RETRACE_BLANK_US) ? 0x08 : 0x00;
    case 0x60:
        return kbd_port60;
    case 0x201:                 /* game port: all bits high = no joystick */
        return 0xFF;
    default:
        return 0;
    }
}

unsigned outp(unsigned port, unsigned value)
{
    switch (port) {
    case 0x3C7: dac_r_idx = value & 255; dac_r_sub = 0; break;
    case 0x3C8: dac_w_idx = value & 255; dac_w_sub = 0; palette_sets++; break;
    case 0x3C9:
        wasm_vga_pal[(dac_w_idx & 255) * 3 + dac_w_sub] = (unsigned char)(value & 0x3F);
        if (++dac_w_sub == 3) { dac_w_sub = 0; dac_w_idx = (dac_w_idx + 1) & 255; }
        break;
    default:
        break;                  /* 0x20 PIC EOI, 0x201 game port trigger, ... */
    }
    return value;
}

unsigned inpw(unsigned port)  { return inp(port); }
unsigned outpw(unsigned port, unsigned value) { return outp(port, value); }

/* ====================================================================== */
/*  INT 10h / INT 33h                                                      */
/* ====================================================================== */

typedef void (*mouse_cb_t)(int bx, int cx, int dx);
static mouse_cb_t mouse_handler;
static int        mouse_mask;
static int        mouse_present;
static int        mouse_x = 320, mouse_y = 100;   /* driver position: x 0..639, y 0..199 */

static int clampi(int v, int lo, int hi)
{
    return v < lo ? lo : v > hi ? hi : v;
}
static void       cfg_init(void);
static int        cfg_done;
extern int        wasm_egg_bday, wasm_egg_secret, wasm_egg_taiwan, wasm_egg_backspace;     /* the Easter eggs: defined below, with their functions */

int int386x(int intno, const union REGS *in, union REGS *out, struct SREGS *seg)
{
    union REGS r = *in;
    (void)seg;

    switch (intno) {
    case 0x10:
        if (r.h.ah == 0x00) {           /* set video mode */
            wasm_video_mode = r.h.al;
            fprintf(stderr, "[wasm] INT10 set video mode %02Xh\n", wasm_video_mode);
        }
        /* AH=02 set cursor etc.: nothing to do */
        break;
    case 0x33:
        switch ((unsigned short)r.w.ax) {
        case 0x00:                      /* reset driver */
            if (!cfg_done)
                cfg_init();
            r.w.ax = mouse_present ? -1 : 0;   /* -1 = installed (see dos.h on signed ax) */
            r.w.bx = mouse_present ? 2 : 0;
            break;
        case 0x04:                      /* set cursor position (driver units) */
            mouse_x = clampi((int)r.x.ecx, 0, 639);
            mouse_y = clampi((int)r.x.edx, 0, 199);
            break;
        case 0x0C:                      /* install event handler */
            mouse_mask = (unsigned short)r.w.cx;
            mouse_handler = (mouse_cb_t)(unsigned long)r.x.edx;
            break;
        default:
            break;
        }
        break;
    default:
        fprintf(stderr, "[wasm] unhandled INT %02Xh AX=%04X\n", intno, (unsigned)(unsigned short)r.w.ax);
        break;
    }
    *out = r;
    return (int)r.x.eax;
}

int int386(int intno, const union REGS *in, union REGS *out)
{
    return int386x(intno, in, out, 0);
}

void segread(struct SREGS *seg)
{
    memset(seg, 0, sizeof *seg);
}

/* ====================================================================== */
/*  Interrupt vectors, date                                                */
/* ====================================================================== */

static wasm_isr_t vectors[256];

wasm_isr_t _dos_getvect(unsigned intno) { return vectors[intno & 255]; }
void _dos_setvect(unsigned intno, wasm_isr_t h) { vectors[intno & 255] = h; }

void _dos_getdate(struct dosdate_t *d)
{
    time_t t = time(0);
    struct tm *tm = localtime(&t);
    d->day = (unsigned char)tm->tm_mday;
    d->month = (unsigned char)(tm->tm_mon + 1);
    d->year = (unsigned short)(tm->tm_year + 1900);
    d->dayofweek = (unsigned char)tm->tm_wday;
}

/* ====================================================================== */
/*  DPMI shim (replaces GFX/APODMX_F/DPMIAPI.C)                            */
/* ====================================================================== */

int _dpmi_lockregion(void *address, unsigned length)   { (void)address; (void)length; return 0; }
int _dpmi_unlockregion(void *address, unsigned length) { (void)address; (void)length; return 0; }

/* "DOS memory" is ordinary 16-byte aligned heap memory so that the game's
 * (segment << 4) pointer reconstruction is exact. */
int _dpmi_dosalloc(unsigned short size, unsigned int *segment)
{
    size_t bytes = (size_t)size * 16;
    void *p;

    if (bytes == 0)
        bytes = 16;
    p = aligned_alloc(16, bytes);
    if (!p)
        return -1;
    memset(p, 0, bytes);
    *segment = (unsigned int)(unsigned long)p >> 4;
    return 0;
}

int _dpmi_getmemsize(void)
{
    return 16 * 1024 * 1024;
}

/* ====================================================================== */
/*  Virtual-time TSM (replaces GFX/APODMX_F/TSMAPI.C + TASK_MAN)           */
/* ====================================================================== */

#define MAX_SERVICES 16
#define PUMP_US      250            /* headless: virtual time per pump, ~57 per 70 Hz frame */
#define MAX_LAG_US   100000         /* web: never catch up on more than 100 ms of missed ticks */

typedef struct {
    void      (*cb)(void);
    int         rate;               /* Hz */
    int         paused;
    int         used;
    long long   acc;                /* rate * microseconds, fires at 1e6 */
} service_t;

static service_t services[MAX_SERVICES];
static unsigned long long pump_count;

extern volatile int framecount;     /* GFXAPI.C */

void TSM_Install(int rate)
{
    (void)rate;
    memset(services, 0, sizeof services);
}

int TSM_NewService(void (*function)(void), int rate, int priority, int pause)
{
    int i;
    (void)priority;
    for (i = 0; i < MAX_SERVICES; i++) {
        if (!services[i].used) {
            services[i].cb = function;
            services[i].rate = rate;
            services[i].paused = pause;
            services[i].acc = 0;
            services[i].used = 1;
            return i;
        }
    }
    return -1;
}

void TSM_DelService(int id)
{
    if (id >= 0 && id < MAX_SERVICES)
        services[id].used = 0;
}

void TSM_PauseService(int id)
{
    if (id >= 0 && id < MAX_SERVICES)
        services[id].paused = 1;
}

void TSM_ResumeService(int id)
{
    if (id >= 0 && id < MAX_SERVICES)
        services[id].paused = 0;
}

void TSM_Remove(void)
{
    memset(services, 0, sizeof services);
}

/* ====================================================================== */
/*  Test-harness configuration, scripted input, frame dumps                */
/* ====================================================================== */

static char out_dir[256] = ".";
static int  dump_list[64], dump_count;
static int  dump_every;
static int  dump_vsec;
static long long next_vdump_us;
static int  max_presents = 600;
static int  max_vsec = 120;

typedef struct { long long at_us; int scancode; } keyev_t;
static keyev_t key_script[256];
static int key_count, key_next;

typedef struct { long long at_us; int x, y, b; } mouseev_t;
static mouseev_t mouse_script[256];
static int mouse_count, mouse_next;

static unsigned present_count;

static void print_summary(void)
{
    fprintf(stderr, "[wasm] summary: presents=%u virtual=%.2fs pumps=%llu\n",
            present_count, (double)vclock_us / 1e6, pump_count);
}

static void cfg_init(void)
{
    char buf[1024], *p;

    cfg_done = 1;
    getenv_str("RAPTOR_OUT", out_dir, sizeof out_dir);
    dump_every = getenv_int("RAPTOR_DUMP_EVERY", 0);
    dump_vsec = getenv_int("RAPTOR_DUMP_VSEC", 0);
    next_vdump_us = (long long)dump_vsec * 1000000LL;
#ifdef RAPTOR_WEB
    max_presents = 0;               /* run until the game itself exits */
    max_vsec = 0;
    mouse_present = 1;              /* a browser always has a pointer */
    vclock_us = web_clock_us();
#else
    max_presents = getenv_int("RAPTOR_MAX_PRESENTS", 600);
    max_vsec = getenv_int("RAPTOR_MAX_VSEC", 120);
    wasm_quick_fades = getenv_int("RAPTOR_QUICK_FADES", 0);
    wasm_godmode_start = getenv_int("RAPTOR_GODMODE", 0);
    wasm_egg_bday = getenv_int("RAPTOR_BDAY", -1);
    wasm_egg_secret = getenv_int("RAPTOR_EGG_SECRET", 0);
    wasm_egg_taiwan = getenv_int("RAPTOR_TAIWAN", 0);
    wasm_egg_backspace = !getenv_int("RAPTOR_NO_BACKSPACE", 0);
#endif

    if (getenv_str("RAPTOR_DUMP", buf, sizeof buf)) {
        for (p = buf; *p && dump_count < 64; ) {
            dump_list[dump_count++] = atoi(p);
            while (*p && *p != ',') p++;
            if (*p == ',') p++;
        }
    }
    if (getenv_str("RAPTOR_KEYS", buf, sizeof buf)) {
        for (p = buf; *p && key_count < 256; ) {
            long ms = strtol(p, &p, 10);
            if (*p != ':') break;
            p++;
            key_script[key_count].at_us = (long long)ms * 1000;
            key_script[key_count].scancode = atoi(p);
            key_count++;
            while (*p && *p != ',') p++;
            if (*p == ',') p++;
        }
    }
    if (getenv_str("RAPTOR_MOUSE", buf, sizeof buf)) {
        mouse_present = 1;
        for (p = buf; *p && mouse_count < 256; ) {
            long ms = strtol(p, &p, 10);
            long x, y, b;
            if (*p != ':') break;
            x = strtol(p + 1, &p, 10);
            if (*p != ':') break;
            y = strtol(p + 1, &p, 10);
            if (*p != ':') break;
            b = strtol(p + 1, &p, 10);
            mouse_script[mouse_count].at_us = (long long)ms * 1000;
            mouse_script[mouse_count].x = (int)x;
            mouse_script[mouse_count].y = (int)y;
            mouse_script[mouse_count].b = (int)b;
            mouse_count++;
            while (*p && *p != ',') p++;
            if (*p == ',') p++;
        }
    }
    atexit(print_summary);
}

/* What main() in RAP.C starts with (see patches.mjs): the page's choice, set before the game starts (wasm_set_godmode in web_host.c), or in the
 * headless build RAPTOR_GODMODE=1.  The environment is read here, on the first call, because main() runs before anything else reads it. */
int wasm_godmode_get(void)
{
#ifndef RAPTOR_WEB
    if (!cfg_done)
        cfg_init();
#endif
    return wasm_godmode_start;
}

/* The Easter eggs of the page (the Easter eggs section; see patches.mjs).  The page sets them before the game starts and, but for the Taiwan edition, at
 * any time while it runs; the headless build reads RAPTOR_BDAY, RAPTOR_EGG_SECRET, RAPTOR_TAIWAN and RAPTOR_NO_BACKSPACE. */
int wasm_egg_bday      = -1;   /* -1: by the date, as the game does; -2: none; 0 to 5: the birthday of that developer (bday[] in RAP.C) */
int wasm_egg_secret    = 0;    /* the ship computer opens the secret enemies without the light code */
int wasm_egg_taiwan    = 0;    /* the game starts as the Taiwan edition (read as it starts) */
int wasm_egg_backspace = 1;    /* the Backspace cheat of the registered game, which the original always has */

extern int bday_num;
extern int bday_flag;
static int egg_cal_num = -1, egg_cal_flag, egg_cal_known;     /* what the date made of them, as RAP_Bday left them */

/* Puts the chosen birthday where the game looks for it (bday_num: the exit scream and the Apogee screen; bday_flag: Scott Host's, the secret enemies). */
void wasm_egg_birthday_apply(void)
{
    if (!egg_cal_known)
        return;                                   /* the game has not worked the date out yet: it will, and then applies the choice */
    if (wasm_egg_bday == -1) {
        bday_num = egg_cal_num;
        bday_flag = egg_cal_flag;
    } else if (wasm_egg_bday < 0) {
        bday_num = -1;
        bday_flag = 0;
    } else {
        bday_num = wasm_egg_bday;
        bday_flag = wasm_egg_bday == 0;
    }
}

/* Called by main() in RAP.C right after RAP_Bday() has looked at the date. */
void wasm_egg_birthday_start(void)
{
#ifndef RAPTOR_WEB
    if (!cfg_done)
        cfg_init();
#endif
    egg_cal_num = bday_num;
    egg_cal_flag = bday_flag;
    egg_cal_known = 1;
    wasm_egg_birthday_apply();
}

int wasm_egg_taiwan_get(void)
{
#ifndef RAPTOR_WEB
    if (!cfg_done)
        cfg_init();
#endif
    return wasm_egg_taiwan;
}

/* Delivers a PC set-1 scancode (bit 7 = break) exactly like IRQ1 would. */
void wasm_inject_scancode(int sc)
{
    wasm_isr_t isr = vectors[9];

    kbd_port60 = (unsigned)sc & 0xFF;
    if (isr)
        isr();
}

/* Delivers a mouse event the way the INT 33h driver's user callback would:
 * kind 0 = absolute position, kind 1 = relative motion, both in driver units
 * (x 0..639, y 0..199).  The driver keeps the position, so a relative event
 * after the game's PTR_SetPos() continues from where the game put the cursor. */
static int mouse_events;

void wasm_mouse_event(int kind, int a, int b, int buttons)
{
    mouse_events++;
    if (kind == 0) {
        mouse_x = a;
        mouse_y = b;
    } else {
        mouse_x += a;
        mouse_y += b;
    }
    mouse_x = clampi(mouse_x, 0, 639);
    mouse_y = clampi(mouse_y, 0, 199);
    if (mouse_handler)
        mouse_handler(buttons & 7, mouse_x, mouse_y);
}

/* The page's touch joystick (wasm/shell/web/touch.js).  The game asks for it once a frame of a mission (IPT_MovePlayer,
 * patched in by wasm/patches.mjs): while the stick is held, it is the ship's movement, whatever Steer with says.  The
 * asking is also how the page knows that a mission is being flown: nothing asks while a dialog or the pause is over
 * it, in a demo, or outside a mission. */
static int       touch_x, touch_y, touch_on;
static long long touch_asked_us = -1000000;

EMSCRIPTEN_KEEPALIVE void wasm_touch_stick(int x, int y, int on)      /* pixels a frame, at most what the keys reach */
{
    touch_x = clampi(x, -10, 10);
    touch_y = clampi(y, -8, 8);
    touch_on = on != 0;
}

EMSCRIPTEN_KEEPALIVE int wasm_touch_playing(void)
{
    return vclock_us - touch_asked_us < 250000;
}

void wasm_touch_frame(void)
{
    touch_asked_us = vclock_us;
}

int wasm_touch_move(int *x, int *y)
{
    if (!touch_on)
        return 0;
    *x = touch_x;
    *y = touch_y;
    return 1;
}

/* Likewise, the game's windows say each time round that the field they are on takes text (SWD_Dialog, patched in):
 * the page then opens the device's keyboard (the pilot's name and callsign). */
static long long text_asked_us = -1000000;

EMSCRIPTEN_KEEPALIVE int wasm_touch_text(void)
{
    return vclock_us - text_asked_us < 250000;
}

void wasm_touch_text_frame(void)
{
    text_asked_us = vclock_us;
}

/* The two volumes of the game's Options window (music_volume and fx_volume of FX.C, 0 to 127) are also the page's Music
 * and Sound FX sliders: one setting with two places to move it.  The page keeps it: it hands the game its levels before
 * the game starts, where they stand in for SETUP.INI's (wasm_volume_start), and again whenever a slider of its own
 * moves; it reads them back (wasm_volume_get) to follow the game's sliders.  which: 0 music, 1 effects. */
extern int music_volume, fx_volume;
void MUS_SetMasterVolume(int volume);

static int page_volume[2] = { -1, -1 };    /* what the page asked for, -1: nothing yet */
static int volumes_read;                   /* a bit each: the game has read that volume, so its variable holds it */
static int volumes_moved;                  /* a bit each: moved by the page since the Options window last asked */

EMSCRIPTEN_KEEPALIVE void wasm_volume_set(int which, int volume)
{
    which = which != 0;
    page_volume[which] = clampi(volume, 0, 127);
    volumes_moved |= 1 << which;
    if (!(volumes_read & (1 << which)))
        return;                             /* the game takes it when it sets up its sound */
    if (which)
        fx_volume = page_volume[which];
    else {
        music_volume = page_volume[which];
        MUS_SetMasterVolume(music_volume);
    }
}

EMSCRIPTEN_KEEPALIVE int wasm_volume_get(int which)    /* -1 until the game has read it */
{
    which = which != 0;
    if (!(volumes_read & (1 << which)))
        return -1;
    return which ? fx_volume : music_volume;
}

int wasm_volume_start(int which, int from_setup)
{
    which = which != 0;
    volumes_read |= 1 << which;
    return page_volume[which] >= 0 ? page_volume[which] : from_setup;
}

/* The Options window asks each time round, and takes over what the page has moved, or it would put its own value back. */
int wasm_volume_moved(int which, int *volume)
{
    which = which != 0;
    if (!(volumes_moved & (1 << which)))
        return 0;
    volumes_moved &= ~(1 << which);
    *volume = page_volume[which];
    return 1;
}

/* High detail, likewise: the Options window's HIGH DETAIL / LOW DETAIL (opt_detail: with it the ships' shadows and the
 * enemy ships' engine flames are drawn) and the page's High detail switch.  Until the page sets it, SETUP.INI's holds. */
extern int opt_detail;
static int page_detail = -1, detail_read, detail_moved;

EMSCRIPTEN_KEEPALIVE void wasm_detail_set(int high)
{
    page_detail = high != 0;
    detail_moved = 1;
    if (detail_read)
        opt_detail = page_detail;
}

EMSCRIPTEN_KEEPALIVE int wasm_detail_get(void)         /* -1 until the game has read it */
{
    return detail_read ? opt_detail != 0 : -1;
}

int wasm_detail_start(int from_setup)
{
    detail_read = 1;
    return page_detail >= 0 ? page_detail : from_setup;
}

int wasm_detail_moved(int *high)
{
    if (!detail_moved)
        return 0;
    detail_moved = 0;
    *high = page_detail;
    return 1;
}

/* Steer with: the game reads Control= of SETUP.INI as it starts and looks at `control` every frame after, so the page
 * can change it while the game runs (it writes SETUP.INI too, for the next start).  0 keyboard, 1 mouse.  A game that
 * started with the DOS joystick (2) has its pointer set up for that: 0 comes back, and the page restarts it. */
extern int control;

EMSCRIPTEN_KEEPALIVE int wasm_control_set(int how)
{
    if ((how != 0 && how != 1) || (control != 0 && control != 1))
        return 0;
    control = how;
    return 1;
}

/* Microseconds until the next unpaused timer service is due (<= 1 s). */
static long long next_due_us(void)
{
    long long best = 1000000LL;
    int i;

    for (i = 0; i < MAX_SERVICES; i++) {
        service_t *s = &services[i];
        if (s->used && !s->paused && s->rate > 0) {
            long long rem = (1000000LL - s->acc + s->rate - 1) / s->rate;
            if (rem < best)
                best = rem;
        }
    }
    return best;
}

extern int playerx, playery;

int wasm_stat_core(int which)
{
    switch (which) {
    case 0: return (int)pump_count;
    case 1: return (int)present_count;
    case 2: return (int)(vclock_us / 1000);
    case 3: return framecount;
    case 5: return mouse_events;
    case 6: return mouse_handler != 0;
    case 7: return (mouse_y << 16) | mouse_x;
    case 8: return (int)palette_sets;
    case 9: return (int)(((unsigned)playery << 16) | ((unsigned)playerx & 0xFFFF));    /* where the ship is (tests) */
    default: return 0;
    }
}

void wasm_pump(void)
{
    int i, fired = 0;
    long long step;

    if (in_pump || irq_off)
        return;
    in_pump = 1;
    if (!cfg_done)
        cfg_init();

#ifdef RAPTOR_WEB
    {   /* Real time.  The catch-up is bounded so a stalled tab does not fire
         * seconds of ticks at once. */
        long long t = web_clock_us();
        step = t - vclock_us;
        if (step < 0)
            step = 0;
        if (step > MAX_LAG_US)
            step = MAX_LAG_US;
        vclock_us = t;
    }
    web_drain_input();
#else
    step = PUMP_US;
    vclock_us += step;
#endif
    pump_count++;

    if (dump_vsec > 0 && vclock_us >= next_vdump_us) {
        char path[512];
        snprintf(path, sizeof path, "%s/vt_%05d.png", out_dir, (int)(next_vdump_us / 1000000LL));
        host_dump_png(wasm_vga_aperture, wasm_vga_pal, path, 3);
        next_vdump_us += (long long)dump_vsec * 1000000LL;
    }

    while (key_next < key_count && key_script[key_next].at_us <= vclock_us) {
        int sc = key_script[key_next++].scancode;
        wasm_inject_scancode(sc < 0 ? ((-sc) | 0x80) : sc);
    }

    while (mouse_next < mouse_count && mouse_script[mouse_next].at_us <= vclock_us) {
        mouseev_t *m = &mouse_script[mouse_next++];
        wasm_mouse_event(0, m->x << 1, m->y, m->b);   /* driver reports x in 640-wide units */
    }

    for (i = 0; i < MAX_SERVICES; i++) {
        service_t *s = &services[i];
        if (!s->used || s->paused)
            continue;
        s->acc += (long long)s->rate * step;
        while (s->acc >= 1000000LL && s->used && !s->paused) {
            s->acc -= 1000000LL;
            fired = 1;
            s->cb();
        }
    }

    if (max_vsec && vclock_us >= (long long)max_vsec * 1000000LL) {
        fprintf(stderr, "[wasm] virtual time limit reached\n");
        in_pump = 0;
        exit(0);
    }
    in_pump = 0;

#ifdef RAPTOR_WEB
    /* Outside in_pump on purpose: the host may suspend the whole game here. */
    web_after_pump(fired, next_due_us());
#else
    (void)fired;
    (void)next_due_us;
#endif
}

void wasm_irq_disable(void) { irq_off = 1; }
void wasm_irq_enable(void)  { irq_off = 0; }

volatile int *wasm_framecount_ref(void)
{
    wasm_pump();
    return &framecount;
}

/* Every read of ISR-updated input state goes through here (see patches.mjs):
 * delivering pending "interrupts" first makes any polling loop terminate. */
volatile int *wasm_poll_ref(volatile int *p)
{
    wasm_pump();
    return p;
}

/* Set while the frame interpolation puts a picture of its own through TILE_DisplayScreen: that is not a frame of the game. */
int wasm_present_quiet;

/* Called whenever a frame has been copied to the VGA aperture. */
void wasm_present(void)
{
    int dump = 0, i;

    if (wasm_present_quiet)
        return;

    if (!cfg_done)
        cfg_init();
    present_count++;

    for (i = 0; i < dump_count; i++)
        if ((unsigned)dump_list[i] == present_count)
            dump = 1;
    if (dump_every > 0 && present_count % (unsigned)dump_every == 0)
        dump = 1;

    if (dump) {
        char path[512];
        snprintf(path, sizeof path, "%s/frame_%05u.png", out_dir, present_count);
        host_dump_png(wasm_vga_aperture, wasm_vga_pal, path, 3);
        fprintf(stderr, "[wasm] dumped %s (virtual %.2fs)\n", path, (double)vclock_us / 1e6);
    }
    if (max_presents && present_count >= (unsigned)max_presents) {
        fprintf(stderr, "[wasm] present limit reached\n");
        exit(0);
    }
}
