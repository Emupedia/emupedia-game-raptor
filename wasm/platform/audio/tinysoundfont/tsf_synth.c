/* Raptor WASM port - TinySoundFont (tsf.h, unmodified, MIT) behind a small API, see tsf_synth.h. */

#include <math.h>
#include <stdlib.h>
#include <string.h>

#define TSF_IMPLEMENTATION
#include "tsf.h"

#include "tsf_synth.h"

#define BLOCK 64                        /* frames per synthesis block */

static tsf   *font;
static float  block[BLOCK * 2];         /* the block being handed out */
static int    block_pos = BLOCK;        /* frames of it already used; BLOCK = empty */

int tsfs_load(const unsigned char *sf2, int len, int rate)
{
    tsf *f;

    if (!sf2 || len < 12)
        return 0;
    f = tsf_load_memory(sf2, len);
    if (!f)
        return 0;
    if (font)
        tsf_close(font);
    font = f;
    tsf_set_output(font, TSF_STEREO_INTERLEAVED, rate, 0.0f);
    tsfs_reset();
    return 1;
}

int tsfs_loaded(void)
{
    return font != NULL;
}

void tsfs_set_rate(int rate)
{
    if (font)
        tsf_set_output(font, TSF_STEREO_INTERLEAVED, rate, 0.0f);
}

void tsfs_reset(void)
{
    int i;

    if (!font)
        return;
    tsf_reset(font);
    /* tsf_reset only starts a 10 ms fade-out of the sounding voices: let them finish unheard, or their
     * tails would leak into whatever is played next and the output would depend on what came before. */
    for (i = 0; i < 24; i++)
        tsf_render_float(font, block, BLOCK, 0);
    tsf_channel_set_presetnumber(font, 9, 0, 1);        /* the drum kit */
    block_pos = BLOCK;                                  /* drop what was rendered ahead: samples then depend only on what happens after a reset */
}

void tsfs_note_on(int chan, int key, int vel127)
{
    if (font)
        tsf_channel_note_on(font, chan, key, (float)vel127 / 127.0f);
}

void tsfs_note_off(int chan, int key)
{
    if (font)
        tsf_channel_note_off(font, chan, key);
}

void tsfs_all_notes_off(int chan)
{
    if (!font)
        return;
    if (chan < 0)
        tsf_note_off_all(font);
    else
        tsf_channel_note_off_all(font, chan);
}

void tsfs_program(int chan, int program)
{
    if (font)
        tsf_channel_set_presetnumber(font, chan, program, chan == 9);
}

void tsfs_pitch(int chan, int wheel14)
{
    if (font)
        tsf_channel_set_pitchwheel(font, chan, wheel14);
}

void tsfs_control(int chan, int controller, int value)
{
    if (font && controller >= 0)
        tsf_channel_midi_control(font, chan, controller, value);
}

void tsfs_render(float *out, int frames)
{
    int f = 0;

    if (!font) {
        memset(out, 0, (size_t)frames * 2 * sizeof(float));
        return;
    }
    while (f < frames) {
        int n;

        if (block_pos >= BLOCK) {
            tsf_render_float(font, block, BLOCK, 0);
            block_pos = 0;
        }
        n = BLOCK - block_pos;
        if (n > frames - f)
            n = frames - f;
        memcpy(out + 2 * f, block + 2 * block_pos, (size_t)n * 2 * sizeof(float));
        block_pos += n;
        f += n;
    }
}
