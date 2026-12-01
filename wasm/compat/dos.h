/* Raptor WASM port - Watcom <dos.h> replacement.
 *
 * Emulates just enough of the 32-bit Watcom DOS API (register unions, INT
 * calls, port I/O, interrupt vectors) for the unmodified game sources to
 * compile.  The implementations live in wasm/platform/platform.c and emulate
 * the hardware at port level (VGA DAC, keyboard controller) rather than the
 * game code being changed. */
#ifndef WASM_COMPAT_DOS_H
#define WASM_COMPAT_DOS_H

#ifdef __cplusplus
extern "C" {
#endif

/* Layout matches Watcom's 32-bit flat <dos.h>: every member is 4 bytes apart
 * so .x.eax / .w.ax / .h.al overlay exactly like on x86.
 * NOTE: the 16-bit register fields are deliberately SIGNED here.  The game
 * tests "regs.w.ax == -1" after INT 33h/AX=0 (mouse present); with an
 * unsigned short that comparison can never be true under standard C. */
struct DWORDREGS {
    unsigned int eax, ebx, ecx, edx, esi, edi, cflag;
};
struct WORDREGS {
    short ax, _1, bx, _2, cx, _3, dx, _4, si, _5, di, _6;
    unsigned short cflag, _7;
};
struct BYTEREGS {
    unsigned char al, ah, _1[2], bl, bh, _2[2], cl, ch, _3[2], dl, dh, _4[2];
};
union REGS {
    struct DWORDREGS x;
    struct WORDREGS  w;
    struct BYTEREGS  h;
};
struct SREGS {
    unsigned short es, cs, ss, ds, fs, gs;
};

struct dosdate_t {
    unsigned char  day;
    unsigned char  month;
    unsigned short year;
    unsigned char  dayofweek;
};

int  int386 (int intno, const union REGS *in, union REGS *out);
int  int386x(int intno, const union REGS *in, union REGS *out, struct SREGS *seg);
void segread(struct SREGS *seg);

unsigned inp  (unsigned port);
unsigned outp (unsigned port, unsigned value);
unsigned inpw (unsigned port);
unsigned outpw(unsigned port, unsigned value);

typedef void (*wasm_isr_t)(void);
wasm_isr_t _dos_getvect(unsigned intno);
void       _dos_setvect(unsigned intno, wasm_isr_t handler);
void       _dos_getdate(struct dosdate_t *date);

/* Virtual interrupts (keyboard ISR, TSM timer services) are only delivered at
 * wasm_pump() points.  _disable()/_enable() must therefore mask that delivery:
 * the game brackets multi-variable reads of ISR-updated state with them (for
 * example SWD_Dialog reading KBD_LASTSCAN + KBD_LASTASCII), and with
 * pump-on-read an unmasked "interrupt" could land between the two reads. */
void wasm_irq_disable(void);
void wasm_irq_enable(void);
#define _enable()   wasm_irq_enable()
#define _disable()  wasm_irq_disable()
#define _chain_intr(f) ((void)(f))

/* Flat model: far pointers degenerate to plain pointers. */
#define FP_OFF(p) ((unsigned)(p))
#define FP_SEG(p) ((unsigned)0)

#ifdef __cplusplus
}
#endif
#endif
