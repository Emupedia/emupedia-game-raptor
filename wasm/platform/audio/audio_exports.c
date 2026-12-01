/* Raptor WASM port - audio entry points called from JavaScript.
 *
 * The page owns the audio device.  Between game slices it asks for a block of
 * samples (wasm_audio_render) and hands it to an AudioWorklet; the engine's
 * music sequencer and sound-effect voices advance by exactly the frames
 * rendered, so audio time is the only clock the audio state needs. */

#include <emscripten.h>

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

EMSCRIPTEN_KEEPALIVE int wasm_audio_stat(int which)
{
    return ae_stat(which);
}
