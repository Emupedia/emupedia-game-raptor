/* Raptor WASM port - C ports of the x86 assembly modules.
 *
 *   GFX/GFXAPI_A.ASM   (GFX_ScaleLine ... GFX_DisplayScreen)
 *   GFX/PTRAPI_A.ASM   (PTR_Save/Erase/Draw/ReadJoyStick)
 *   SOURCE/TILE_A.ASM  (TILE_Draw ... TILE_DisplayScreen)
 *   SOURCE/MOVIE_A.ASM (ANIM_Render)
 *
 * These are literal translations, including the original's quirks (see the
 * "asm quirk" notes): the goal of the spike is bit-exact behaviour, not
 * optimisation.  The Watcom register calling conventions
 * (#pragma aux ... parm [EDX][ESI]...) in the headers are irrelevant here
 * because every function is an ordinary C function with the same parameter
 * order as the C prototype.
 *
 * Compiled with the GFX flags, so libver.h (LIBVER_GFXREV) is available. */

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef unsigned char  BYTE;
typedef unsigned short WORD;

#define SCREENWIDTH   320
#define SCREENHEIGHT  200
#define TILEWIDTH     32
#define TILEHEIGHT    32
#define MAP_LEFT      16
#define CURSORWIDTH   16
#define CURSORHEIGHT  16

/* --- globals owned by the C modules ------------------------------------- */
extern BYTE *displaybuffer;
extern BYTE *displayscreen;
extern int   stable[324];
extern int   tablelen;
extern int   ud_x, ud_y, ud_lx, ud_ly;
extern int   update_start;
extern BYTE *gfx_inmem;
extern int   gfx_xp, gfx_yp, gfx_lx, gfx_ly, gfx_imga;

extern BYTE *tilepic;
extern BYTE *tilestart;
extern int   tileloopy;
extern int   g_mapleft;

extern int   cursorloopx, cursorloopy;
extern BYTE *cursorstart;
extern BYTE *cursorsave;
extern BYTE *displaypic;
extern int   joy_x, joy_y, joy_buttons;

/* --- platform hooks (platform.c) ---------------------------------------- */
extern void     wasm_present(void);
extern unsigned inp(unsigned port);
extern unsigned outp(unsigned port, unsigned value);

/* Bounds diagnostics for the data-driven routines (they write wherever the
 * sprite data says).  On DOS a wild write silently corrupts memory; here it
 * either does the same or traps with no context, so report the arguments. */
static int in_wasm_memory(const void *p, size_t n)
{
    uintptr_t lim = (uintptr_t)__builtin_wasm_memory_size(0) * 65536u;
    return (uintptr_t)p >= 1024 && (uintptr_t)p + n <= lim;
}

static void bad_args(const char *fn, const void *dest, const void *in, const void *tbl)
{
    fprintf(stderr, "[asm_port] %s: invalid pointer(s) dest=%p in=%p table=%p "
            "displaybuffer=%p wasm_mem=%lu\n", fn, dest, in, tbl,
            (void *)displaybuffer, (unsigned long)__builtin_wasm_memory_size(0) * 65536ul);
    if (in_wasm_memory(in, 32)) {
        const BYTE *b = (const BYTE *)in;
        int i;
        fprintf(stderr, "[asm_port]   first bytes of input:");
        for (i = 0; i < 32; i++) fprintf(stderr, " %02X", b[i]);
        fprintf(stderr, "\n");
    }
    abort();
}

static unsigned rd16(const BYTE *p)
{
    WORD w;
    memcpy(&w, p, sizeof w);
    return w;
}

/* The shade/light tables are 256-byte aligned and the assembly indexes them
 * by replacing the low byte of the table pointer with the pixel value. */
static const BYTE *table_base(const BYTE *t)
{
    return (const BYTE *)((uintptr_t)t & ~(uintptr_t)0xFF);
}

/* ========================================================================
 *  GFXAPI_A.ASM
 * ===================================================================== */

/* Output pixel k comes from the scale table walked back to front. */
void GFX_ScaleLine(BYTE *outmem, BYTE *inmem)
{
    int n = tablelen, k;

    for (k = 0; k < n; k++)
        outmem[k] = inmem[stable[n - 1 - k]];
}

/* Same walk, colour 0 is transparent. */
void GFX_CScaleLine(BYTE *outmem, BYTE *inmem)
{
    int n = tablelen, k;

    for (k = 0; k < n; k++) {
        BYTE v = inmem[stable[n - 1 - k]];
        if (v)
            outmem[k] = v;
    }
}

/* Sprite format: sequence of spans, each a 16-byte header followed by
 * `count` pixel bytes.  Header: +8 = WORD destination offset (0xFFFF ends
 * the sprite), +0xC = WORD pixel count. */
void GFX_ShadeSprite(BYTE *dest, BYTE *inmem, BYTE *dtable)
{
    const BYTE *tbl = table_base(dtable);
    const BYTE *s = inmem;

    if (!in_wasm_memory(tbl, 256) || !in_wasm_memory(dest, 1) || !in_wasm_memory(inmem, 16))
        bad_args("GFX_ShadeSprite", dest, inmem, dtable);

    for (;;) {
        unsigned off = rd16(s + 8);
        unsigned cnt, n;
        BYTE *p;

        if (off == 0xFFFF)
            return;
        cnt = rd16(s + 0xC);
        s += 16 + cnt;                  /* source pixels are skipped */
        p = dest + off;
        n = cnt ? cnt : 1;              /* asm quirk: count 0 still shades 1 pixel */
        if (!in_wasm_memory(p, n) || !in_wasm_memory(s, 2))
            bad_args("GFX_ShadeSprite(span)", p, s, tbl);
        while (n--) {
            *p = tbl[*p];
            p++;
        }
    }
}

void GFX_DrawSprite(BYTE *dest, BYTE *inmem)
{
    const BYTE *s = inmem;

    for (;;) {
        unsigned off = rd16(s + 8);
        unsigned cnt;

        if (off == 0xFFFF)
            return;
        cnt = rd16(s + 0xC);
        s += 16;
        memcpy(dest + off, s, cnt);
        s += cnt;
    }
}

void GFX_DrawChar(BYTE *dest, BYTE *inmem, int lx, int ly, int addx, int color)
{
    int x, y;

    if (lx <= 0 || ly <= 0)             /* asm would wrap a 32-bit counter */
        return;
    for (y = 0; y < ly; y++) {
        for (x = 0; x < lx; x++) {
            BYTE v = inmem[x];
            if (v)
                dest[x] = (BYTE)(v + (BYTE)color);
        }
        inmem += lx + addx;
        dest += SCREENWIDTH;
    }
}

void GFX_Shade(BYTE *outmem, int maxlen, BYTE *dtable)
{
    const BYTE *tbl = table_base(dtable);
    int i;

    for (i = 0; i < maxlen; i++)
        outmem[i] = tbl[outmem[i]];
}

void GFX_PutPic(void)
{
    const BYTE *src = gfx_inmem;
    BYTE *dst = displaybuffer + gfx_xp + gfx_yp * SCREENWIDTH;
    int y;

    /* gfx_imga == 0: source rows are contiguous; otherwise it is the padding
     * skipped after each source row. Both are lx + imga per row. */
    for (y = 0; y < gfx_ly; y++) {
        memcpy(dst, src, (size_t)gfx_lx);
        dst += SCREENWIDTH;
        src += gfx_lx + gfx_imga;
    }
}

void GFX_PutMaskPic(void)
{
    const BYTE *src = gfx_inmem;
    BYTE *dst = displaybuffer + gfx_xp + gfx_yp * SCREENWIDTH;
    int x, y;

    if (gfx_lx <= 0)
        return;
    for (y = 0; y < gfx_ly; y++) {
        for (x = gfx_lx - 1; x >= 0; x--) {
            BYTE v = src[x];
            if (v)
                dst[x] = v;
        }
        dst += SCREENWIDTH;
        src += gfx_imga;                /* asm quirk: imga is the full source stride here */
    }
}

void GFX_DisplayScreen(void)
{
    const BYTE *src = displaybuffer + ud_x + ud_y * SCREENWIDTH;
    BYTE *dst = displayscreen + ud_x + ud_y * SCREENWIDTH;

    if (ud_lx == SCREENWIDTH) {
        if (ud_ly > 0)
            memcpy(dst, src, (size_t)SCREENWIDTH * (size_t)ud_ly);
    } else {
        int rowbytes = (ud_lx >> 2) << 2;   /* rep movsd: whole dwords only */
        int skip = SCREENWIDTH - ud_lx;     /* asm quirk: skip uses the unrounded width */
        int y;

        for (y = 0; y < ud_ly; y++) {
            memcpy(dst, src, (size_t)rowbytes);
            dst += rowbytes + skip;
            src += rowbytes + skip;
        }
    }
    update_start = 0;
    wasm_present();
}

/* ========================================================================
 *  TILE_A.ASM
 * ===================================================================== */

void TILE_Draw(void)
{
    const BYTE *src = tilepic;
    BYTE *dst = tilestart;
    int y;

    for (y = 0; y < TILEHEIGHT; y++) {
        memcpy(dst, src, TILEWIDTH);
        dst += SCREENWIDTH;
        src += TILEWIDTH;
    }
}

void TILE_ClipDraw(void)
{
    const BYTE *src = tilepic;
    BYTE *dst = tilestart;
    int rows = tileloopy >= 1 ? tileloopy : 1;  /* asm quirk: do-while, always 1+ rows */
    int y;

    for (y = 0; y < rows; y++) {
        memcpy(dst, src, TILEWIDTH);
        dst += SCREENWIDTH;
        src += TILEWIDTH;
    }
}

void TILE_ShakeScreen(void)
{
    const BYTE *src = displaybuffer + MAP_LEFT - 4;
    BYTE *dst = displayscreen + g_mapleft - 4;
    int y;

    for (y = 0; y < SCREENHEIGHT; y++) {
        memcpy(dst, src, 296);
        dst += SCREENWIDTH;
        src += SCREENWIDTH;
    }
    wasm_present();
}

void TILE_DisplayScreen(void)
{
    const BYTE *src = displaybuffer + MAP_LEFT;
    BYTE *dst = displayscreen + MAP_LEFT;
    int y;

    for (y = 0; y < SCREENHEIGHT; y++) {
        memcpy(dst, src, 288);
        dst += SCREENWIDTH;
        src += SCREENWIDTH;
    }
    wasm_present();
}

/* ========================================================================
 *  MOVIE_A.ASM
 * ===================================================================== */

/* Animation frame: records of { WORD marker(0 ends) ; WORD ?; WORD dest
 * offset ; WORD count } (8-byte header) followed by `count` bytes. */
void ANIM_Render(BYTE *inmem)
{
    const BYTE *s = inmem;

    for (;;) {
        unsigned off, cnt;

        if (rd16(s) == 0)
            return;
        off = rd16(s + 4);
        cnt = rd16(s + 6);
        s += 8;
        memcpy(displaybuffer + off, s, cnt);
        s += cnt;
    }
}

/* ========================================================================
 *  PTRAPI_A.ASM
 * ===================================================================== */

void PTR_Save(void)
{
    const BYTE *src = cursorstart;
    BYTE *dst = cursorsave;
    int y;

    for (y = 0; y < CURSORHEIGHT; y++) {
        memcpy(dst, src, CURSORWIDTH);
        dst += CURSORWIDTH;
        src += SCREENWIDTH;
    }
}

void PTR_ClipSave(void)
{
    const BYTE *src = cursorstart;
    BYTE *dst = cursorsave;
    int rows = cursorloopy >= 1 ? cursorloopy : 1;   /* asm quirk: do-while */
    int y;

    for (y = 0; y < rows; y++) {
        memcpy(dst, src, CURSORWIDTH);               /* full width, only rows are clipped */
        dst += CURSORWIDTH;
        src += SCREENWIDTH;
    }
}

void PTR_Erase(void)
{
    const BYTE *src = cursorsave;
    BYTE *dst = cursorstart;
    int y;

    for (y = 0; y < CURSORHEIGHT; y++) {
        memcpy(dst, src, CURSORWIDTH);
        dst += SCREENWIDTH;
        src += CURSORWIDTH;
    }
}

void PTR_ClipErase(void)
{
    const BYTE *src = cursorsave;
    BYTE *dst = cursorstart;
    int rows = cursorloopy >= 1 ? cursorloopy : 1;   /* asm quirk: do-while */
    int y;

    for (y = 0; y < rows; y++) {
        if (cursorloopx > 0)
            memcpy(dst, src, (size_t)cursorloopx);
        dst += SCREENWIDTH;
        src += CURSORWIDTH;
    }
}

void PTR_Draw(void)
{
    const BYTE *src = displaypic;
    BYTE *dst = cursorstart;
    int rows = cursorloopy >= 1 ? cursorloopy : 1;   /* asm quirk: do-while */
    int x, y;

    for (y = 0; y < rows; y++) {
        for (x = cursorloopx - 1; x >= 0; x--) {
            BYTE v = src[x];
            if (v)
                dst[x] = v;
        }
        src += CURSORWIDTH;
        dst += SCREENWIDTH;
    }
}

/* Reads the PC game port; the platform's inp(0x201) models "no joystick"
 * (all bits high) so both axes saturate at the loop limit, as on real
 * hardware without a stick. */
void PTR_ReadJoyStick(void)
{
#if (LIBVER_GFXREV < LV_GR_GFXRAP11)
    unsigned ecx = 0x1FF;
#else
    unsigned ecx = 0x3FF;
#endif
    unsigned al, x = 0, y = 0;

    outp(0x201, 0);
    inp(0x201);
    al = inp(0x201);
    joy_buttons = (int)(((~al) & 0xFF) >> 4);

    while (ecx) {
        al = inp(0x201) & 0x0F;
        if (al == 0)
            break;
        x += al & 1;
        y += (al >> 1) & 1;
        ecx--;
    }
    joy_y = (int)y;
    joy_x = (int)x;
}
