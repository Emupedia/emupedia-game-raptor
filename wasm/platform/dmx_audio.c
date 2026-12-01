/* Raptor WASM port - the DMX / Apogee Sound System API on top of audio_engine.
 *
 * Replaces dmx_stub.c in the browser build.  Every card detect still reports
 * "found" so the game takes its full path (digital effects, MIDI-style music);
 * which card the player's SETUP.INI names does not matter, because the engine
 * always plays effects as digital samples and music through the OPL2 model.
 *
 * Only calls that a game loop may spin on ask the host for time:
 * MUS_QrySongPlaying (while ( MUS_QrySongPlaying ( id ) ); after a fade-out)
 * and, for a patch polled over and over, SFX_Playing. */

#include <stdio.h>

#include "dmx.h"
#include "audio/audio_engine.h"

extern void wasm_pump(void);

int DMX_Init(int rate, int maxsng, int mdev, int ddev)
{
    fprintf(stderr, "[audio] DMX_Init rate=%d maxsng=%d music_dev=%02X fx_dev=%02X\n", rate, maxsng, mdev, ddev);
    ae_init();
    ae_set_mus_rate(rate);              /* the game passes 70: the music is sequenced at that rate */
#if (APPVER_RAPREV >= AV_RR_RAP11)
    ae_sfx_priority_mode(1);            /* from v1.1 on a smaller priority number is more important */
#endif
    return 1;
}

void DMX_DeInit(void) {}

int  AL_Detect (int *wait, int *type) { (void)wait; (void)type; return 0; }
void AL_SetCard(int type, void *data) { (void)type; (void)data; }
int  GF1_Detect(void) { return 0; }
void GF1_SetMap(void *data, int len) { (void)data; (void)len; }
int  MPU_Detect(int *port, int *type) { (void)port; (void)type; return 0; }
void MPU_SetCard(int port) { (void)port; }
int  MV_Detect (void) { return 0; }
int  SB_Detect (int *port, int *irq, int *dma, int *type) { (void)port; (void)irq; (void)dma; (void)type; return 0; }
void SB_SetCard(int port, int irq, int dma) { (void)port; (void)irq; (void)dma; }

void WAV_PlayMode(int channels, int samplerate)
{
    (void)samplerate;                   /* effects are resampled from each patch's own rate */
    ae_sfx_channels(channels);
}

#if (APPVER_RAPREV < AV_RR_RAP11)
SFX_HANDLE SFX_PlayPatch(void *patch, int xpos, int pitch, int volume, int pri)
{
    return ae_sfx_play((const unsigned char *)patch, pitch, xpos, volume, pri);
}
#else
SFX_HANDLE SFX_PlayPatch(void *patch, int pitch, int xpos, int volume, int flags, int pri)
{
    (void)flags;
    return ae_sfx_play((const unsigned char *)patch, pitch, xpos, volume, pri);
}
#endif

int SFX_Playing(SFX_HANDLE id)
{
    static SFX_HANDLE last;
    static int repeat;

    /* Almost every caller polls many different handles in a row and must not
     * be slowed down; "while ( SND_IsPatchPlaying ( x ) );" polls one handle
     * forever, and that one needs the host to run. */
    if (id == last) {
        if (++repeat > 3)
            wasm_pump();
    } else {
        last = id;
        repeat = 0;
    }
    return ae_sfx_playing(id);
}

void SFX_StopPatch(SFX_HANDLE id)
{
    ae_sfx_stop(id);
}

int  MUS_RegisterSong(void *data)              { return ae_mus_register((const unsigned char *)data); }
void MUS_UnregisterSong(int id)                { ae_mus_unregister(id); }
int  MUS_PlaySong(int id, int volume)          { return ae_mus_play(id, volume, 0); }
int  MUS_StopSong(int id)                      { return ae_mus_stop(id); }
int  MUS_FadeInSong(int id, int ms)            { return ae_mus_play(id, 127, ms); }
int  MUS_FadeOutSong(int id, int ms)           { return ae_mus_fadeout(id, ms); }
int  MUS_ChainSong(int id, int next)           { return ae_mus_chain(id, next); }
void MUS_SetMasterVolume(int volume)           { ae_mus_master(volume); }

int MUS_QrySongPlaying(int id)
{
    wasm_pump();
    return ae_mus_playing(id);
}
