/* Raptor WASM port - audio engine behind the DMX API (see audio_engine.h). */

#include <math.h>
#include <stdlib.h>
#include <string.h>

#include "audio_engine.h"
#include "nuked-opl2-lite/opl2.h"
#include "nuked-opl3/opl3.h"
#include "own-opl2/own_opl2.h"
#include "skynettx-opl3/sk_opl3.h"
#include "tinysoundfont/tsf_synth.h"

/* Five synthesisers can play the music, one at a time (ae_set_chip), so they can be compared
 * by ear while a song plays:
 *   AE_CHIP_OPL2  Nuked OPL2 Lite, a YM3812 model: mono, with the chip's lossy output DAC
 *                 (nuked-opl2-lite/NOTICE.md).  One channel at full level is +-0.125 after the
 *                 division by 32768 below.
 *   AE_CHIP_OPL3  Nuked OPL3, a YMF262 model run in its OPL2-compatible mode, which is what a
 *                 Sound Blaster Pro 2 / 16 card was (nuked-opl3/NOTICE.md).
 *   AE_CHIP_OWN   The floating-point OPL2 model written for this port (own-opl2/).
 *   AE_CHIP_SKOPL3 skynettx/raptor's copy of Nuked OPL3, an older revision than AE_CHIP_OPL3
 *                 (skynettx-opl3/NOTICE.md).
 *   AE_CHIP_TSF   Not an OPL chip: a General MIDI SoundFont synthesiser (TinySoundFont) driven
 *                 with the MUS events, as skynettx/raptor plays the music; needs a .sf2 file
 *                 (ae_set_soundfont).
 * The four OPL emulations take the same register writes from the voice driver below.  That
 * driver keeps running, and keeps its register copy, whichever chip is chosen: with AE_CHIP_TSF
 * the writes are just not sent anywhere, which is what lets a switch back replay them. */
#define OPL_NATIVE_RATE 49716           /* chip rate: f = fnum * 2^block * mult / 2^20 * 49716 Hz */
static opl2_chip chip2;
static opl3_chip chip3;
static int       chip_kind = AE_CHIP_OPL2;      /* the one that renders; survives ae_init */
static int       chip_ready;            /* the active chip has been reset: a zeroed Nuked chip has resampling ratio 0 and its generate call never returns */
static void      chip_reset(void);

/* The Nuked chips resample their 49716 Hz output to the output rate themselves (linear
 * interpolation); the own model produces native-rate samples, so this does the same for it. */
static float  own_s0, own_s1;           /* two consecutive native-rate samples */
static double own_t, own_step;          /* position between them, native samples per output sample */

/* The chips cannot be read back, so every register write is also remembered here.  That is what
 * lets ae_set_chip bring the other emulator to the state of the one that was playing. */
static unsigned char reg_val[256];
static unsigned char reg_set[256];      /* 1 once the register has been written since the last reset */

static void chip_poke(unsigned reg, unsigned v)
{
    switch (chip_kind) {
    case AE_CHIP_OPL3:
        OPL3_WriteReg(&chip3, (uint16_t)reg, (uint8_t)v);
        break;
    case AE_CHIP_OWN:
        ownopl_write(reg, v);
        break;
    case AE_CHIP_SKOPL3:
        skopl3_write(reg, v);
        break;
    case AE_CHIP_TSF:
        break;                                  /* the SoundFont synth is driven by events, not registers */
    default:
        OPL2_WriteReg(&chip2, (uint8_t)reg, (uint8_t)v);
        break;
    }
}

static void chip_write(unsigned reg, unsigned v)
{
    reg &= 0xFF;
    reg_val[reg] = (unsigned char)v;
    reg_set[reg] = 1;
    chip_poke(reg, v);
}

static float own_sample(void)
{
    own_t += own_step;
    while (own_t >= 1.0) {
        own_t -= 1.0;
        own_s0 = own_s1;
        ownopl_generate(&own_s1, 1);
    }
    return own_s0 + (own_s1 - own_s0) * (float)own_t;
}

/* One output sample of the active chip, 1.0 = full scale (a channel at full level is +-0.125). */
static float chip_sample(void)
{
    int16_t s[2];

    switch (chip_kind) {
    case AE_CHIP_OPL3:
        OPL3_GenerateResampled(&chip3, s);      /* stereo; in OPL2 mode both sides carry the same mix */
        return (float)s[0] * (1.0f / 32768.0f);
    case AE_CHIP_OWN:
        return own_sample();
    case AE_CHIP_SKOPL3:
        return skopl3_sample();
    case AE_CHIP_TSF:
        return 0.0f;                            /* stereo, rendered in blocks by ae_render */
    default:
        OPL2_GenerateResampled(&chip2, &s[0]);
        return (float)s[0] * (1.0f / 32768.0f);
    }
}

#define MUS_TICK_HZ     140.0
#define NVOICE          9
#define MAX_SONGS       16
#define MAX_SFX         8
#define N_GENMIDI       175

static int   out_rate = 44100;
static float music_gain = 1.8f;         /* OPL channels top out at +-0.125 each; this puts loud songs near 0.9 */
static float sfx_gain = 0.55f;
/* Level of each chip relative to Nuked OPL2 Lite, so that switching does not change the volume: the
 * OPL emulations agree already; the SoundFont synth's trim was set by measuring songs (see audio-test.mjs). */
static const float chip_trim[5] = { 1.0f, 1.0f, 1.0f, 1.0f, 0.9f };    /* SoundFont: the median of the 16 songs came out 0.95 dB louder than OPL2 Lite */
static unsigned frames_rendered;
static float last_peak;

/* ====================================================================== */
/*  Sound effects                                                          */
/* ====================================================================== */

typedef struct {
    int            active, handle, pri;
    unsigned char *data;                /* private copy of the 8-bit unsigned samples */
    int            len;
    double         pos, step;
    float          lv, rv;
    unsigned       age;
} sfx_t;

static sfx_t    sfx[MAX_SFX];
static int      sfx_nchan = MAX_SFX;
static int      sfx_next_handle = 1;
static unsigned sfx_age;

static void sfx_free(sfx_t *s)
{
    free(s->data);
    memset(s, 0, sizeof *s);
}

void ae_sfx_channels(int n)
{
    int i;
    sfx_nchan = n < 1 ? 1 : n > MAX_SFX ? MAX_SFX : n;
    for (i = sfx_nchan; i < MAX_SFX; i++)
        sfx_free(&sfx[i]);
}

/* DMX digital patch: u16 format (3), u16 rate, u32 length, then 16 pad bytes,
 * the samples, and 16 pad bytes; length counts the pads. */
int ae_sfx_play(const unsigned char *p, int pitch, int sep, int volume, int pri)
{
    unsigned rate, length;
    int i, slot = -1, count;
    sfx_t *s;
    float v;

    if (!p || p[0] != 3 || p[1] != 0)
        return -1;
    rate = p[2] | (p[3] << 8);
    length = p[4] | (p[5] << 8) | ((unsigned)p[6] << 16) | ((unsigned)p[7] << 24);
    if (rate < 2000 || length <= 32 || length > 8u * 1024 * 1024)
        return -1;
    count = (int)length - 32;

    for (i = 0; i < sfx_nchan; i++)
        if (!sfx[i].active) { slot = i; break; }
    if (slot < 0) {                     /* steal the least important, oldest voice if the new one outranks it */
        for (i = 0; i < sfx_nchan; i++)
            if (slot < 0 || sfx[i].pri < sfx[slot].pri || (sfx[i].pri == sfx[slot].pri && sfx[i].age < sfx[slot].age))
                slot = i;
        if (slot < 0 || sfx[slot].pri > pri)
            return -1;
        sfx_free(&sfx[slot]);
    }

    s = &sfx[slot];
    s->data = (unsigned char *)malloc((size_t)count);
    if (!s->data)
        return -1;
    memcpy(s->data, p + 8 + 16, (size_t)count);
    s->len = count;
    s->pos = 0.0;
    if (pitch < 0) pitch = 0;
    if (pitch > 255) pitch = 255;
    s->step = (rate / (double)out_rate) * pow(2.0, (pitch - 128) / 64.0);
    if (volume < 0) volume = 0;
    if (volume > 127) volume = 127;
    if (sep < 0) sep = 0;
    if (sep > 255) sep = 255;
    v = volume / 127.0f;
    s->lv = v * (1.0f - (float)(sep * sep) / 65536.0f);                  /* DMX's pan law */
    s->rv = v * (1.0f - (float)((255 - sep) * (255 - sep)) / 65536.0f);
    s->pri = pri;
    s->age = ++sfx_age;
    s->handle = sfx_next_handle++;
    s->active = 1;
    return s->handle;
}

int ae_sfx_playing(int handle)
{
    int i;
    if (handle <= 0)
        return 0;
    for (i = 0; i < MAX_SFX; i++)
        if (sfx[i].active && sfx[i].handle == handle)
            return 1;
    return 0;
}

void ae_sfx_stop(int handle)
{
    int i;
    for (i = 0; i < MAX_SFX; i++)
        if (sfx[i].active && sfx[i].handle == handle)
            sfx_free(&sfx[i]);
}

static void sfx_mix(float *out, int frames)
{
    int i, f;

    for (i = 0; i < MAX_SFX; i++) {
        sfx_t *s = &sfx[i];
        float lv, rv;

        if (!s->active)
            continue;
        lv = s->lv * sfx_gain;
        rv = s->rv * sfx_gain;
        for (f = 0; f < frames; f++) {
            int k = (int)s->pos;
            float frac, a;

            if (k + 1 >= s->len) {
                sfx_free(s);
                break;
            }
            frac = (float)(s->pos - k);
            a = ((float)s->data[k] * (1.0f - frac) + (float)s->data[k + 1] * frac - 128.0f) * (1.0f / 128.0f);
            out[2 * f] += a * lv;
            out[2 * f + 1] += a * rv;
            s->pos += s->step;
        }
    }
}

/* ====================================================================== */
/*  GENMIDI instrument bank                                                */
/* ====================================================================== */

typedef struct { unsigned char tremolo, attack, sustain, waveform, scale, level; } gop_t;
typedef struct {
    gop_t          mod;
    unsigned char  feedback;
    gop_t          car;
    unsigned char  unused;
    short          base_note_offset;
} gvoice_t;
typedef struct {
    unsigned short flags;
    unsigned char  fine_tuning, fixed_note;
    gvoice_t       voice[2];
} ginstr_t;

#define GF_FIXED   0x0001
#define GF_2VOICE  0x0004

typedef char genmidi_size_check[sizeof(ginstr_t) == 36 ? 1 : -1];

static ginstr_t instr[N_GENMIDI];
static int      have_genmidi;

int ae_set_genmidi(const unsigned char *data, int len)
{
    if (!data || len < 8 + N_GENMIDI * 36 || memcmp(data, "#OPL_II#", 8) != 0)
        return 0;
    memcpy(instr, data + 8, sizeof instr);
    have_genmidi = 1;
    return 1;
}

/* ====================================================================== */
/*  OPL voice driver (what DMX did for AdLib / Sound Blaster)              */
/* ====================================================================== */

static const unsigned char vmap[128] = {
    0, 1, 3, 5, 6, 8, 10, 11, 13, 14, 16, 17, 19, 20, 22, 23,
    25, 26, 27, 29, 30, 32, 33, 34, 36, 37, 39, 41, 43, 45, 47, 49,
    50, 52, 54, 55, 57, 59, 60, 61, 63, 64, 66, 67, 68, 69, 71, 72,
    73, 74, 75, 76, 77, 79, 80, 81, 82, 83, 84, 84, 85, 86, 87, 88,
    89, 90, 91, 92, 92, 93, 94, 95, 96, 96, 97, 98, 99, 99, 100, 101,
    101, 102, 103, 103, 104, 105, 105, 106, 107, 107, 108, 109, 109, 110, 110, 111,
    112, 112, 113, 113, 114, 114, 115, 115, 116, 117, 117, 118, 118, 119, 119, 120,
    120, 121, 121, 122, 122, 123, 123, 123, 124, 124, 125, 125, 126, 126, 127, 127
};

static const int op1_off[NVOICE] = { 0, 1, 2, 8, 9, 10, 16, 17, 18 };
static const int op2_off[NVOICE] = { 3, 4, 5, 11, 12, 13, 19, 20, 21 };

typedef struct {
    int program, volume, bend, last_vel;
    int ctl[16];                        /* last value of MUS controllers 1..9, -1 = never set (for the SoundFont synth) */
} mchan_t;

typedef struct {
    int             used;               /* holding a note that has not been released */
    int             chan, key, note, note_vol, ivoice, pri;
    const ginstr_t *ins;
    unsigned        age;                /* allocation / release order */
    int             b0;                 /* last value written to 0xB0 + voice, key bit clear */
} voice_t;

static mchan_t  mch[16];
static voice_t  vox[NVOICE];
static unsigned vox_age;

static void ow(unsigned reg, unsigned v)
{
    if (!chip_ready)
        chip_reset();
    chip_write(reg, v);
}

static void voice_load(int v, const ginstr_t *ins, int ivoice)
{
    const gvoice_t *g = &ins->voice[ivoice];
    int m = op1_off[v], c = op2_off[v];

    ow(0x20 + c, g->car.tremolo);   ow(0x20 + m, g->mod.tremolo);
    ow(0x60 + c, g->car.attack);    ow(0x60 + m, g->mod.attack);
    ow(0x80 + c, g->car.sustain);   ow(0x80 + m, g->mod.sustain);
    ow(0xE0 + c, g->car.waveform);  ow(0xE0 + m, g->mod.waveform);
    ow(0xC0 + v, g->feedback);
    ow(0x40 + m, (g->mod.level & 0x3F) | (g->mod.scale & 0xC0));
}

/* Note velocity and channel volume together set the carrier level. */
static void voice_volume(int v)
{
    voice_t *vo = &vox[v];
    const gvoice_t *g = &vo->ins->voice[vo->ivoice];
    int chvol = mch[vo->chan].volume;
    int midi_volume = 2 * (vmap[chvol] + 1);
    int full = (vmap[vo->note_vol] * midi_volume) >> 9;
    int car = 0x3F - full;

    ow(0x40 + op2_off[v], car | (g->car.scale & 0xC0));
    if ((g->feedback & 1) && g->mod.level != 0x3F) {     /* additive: the modulator is heard too */
        int mod = g->mod.level;
        if (mod < car)
            mod = car;
        ow(0x40 + op1_off[v], mod | (g->mod.scale & 0xC0));
    }
}

static void voice_pitch(int v, int keyon)
{
    voice_t *vo = &vox[v];
    double semis = vo->note + (mch[vo->chan].bend - 128) / 64.0;
    double freq;
    int block, fnum = 1;

    if (vo->ivoice != 0)
        semis += ((vo->ins->fine_tuning / 2) - 64) / 32.0;
    freq = 440.0 * pow(2.0, (semis - 69.0) / 12.0);
    for (block = 0; block < 8; block++) {
        fnum = (int)(freq * (double)(1 << (20 - block)) / OPL_NATIVE_RATE + 0.5);
        if (fnum <= 1023)
            break;
    }
    if (block == 8) {
        block = 7;
        fnum = 1023;
    }
    if (fnum < 1)
        fnum = 1;
    vo->b0 = (block << 2) | (fnum >> 8);
    ow(0xA0 + v, fnum & 0xFF);
    ow(0xB0 + v, vo->b0 | (keyon ? 0x20 : 0));
}

static void voice_off(int v)
{
    ow(0xB0 + v, vox[v].b0);
    vox[v].used = 0;
    vox[v].age = ++vox_age;
}

static int voice_alloc(int pri)
{
    int v, best = -1;

    for (v = 0; v < NVOICE; v++)        /* longest-free first: a released note keeps ringing as long as possible */
        if (!vox[v].used && (best < 0 || vox[v].age < vox[best].age))
            best = v;
    if (best >= 0)
        return best;
    for (v = 0; v < NVOICE; v++)        /* all busy: take the least important, oldest note */
        if (best < 0 || vox[v].pri < vox[best].pri || (vox[v].pri == vox[best].pri && vox[v].age < vox[best].age))
            best = v;
    (void)pri;
    return best;
}

static void voice_start(int ch, int key, int vel, const ginstr_t *ins, int ivoice)
{
    int v = voice_alloc(0);
    voice_t *vo;

    if (v < 0)
        return;
    vo = &vox[v];
    if (vo->used)
        voice_off(v);                   /* stolen: release, then retrigger below */
    vo->used = 1;
    vo->chan = ch;
    vo->key = key;
    vo->ins = ins;
    vo->ivoice = ivoice;
    vo->note_vol = vel;
    vo->age = ++vox_age;
    vo->pri = 0x0F - (ins->voice[ivoice].car.attack >> 4) + 0x0F - (ins->voice[ivoice].car.sustain & 0x0F);
    vo->note = (ins->flags & GF_FIXED) ? ins->fixed_note : key + ins->voice[ivoice].base_note_offset;
    voice_load(v, ins, ivoice);
    voice_volume(v);
    ow(0xB0 + v, 0);                    /* make sure the key-on below is an edge */
    voice_pitch(v, 1);
}

/* The SoundFont synth (AE_CHIP_TSF) is driven by the MUS events directly, mapped to MIDI channels the
 * way skynettx/raptor does: channels 0..8 stay, 15 (percussion) becomes 9, 9..14 move up by one. */
static int tsf_chan(int ch)
{
    return ch < 9 ? ch : ch == 15 ? 9 : ch + 1;
}

/* MUS controller numbers to MIDI controller numbers (skynettx/raptor's map); 0 is the program change. */
static void tsf_controller(int ch, int ctrl, int val)
{
    static const signed char map[16] = { 0, 0, 1, 7, 10, 11, 91, 93, 64, 67, 120, 123, -1, -1, 121, -1 };

    if (ctrl == 0)
        tsfs_program(tsf_chan(ch), val);
    else if (ctrl > 0 && ctrl < 16)
        tsfs_control(tsf_chan(ch), map[ctrl], val);
}

/* Bring the SoundFont synth to the state of the song: programs, controllers, bends and the notes
 * that are sounding (the OPL driver keeps track of those in vox[], whichever chip is playing). */
static void tsf_resume(void)
{
    int c, v, i;

    for (c = 0; c < 16; c++) {
        tsfs_program(tsf_chan(c), mch[c].program);
        for (i = 1; i < 16; i++)
            if (mch[c].ctl[i] >= 0)
                tsf_controller(c, i, mch[c].ctl[i]);
        if (mch[c].bend != 128)
            tsfs_pitch(tsf_chan(c), mch[c].bend * 64);
    }
    for (v = 0; v < NVOICE; v++) {
        int dup = 0;

        if (!vox[v].used)
            continue;
        for (i = 0; i < v; i++)                 /* a two-voice instrument holds two voices for one note */
            if (vox[i].used && vox[i].chan == vox[v].chan && vox[i].key == vox[v].key)
                dup = 1;
        if (!dup)
            tsfs_note_on(tsf_chan(vox[v].chan), vox[v].key, vox[v].note_vol);
    }
}

static void note_on(int ch, int key, int vel)
{
    const ginstr_t *ins;

    if (chip_kind == AE_CHIP_TSF)
        tsfs_note_on(tsf_chan(ch), key, vel);
    if (!have_genmidi)
        return;
    if (ch == 15) {                     /* percussion */
        if (key < 35 || key > 81)
            return;
        ins = &instr[128 + key - 35];
    } else {
        ins = &instr[mch[ch].program & 127];
    }
    voice_start(ch, key, vel, ins, 0);
    if (ins->flags & GF_2VOICE)
        voice_start(ch, key, vel, ins, 1);
}

static void note_off(int ch, int key)
{
    int v;

    if (chip_kind == AE_CHIP_TSF)
        tsfs_note_off(tsf_chan(ch), key);
    for (v = 0; v < NVOICE; v++)
        if (vox[v].used && vox[v].chan == ch && vox[v].key == key)
            voice_off(v);
}

static void notes_off(int ch)
{
    int v;

    if (chip_kind == AE_CHIP_TSF)
        tsfs_all_notes_off(ch < 0 ? -1 : tsf_chan(ch));
    for (v = 0; v < NVOICE; v++)
        if (vox[v].used && (ch < 0 || vox[v].chan == ch))
            voice_off(v);
}

static void bend_channel(int ch)
{
    int v;

    if (chip_kind == AE_CHIP_TSF)
        tsfs_pitch(tsf_chan(ch), mch[ch].bend * 64);
    for (v = 0; v < NVOICE; v++)
        if (vox[v].used && vox[v].chan == ch)
            voice_pitch(v, 1);
}

static void channels_reset(void)
{
    int c, i;
    for (c = 0; c < 16; c++) {
        mch[c].program = 0;
        mch[c].volume = 127;            /* controller 7 default of 100 maps to full scale */
        mch[c].bend = 128;
        mch[c].last_vel = 127;
        for (i = 0; i < 16; i++)
            mch[c].ctl[i] = -1;
    }
    if (chip_kind == AE_CHIP_TSF)
        tsfs_reset();
}

/* ====================================================================== */
/*  MUS sequencer                                                          */
/* ====================================================================== */

typedef struct {
    int            used;
    unsigned char *data;
    int            len, start, end;
    int            chain;               /* song index to continue with, -1 none */
} song_t;

static song_t songs[MAX_SONGS];
static int    cur = -1;                 /* index of the song being played */
static int    mus_pos, mus_delay;
static int    song_volume = 127, master_volume = 127;
static float  fade_gain = 1.0f, fade_step;
static int    fade_left, fading_out;

int ae_mus_register(const unsigned char *d)
{
    int i, start, len, total;

    if (!d || memcmp(d, "MUS\x1A", 4) != 0)
        return -1;
    len = d[4] | (d[5] << 8);
    start = d[6] | (d[7] << 8);
    total = start + len;
    if (len < 4 || start < 16 || total > 65536 + 4096)
        return -1;
    for (i = 0; i < MAX_SONGS; i++)
        if (!songs[i].used)
            break;
    if (i == MAX_SONGS)
        return -1;
    songs[i].data = (unsigned char *)malloc((size_t)total);
    if (!songs[i].data)
        return -1;
    memcpy(songs[i].data, d, (size_t)total);
    songs[i].used = 1;
    songs[i].len = total;
    songs[i].start = start;
    songs[i].end = total;
    songs[i].chain = -1;
    return i + 1;
}

static void song_halt(void)
{
    notes_off(-1);
    cur = -1;
    fading_out = 0;
    fade_left = 0;
    fade_gain = 1.0f;
}

static void song_begin(int idx)
{
    notes_off(-1);
    channels_reset();
    cur = idx;
    mus_pos = songs[idx].start;
    mus_delay = 0;
}

void ae_mus_unregister(int id)
{
    int i;
    if (id < 1 || id > MAX_SONGS || !songs[id - 1].used)
        return;
    if (cur == id - 1)
        song_halt();
    free(songs[id - 1].data);
    memset(&songs[id - 1], 0, sizeof songs[0]);
    for (i = 0; i < MAX_SONGS; i++)
        if (songs[i].chain == id - 1)
            songs[i].chain = -1;
}

int ae_mus_play(int id, int volume, int fade_ms)
{
    if (id < 1 || id > MAX_SONGS || !songs[id - 1].used)
        return -1;
    song_begin(id - 1);
    song_volume = volume < 0 ? 0 : volume > 127 ? 127 : volume;
    fading_out = 0;
    if (fade_ms > 0) {
        fade_left = (int)((double)fade_ms * out_rate / 1000.0);
        if (fade_left < 1)
            fade_left = 1;
        fade_gain = 0.0f;
        fade_step = 1.0f / (float)fade_left;
    } else {
        fade_left = 0;
        fade_gain = 1.0f;
    }
    return 0;
}

int ae_mus_stop(int id)
{
    if (id >= 1 && cur == id - 1)
        song_halt();
    return 0;
}

int ae_mus_fadeout(int id, int ms)
{
    if (id < 1 || cur != id - 1)
        return 0;
    fade_left = (int)((double)ms * out_rate / 1000.0);
    if (fade_left < 1)
        fade_left = 1;
    fade_step = -fade_gain / (float)fade_left;
    fading_out = 1;
    return 0;
}

int ae_mus_chain(int id, int next)
{
    if (id < 1 || id > MAX_SONGS || !songs[id - 1].used)
        return -1;
    songs[id - 1].chain = (next >= 1 && next <= MAX_SONGS && songs[next - 1].used) ? next - 1 : -1;
    return 0;
}

int ae_mus_playing(int id)
{
    return id >= 1 && cur == id - 1;
}

void ae_mus_master(int v)
{
    master_volume = v < 0 ? 0 : v > 127 ? 127 : v;
}

static int mus_byte(void)
{
    const song_t *s = &songs[cur];
    return mus_pos < s->end ? s->data[mus_pos++] : -1;
}

/* One 1/140 s step: run every event group that is due. */
static void mus_tick(void)
{
    if (cur < 0)
        return;
    if (mus_delay > 0) {
        mus_delay--;
        if (mus_delay > 0)
            return;
    }
    for (;;) {
        int desc = mus_byte(), type, ch, last, a, b;

        if (desc < 0) {
            type = 6;
            ch = 0;
            last = 0;
        } else {
            last = desc & 0x80;
            type = (desc >> 4) & 7;
            ch = desc & 15;
        }
        switch (type) {
        case 0:                         /* release note */
            a = mus_byte();
            if (a >= 0) note_off(ch, a & 127);
            break;
        case 1:                         /* play note (+ velocity if bit 7) */
            a = mus_byte();
            if (a < 0) break;
            if (a & 0x80) {
                b = mus_byte();
                if (b >= 0) mch[ch].last_vel = b & 127;
            }
            note_on(ch, a & 127, mch[ch].last_vel);
            break;
        case 2:                         /* pitch wheel */
            a = mus_byte();
            if (a >= 0) {
                mch[ch].bend = a;
                bend_channel(ch);
            }
            break;
        case 3:                         /* system event */
            a = mus_byte();
            if (a == 10 || a == 11)
                notes_off(ch);
            else if (a == 14 && chip_kind == AE_CHIP_TSF)
                tsfs_control(tsf_chan(ch), 121, 0);     /* reset all controllers */
            break;
        case 4:                         /* controller */
            a = mus_byte();
            b = mus_byte();
            if (a < 0 || b < 0) break;
            b &= 127;
            if (a > 0 && a < 16)
                mch[ch].ctl[a] = b;
            if (chip_kind == AE_CHIP_TSF)
                tsf_controller(ch, a, b);
            if (a == 0)
                mch[ch].program = b;
            else if (a == 3)
                mch[ch].volume = b > 100 ? 127 : b * 127 / 100;
            break;
        case 5:                         /* end of measure */
            break;
        case 6:                         /* score end */
            if (songs[cur].chain >= 0 && songs[songs[cur].chain].used) {
                song_begin(songs[cur].chain);
            } else {
                song_halt();
            }
            return;
        default:
            break;
        }
        if (last) {
            int t = 0, byte;
            do {
                byte = mus_byte();
                if (byte < 0)
                    break;
                t = t * 128 + (byte & 127);
            } while (byte & 0x80);
            mus_delay = t;
            if (mus_delay > 0)
                return;
        }
    }
}

/* ====================================================================== */
/*  Setup and rendering                                                    */
/* ====================================================================== */

/* Output frames left until the next 1/140 s sequencer step; carried from one
 * render call to the next, so rendering in any chunk size gives the same samples. */
static double tick_left;

/* Reset the active chip, which resamples its 49716 Hz output to `rate` itself, and make the two
 * start-up writes every OPL music driver makes (Chocolate Doom's opl.c has the same pair).
 * Waveform select must be enabled: OPL2 Lite, like the YM3812, ignores the operators'
 * waveform registers (0xE0..) until register 0x01 bit 5 is set. */
static void chip_hw_reset(uint32_t rate)
{
    switch (chip_kind) {
    case AE_CHIP_OPL3:
        OPL3_Reset(&chip3, rate);
        break;
    case AE_CHIP_OWN:
        ownopl_reset();
        own_s0 = own_s1 = 0.0f;
        own_t = 0.0;
        own_step = (double)OWNOPL_RATE / (double)rate;
        break;
    case AE_CHIP_SKOPL3:
        skopl3_reset(rate);
        break;
    case AE_CHIP_TSF:
        tsfs_set_rate((int)rate);
        tsfs_reset();
        break;
    default:
        OPL2_Reset(&chip2, rate);
        break;
    }
}

static void chip_start(uint32_t rate)
{
    chip_hw_reset(rate);
    chip_ready = 1;
    memset(reg_val, 0, sizeof reg_val);
    memset(reg_set, 0, sizeof reg_set);
    chip_write(0x01, 0x20);                     /* waveform select enable */
    chip_write(0x08, 0x40);                     /* note select: keyboard split on */
}

/* Choose the synthesiser.  The new chip is reset and given every register the old one had, key-on
 * bits last: notes that were sounding start again from their attack, and everything else (the
 * instruments, pitch bends, levels) carries over, so the song goes on without a gap.  The
 * SoundFont synth gets the song's programs, controllers and sounding notes instead.
 * Returns 1 if the chip is now the one playing, 0 if the SoundFont synth was asked for and no
 * SoundFont is loaded (the chip that was playing stays). */
int ae_set_chip(int kind)
{
    int r, old = chip_kind;

    kind = kind >= AE_CHIP_OPL2 && kind <= AE_CHIP_TSF ? kind : AE_CHIP_OPL2;
    if (kind == AE_CHIP_TSF && !tsfs_loaded())
        return 0;
    if (kind == chip_kind)
        return 1;
    chip_kind = kind;
    if (old == AE_CHIP_TSF)
        tsfs_reset();                           /* its notes stop; the chip takes over */
    if (!chip_ready)
        return 1;                               /* the first write or render starts the chosen chip */
    chip_hw_reset((uint32_t)out_rate);
    if (kind == AE_CHIP_TSF) {
        tsf_resume();
        return 1;
    }
    for (r = 0; r < 256; r++)
        if (reg_set[r] && !(r >= 0xB0 && r <= 0xB8) && r != 0xBD)
            chip_poke((unsigned)r, reg_val[r]);
    if (reg_set[0xBD])
        chip_poke(0xBD, reg_val[0xBD]);
    for (r = 0xB0; r <= 0xB8; r++)
        if (reg_set[r])
            chip_poke((unsigned)r, reg_val[r]);
    return 1;
}

int ae_get_chip(void)
{
    return chip_kind;
}

/* Loads a SoundFont (.sf2, copied) for AE_CHIP_TSF; 1 = usable.  A font loaded while the SoundFont
 * synth is playing replaces the old one at once. */
int ae_set_soundfont(const unsigned char *data, int len)
{
    int ok = tsfs_load(data, len, out_rate);

    if (ok && chip_kind == AE_CHIP_TSF && chip_ready)
        tsf_resume();
    return ok;
}

int ae_soundfont_loaded(void)
{
    return tsfs_loaded();
}

static void chip_reset(void)
{
    chip_start((uint32_t)out_rate);
    tick_left = out_rate / MUS_TICK_HZ;
}

void ae_init(void)
{
    int i;

    chip_reset();
    for (i = 0; i < MAX_SFX; i++)
        sfx_free(&sfx[i]);
    for (i = 0; i < MAX_SONGS; i++) {
        free(songs[i].data);
        memset(&songs[i], 0, sizeof songs[0]);
    }
    memset(vox, 0, sizeof vox);
    channels_reset();
    cur = -1;
    fading_out = 0;
    fade_left = 0;
    fade_gain = 1.0f;
    song_volume = master_volume = 127;
    sfx_nchan = MAX_SFX;
    frames_rendered = 0;
    last_peak = 0.0f;
}

void ae_set_rate(int hz)
{
    if (hz >= 8000 && hz <= 192000 && (hz != out_rate || !chip_ready)) {
        out_rate = hz;
        tsfs_set_rate(hz);
        chip_reset();                   /* the chip's resampler is set up for one output rate */
        memset(vox, 0, sizeof vox);
    }
}

/* Test hooks (wasm/tools/audio-test.mjs): drive the chip directly, bypassing DMX.
 * Resetting at the native rate makes generation sample-exact (no resampling). */
void ae_test_opl_reset(int rate)
{
    chip_start((uint32_t)rate);
}

void ae_test_opl_write(unsigned reg, unsigned v)
{
    ow(reg, v);
}

void ae_test_opl_mono(float *out, int n)
{
    int i;

    for (i = 0; i < n; i++)
        out[i] = chip_sample();
}

void ae_set_gains(float music, float sfxg)
{
    music_gain = music;
    sfx_gain = sfxg;
}

static float soft_clip(float x)
{
    float a = fabsf(x);
    if (a <= 0.8f)
        return x;
    a = 0.8f + 0.2f * tanhf((a - 0.8f) * 5.0f);
    return x < 0 ? -a : a;
}

void ae_render(float *out, int frames)
{
    static float sl[2048], sr[2048];    /* the music, left and right (the OPL chips are mono); static: a suspended game may have used most of the stack */
    static float st[2 * 2048];
    int f = 0;
    float peak = 0.0f;

    if (frames > AE_MAX_FRAMES)
        frames = AE_MAX_FRAMES;
    if (!chip_ready)                    /* the page may ask for samples before the game has started its sound system */
        chip_reset();

    while (f < frames) {
        /* Run the chip up to the next sequencer step, step the sequencer, repeat:
         * the step lands on the same output frame however the caller chunks the audio. */
        int n = frames - f, i, until = (int)ceil(tick_left);

        if (until < 1)
            until = 1;
        if (n > until)
            n = until;
        if (n > 2048)
            n = 2048;
        if (chip_kind == AE_CHIP_TSF) {
            tsfs_render(st, n);
            for (i = 0; i < n; i++) {
                sl[i] = st[2 * i];
                sr[i] = st[2 * i + 1];
            }
        } else {
            for (i = 0; i < n; i++)
                sl[i] = sr[i] = chip_sample();
        }

        for (i = 0; i < n; i++) {
            float m;

            if (fade_left > 0) {
                fade_gain += fade_step;
                if (--fade_left == 0) {
                    if (fading_out)
                        song_halt();
                    else
                        fade_gain = 1.0f;
                }
            }
            m = music_gain * chip_trim[chip_kind] * fade_gain
                * (master_volume / 127.0f) * (song_volume / 127.0f);
            out[2 * (f + i)] = sl[i] * m;
            out[2 * (f + i) + 1] = sr[i] * m;
        }
        f += n;
        tick_left -= n;
        if (tick_left <= 0.0) {
            tick_left += out_rate / MUS_TICK_HZ;
            mus_tick();
        }
    }

    sfx_mix(out, frames);

    for (f = 0; f < 2 * frames; f++) {
        float a;
        out[f] = soft_clip(out[f]);
        a = fabsf(out[f]);
        if (a > peak)
            peak = a;
    }
    last_peak = peak;
    frames_rendered += (unsigned)frames;
}

int ae_stat(int which)
{
    int i, n = 0;

    switch (which) {
    case 0:
        for (i = 0; i < MAX_SFX; i++)
            n += sfx[i].active;
        return n;
    case 1:
        return cur + 1;
    case 2:
        for (i = 0; i < NVOICE; i++)
            n += vox[i].used;
        return n;
    case 3:
        return (int)(frames_rendered & 0x7FFFFFFF);
    case 4:
        return (int)(last_peak * 1000.0f);
    default:
        return 0;
    }
}
