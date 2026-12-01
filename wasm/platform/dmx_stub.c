/* Raptor WASM port (Phase 0 spike) - silent DMX / Apogee Sound System stub.
 *
 * Reports every sound device as "found" so the game takes its full sound
 * code path (digital FX + MIDI music), then does nothing but count calls.
 * The summary printed at exit is the concrete audio surface a real
 * implementation (PCM mixer + MUS->OPL/MIDI synth) has to cover. */

#include <stdio.h>
#include <stdlib.h>

#include "dmx.h"

static struct {
    unsigned init, play_patch, stop_patch, playing_q;
    unsigned mus_register, mus_play, mus_fadein, mus_fadeout, mus_stop, mus_qry;
} n;

static int next_handle = 1;
static int next_song = 1;
static int registered;

static void report(void)
{
    fprintf(stderr,
        "[dmx] calls: DMX_Init=%u SFX_PlayPatch=%u SFX_StopPatch=%u SFX_Playing=%u "
        "MUS_Register=%u MUS_Play=%u MUS_FadeIn=%u MUS_FadeOut=%u MUS_Stop=%u MUS_Qry=%u\n",
        n.init, n.play_patch, n.stop_patch, n.playing_q,
        n.mus_register, n.mus_play, n.mus_fadein, n.mus_fadeout, n.mus_stop, n.mus_qry);
}

int DMX_Init(int rate, int maxsng, int mdev, int ddev)
{
    fprintf(stderr, "[dmx] DMX_Init rate=%d maxsng=%d music_dev=%02X fx_dev=%02X\n",
            rate, maxsng, mdev, ddev);
    if (!n.init++)
        atexit(report);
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
    fprintf(stderr, "[dmx] WAV_PlayMode channels=%d rate=%d\n", channels, samplerate);
}

#if (APPVER_RAPREV < AV_RR_RAP11)
SFX_HANDLE SFX_PlayPatch(void *patch, int xpos, int pitch, int volume, int pri)
{
    (void)patch; (void)xpos; (void)pitch; (void)volume; (void)pri;
    n.play_patch++;
    return next_handle++;
}
#else
SFX_HANDLE SFX_PlayPatch(void *patch, int pitch, int xpos, int volume, int flags, int pri)
{
    (void)patch; (void)pitch; (void)xpos; (void)volume; (void)flags; (void)pri;
    n.play_patch++;
    return next_handle++;
}
#endif

int  SFX_Playing(SFX_HANDLE id)   { (void)id; n.playing_q++; return 0; }
void SFX_StopPatch(SFX_HANDLE id) { (void)id; n.stop_patch++; }

int  MUS_RegisterSong(void *data) { (void)data; n.mus_register++; registered++; return next_song++; }
void MUS_UnregisterSong(int id)   { (void)id; registered--; }
int  MUS_PlaySong(int id, int volume)  { (void)id; (void)volume; n.mus_play++; return 0; }
int  MUS_StopSong(int id)         { (void)id; n.mus_stop++; return 0; }
int  MUS_FadeInSong(int id, int ms)    { (void)id; (void)ms; n.mus_fadein++; return 0; }
int  MUS_FadeOutSong(int id, int ms)   { (void)id; (void)ms; n.mus_fadeout++; return 0; }
int  MUS_ChainSong(int id, int next)   { (void)id; (void)next; return 0; }
int  MUS_QrySongPlaying(int id)   { (void)id; n.mus_qry++; return 0; }
void MUS_SetMasterVolume(int volume)   { (void)volume; }
