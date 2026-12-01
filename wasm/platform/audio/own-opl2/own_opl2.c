/* Raptor WASM port - YM3812 (OPL2) emulation.
 *
 * The music of DOS Raptor is played by the DMX library through a GENMIDI
 * instrument bank on an OPL2 FM chip.  This is a floating-point model of that
 * chip written for this port from the chip's documented behaviour (YM3812
 * application manual, plus well-known measurements of the envelope and
 * key-scale tables), not a transcription of another emulator:
 *
 *   9 two-operator channels, FM or additive connection, operator-1 feedback
 *   4 waveforms (sine, half sine, absolute sine, quarter-sine pulses)
 *   phase: 20-bit-equivalent accumulator, f = fnum * 2^block * mult / 2^20 * 49716
 *   envelope: attenuation 0..511 in 0.1875 dB units; exponential attack,
 *             linear-in-dB decay / sustain / release, KSR rate scaling,
 *             sustain level, EG type (sustained or percussive)
 *   key scale level, total level, tremolo (3.7 Hz) and vibrato (6.1 Hz)
 *
 * This was the synthesiser of the first audio version of this port.  It is kept as the third
 * choice next to the two Nuked emulators so the three can be compared by ear; the code is
 * unchanged apart from the names (ownopl_*), which keep it apart from the Nuked OPL2/OPL3 API.
 *
 * Not modelled: rhythm (drum) mode, which DMX does not use, the CSM timers,
 * and the chip's integer rounding.  Modulation indices follow the chip: a
 * full-scale operator output moves the next operator's phase by +-4 cycles
 * (feedback 7: +-2 cycles).
 */

#include <math.h>
#include <string.h>

#include "own_opl2.h"

#define NCH 9
#define NOP 18

enum { EG_OFF, EG_ATTACK, EG_DECAY, EG_SUSTAIN, EG_RELEASE };

typedef struct {
    /* registers */
    int am, vib, egt, ksr, mult2;       /* 0x20: tremolo, vibrato, sustained, key-scale rate, multiplier*2 */
    int ksl, tl;                        /* 0x40 */
    int ar, dr;                         /* 0x60 */
    int sl, rr;                         /* 0x80 */
    int wave;                           /* 0xE0 */
    /* runtime */
    int   state;
    float att;                          /* envelope attenuation, 0 (loud) .. 511 (silent) */
    float phase;                        /* waveform index units, 0..1024 */
    float inc;                          /* index units per sample, before vibrato */
    float out1, out2;                   /* previous outputs, for feedback */
    float ksl_att;                      /* key-scale attenuation in envelope units */
    int   rof;                          /* key-scale rate offset */
} op_t;

typedef struct { int fnum, block, keyon, fb, cnt; } chan_t;

static op_t   ops[NOP];
static chan_t chs[NCH];
static float  wavetab[4][1024];
static int    wave_enable, nts, deep_am, deep_vib;
static float  am_phase, vib_phase;
static float  atk_mul[64], dec_step[64];
static int    tables_ready;

static const int   mult_x2[16] = { 1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 30, 30 };
static const int   ksl_rom[16] = { 0, 32, 40, 45, 48, 51, 53, 55, 56, 58, 59, 60, 61, 62, 63, 64 };
static const int   ksl_shift[4] = { 8, 1, 2, 0 };

static int mod_of(int c) { return (c / 3) * 6 + (c % 3); }
static int car_of(int c) { return mod_of(c) + 3; }

static int op_of_offset(int off)
{
    if (off < 0 || off > 0x15 || (off & 7) > 5)
        return -1;
    return (off >> 3) * 6 + (off & 7);
}

static void build_tables(void)
{
    int i, r;

    for (i = 0; i < 1024; i++) {
        float s = sinf((float)(i + 0.5) * (6.2831853f / 1024.0f));
        wavetab[0][i] = s;
        wavetab[1][i] = i < 512 ? s : 0.0f;
        wavetab[2][i] = fabsf(s);
        wavetab[3][i] = (i & 256) ? 0.0f : fabsf(s);
    }
    /* Envelope speed for effective rate R = 4 * rate + key-scale offset.  Each +4
     * halves the time; rate 1 (R = 4) takes 2826 ms from silence to full level
     * (attack) and 39280 ms for the full 96 dB (decay / release). */
    for (r = 0; r < 64; r++) {
        if (r < 4) {
            atk_mul[r] = 1.0f;
            dec_step[r] = 0.0f;
        } else {
            double scale = pow(2.0, -(r - 4) / 4.0);
            double t_att = 2826.24 * scale;         /* ms */
            double t_dec = 39280.0 * scale;
            atk_mul[r] = (float)exp(-6.24 / (t_att * 49.716));     /* attenuation shrinks by 511 -> <1 within t_att */
            dec_step[r] = (float)(511.0 / (t_dec * 49.716));
        }
    }
    tables_ready = 1;
}

static float sustain_units(int sl)
{
    return sl == 15 ? 496.0f : (float)(sl * 16);
}

static int eff_rate(const op_t *o, int nibble)
{
    int r;
    if (!nibble)
        return 0;
    r = nibble * 4 + o->rof;
    return r > 63 ? 63 : r;
}

/* Recomputes everything that depends on a channel's pitch. */
static void chan_update(int c)
{
    chan_t *ch = &chs[c];
    int k, ksv;

    ksv = (ch->block << 1) | ((ch->fnum >> (nts ? 8 : 9)) & 1);
    for (k = 0; k < 2; k++) {
        op_t *o = &ops[k ? car_of(c) : mod_of(c)];
        int ksl;

        o->rof = o->ksr ? ksv : ksv >> 2;
        o->inc = (float)(ch->fnum << ch->block) * (float)o->mult2 / 2048.0f;
        ksl = (ksl_rom[ch->fnum >> 6] << 2) - ((8 - ch->block) << 5);
        if (ksl < 0)
            ksl = 0;
        o->ksl_att = (float)(ksl >> ksl_shift[o->ksl]);
    }
}

static void key_on(op_t *o)
{
    if (o->state == EG_OFF)
        o->att = 511.0f;
    o->state = EG_ATTACK;
    o->phase = 0.0f;
    o->out1 = o->out2 = 0.0f;
}

static void key_off(op_t *o)
{
    if (o->state != EG_OFF)
        o->state = EG_RELEASE;
}

void ownopl_reset(void)
{
    int i;

    if (!tables_ready)
        build_tables();
    memset(ops, 0, sizeof ops);
    memset(chs, 0, sizeof chs);
    for (i = 0; i < NOP; i++) {
        ops[i].mult2 = 1;
        ops[i].att = 511.0f;
        ops[i].state = EG_OFF;
    }
    wave_enable = nts = deep_am = deep_vib = 0;
    am_phase = vib_phase = 0.0f;
}

void ownopl_write(unsigned reg, unsigned v)
{
    int o, c;

    if (!tables_ready)
        ownopl_reset();
    reg &= 0xFF;
    v &= 0xFF;

    switch (reg & 0xE0) {
    case 0x00:
        if (reg == 0x01)
            wave_enable = (v >> 5) & 1;
        else if (reg == 0x08)
            nts = (v >> 6) & 1;
        break;

    case 0x20: case 0x40: case 0x60: case 0x80: case 0xE0:
        o = op_of_offset(reg & 0x1F);
        if (o < 0)
            break;
        switch (reg & 0xE0) {
        case 0x20:
            ops[o].am = (v >> 7) & 1;
            ops[o].vib = (v >> 6) & 1;
            ops[o].egt = (v >> 5) & 1;
            ops[o].ksr = (v >> 4) & 1;
            ops[o].mult2 = mult_x2[v & 15];
            break;
        case 0x40:
            ops[o].ksl = v >> 6;
            ops[o].tl = v & 63;
            break;
        case 0x60:
            ops[o].ar = v >> 4;
            ops[o].dr = v & 15;
            break;
        case 0x80:
            ops[o].sl = v >> 4;
            ops[o].rr = v & 15;
            break;
        case 0xE0:
            ops[o].wave = v & 3;
            break;
        }
        /* pitch-dependent values depend on KSL / KSR / multiplier: refresh both channels sharing a slot */
        for (c = 0; c < NCH; c++)
            if (mod_of(c) == o || car_of(c) == o)
                chan_update(c);
        break;

    case 0xA0:
        c = reg & 0x0F;
        if ((reg & 0xF0) == 0xA0 && c < NCH) {
            chs[c].fnum = (chs[c].fnum & 0x300) | (int)v;
            chan_update(c);
        } else if ((reg & 0xF0) == 0xB0 && c < NCH) {
            int on = (v >> 5) & 1;
            chs[c].fnum = (chs[c].fnum & 0xFF) | ((int)(v & 3) << 8);
            chs[c].block = (v >> 2) & 7;
            chan_update(c);
            if (on && !chs[c].keyon) {
                key_on(&ops[mod_of(c)]);
                key_on(&ops[car_of(c)]);
            } else if (!on && chs[c].keyon) {
                key_off(&ops[mod_of(c)]);
                key_off(&ops[car_of(c)]);
            }
            chs[c].keyon = on;
        } else if (reg == 0xBD) {
            deep_am = (v >> 7) & 1;
            deep_vib = (v >> 6) & 1;
        }
        break;

    case 0xC0:
        c = reg & 0x1F;
        if (c < NCH) {
            chs[c].fb = (v >> 1) & 7;
            chs[c].cnt = v & 1;
        }
        break;
    }
}

static void eg_step(op_t *o)
{
    int r;

    switch (o->state) {
    case EG_ATTACK:
        r = eff_rate(o, o->ar);
        if (r >= 60) {
            o->att = 0.0f;
            o->state = EG_DECAY;
        } else if (r > 0) {
            o->att *= atk_mul[r];
            if (o->att < 0.5f) {
                o->att = 0.0f;
                o->state = EG_DECAY;
            }
        }
        break;
    case EG_DECAY: {
        float sl = sustain_units(o->sl);
        o->att += dec_step[eff_rate(o, o->dr)];
        if (o->att >= sl) {
            o->att = sl;
            o->state = EG_SUSTAIN;
        }
        break; }
    case EG_SUSTAIN:
        if (!o->egt) {                  /* percussive: keeps falling at the release rate */
            o->att += dec_step[eff_rate(o, o->rr)];
            if (o->att >= 511.0f) {
                o->att = 511.0f;
                o->state = EG_OFF;
            }
        }
        break;
    case EG_RELEASE:
        o->att += dec_step[eff_rate(o, o->rr)];
        if (o->att >= 511.0f) {
            o->att = 511.0f;
            o->state = EG_OFF;
        }
        break;
    default:
        break;
    }
}

/* One operator sample.  mod is a phase offset in waveform index units. */
static float op_out(const op_t *o, float mod, float trem)
{
    float att = o->att + (float)(o->tl << 2) + o->ksl_att + (o->am ? trem : 0.0f);
    int idx;

    if (att >= 511.0f)
        return 0.0f;
    idx = ((int)(o->phase + mod + 16384.0f)) & 1023;
    return wavetab[wave_enable ? o->wave : 0][idx] * expf(-att * 0.021586f);
}

static void phase_step(op_t *o, float vibf)
{
    o->phase += o->vib ? o->inc * vibf : o->inc;
    if (o->phase >= 1024.0f)
        o->phase -= 1024.0f * floorf(o->phase * (1.0f / 1024.0f));
}

void ownopl_generate(float *out, int n)
{
    int i, c;

    if (!tables_ready)
        ownopl_reset();

    for (i = 0; i < n; i++) {
        float tri, vibf, trem, mix = 0.0f;

        am_phase += 3.7f / OWNOPL_RATE;
        if (am_phase >= 1.0f) am_phase -= 1.0f;
        vib_phase += 6.1f / OWNOPL_RATE;
        if (vib_phase >= 1.0f) vib_phase -= 1.0f;
        tri = am_phase < 0.5f ? am_phase * 2.0f : 2.0f - am_phase * 2.0f;
        trem = tri * (deep_am ? 25.6f : 5.33f);
        tri = vib_phase < 0.5f ? vib_phase * 4.0f - 1.0f : 3.0f - vib_phase * 4.0f;
        vibf = 1.0f + tri * (deep_vib ? 14.0f : 7.0f) * 0.000578f;

        for (c = 0; c < NOP; c++)
            if (ops[c].state != EG_OFF)
                eg_step(&ops[c]);

        for (c = 0; c < NCH; c++) {
            op_t *m = &ops[mod_of(c)], *k = &ops[car_of(c)];
            float fbmod = 0.0f, mo, ko;

            if (k->state == EG_OFF && !(chs[c].cnt && m->state != EG_OFF))
                continue;

            if (chs[c].fb)
                fbmod = (m->out1 + m->out2) * 4095.0f * ldexpf(1.0f, chs[c].fb - 9);
            mo = m->state != EG_OFF ? op_out(m, fbmod, trem) : 0.0f;
            m->out2 = m->out1;
            m->out1 = mo;
            if (m->state != EG_OFF)
                phase_step(m, vibf);

            if (chs[c].cnt) {           /* additive: both operators are heard */
                ko = k->state != EG_OFF ? op_out(k, 0.0f, trem) : 0.0f;
                mix += mo + ko;
            } else {                    /* FM: the modulator moves the carrier's phase */
                ko = k->state != EG_OFF ? op_out(k, mo * 4095.0f, trem) : 0.0f;
                mix += ko;
            }
            if (k->state != EG_OFF)
                phase_step(k, vibf);
        }
        out[i] = mix * 0.125f;
    }
}
