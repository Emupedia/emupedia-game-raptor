/* Raptor WASM port - audio entry points called from JavaScript.
 *
 * The page owns the audio device.  Between game slices it asks for a block of
 * samples (wasm_audio_render) and hands it to an AudioWorklet; the engine's
 * music sequencer and sound-effect voices advance by exactly the frames
 * rendered, so audio time is the only clock the audio state needs. */

#include <emscripten.h>
#include <stdlib.h>

#include "audio_engine.h"

static float         outbuf[AE_MAX_FRAMES * 2];
static unsigned char genmidi_buf[16384];

/* Returns interleaved stereo floats, valid until the next call. */
EMSCRIPTEN_KEEPALIVE float *wasm_audio_render(int frames)
{
    if (frames < 0)
        frames = 0;
    if (frames > AE_MAX_FRAMES)
        frames = AE_MAX_FRAMES;
    ae_render(outbuf, frames);
    return outbuf;
}

EMSCRIPTEN_KEEPALIVE void wasm_audio_set_rate(int hz)
{
    ae_set_rate(hz);
}

/* The page copies the GENMIDI_OP2 item of FILE0000.GLB here, then commits it. */
EMSCRIPTEN_KEEPALIVE unsigned char *wasm_audio_genmidi_buffer(void)
{
    return genmidi_buf;
}

EMSCRIPTEN_KEEPALIVE int wasm_audio_genmidi_commit(int len)
{
    if (len < 0 || len > (int)sizeof genmidi_buf)
        return 0;
    return ae_set_genmidi(genmidi_buf, len);
}

/* Mix levels in percent of the defaults. */
EMSCRIPTEN_KEEPALIVE void wasm_audio_set_levels(int music_pct, int sfx_pct)
{
    ae_set_gains(1.8f * (float)music_pct / 100.0f, 0.55f * (float)sfx_pct / 100.0f);
}

/* 0 = Nuked OPL2 Lite, 1 = Nuked OPL3, 2 = the port's own OPL2 model, 3 = skynettx's copy of Nuked OPL3,
 * 4 = SoundFont synth (refused, returns 0, until a SoundFont is loaded); takes effect at once, even
 * while a song plays. */
EMSCRIPTEN_KEEPALIVE int wasm_audio_set_chip(int kind)
{
    return ae_set_chip(kind);
}

EMSCRIPTEN_KEEPALIVE int wasm_audio_get_chip(void)
{
    return ae_get_chip();
}

/* The page copies a .sf2 here (buffer, then commit) for the SoundFont chip; the staging copy is freed
 * once the synth has its own. */
static unsigned char *sf_buf;

EMSCRIPTEN_KEEPALIVE unsigned char *wasm_audio_soundfont_buffer(int size)
{
    free(sf_buf);
    sf_buf = size > 0 ? (unsigned char *)malloc((size_t)size) : NULL;
    return sf_buf;
}

EMSCRIPTEN_KEEPALIVE int wasm_audio_soundfont_commit(int len)
{
    int ok = sf_buf ? ae_set_soundfont(sf_buf, len) : 0;

    free(sf_buf);
    sf_buf = NULL;
    return ok;
}

EMSCRIPTEN_KEEPALIVE int wasm_audio_soundfont_loaded(void)
{
    return ae_soundfont_loaded();
}

EMSCRIPTEN_KEEPALIVE int wasm_audio_stat(int which)
{
    return ae_stat(which);
}
