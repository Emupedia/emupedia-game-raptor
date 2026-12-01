/* Raptor WASM port - stand-in for the proprietary DMX header.
 *
 * Declares only the DMX / Apogee Sound System entry points that
 * SOURCE/FX.C and SOURCE/RAP.C use.  The spike implements them as silent
 * stubs (wasm/platform/dmx_stub.c) that count calls, which also documents
 * the exact audio surface a real implementation must provide. */
#ifndef WASM_DMX_H
#define WASM_DMX_H

/* Hardware device flags passed to DMX_Init() */
#define AHW_PC_SPEAKER     0x01
#define AHW_ADLIB          0x02
#define AHW_AWE32          0x04
#define AHW_SOUND_BLASTER  0x08
#define AHW_MEDIA_VISION   0x10
#define AHW_ULTRA_SOUND    0x20
#define AHW_MPU_401        0x40

typedef int SFX_HANDLE;

int  DMX_Init  (int rate, int maxsng, int mdev, int ddev);
void DMX_DeInit(void);

/* Card detection: 0 = found, nonzero = not found */
int  AL_Detect (int *wait, int *type);
void AL_SetCard(int type, void *data);
int  GF1_Detect(void);
void GF1_SetMap(void *data, int len);
int  MPU_Detect(int *port, int *type);
void MPU_SetCard(int port);
int  MV_Detect (void);
int  SB_Detect (int *port, int *irq, int *dma, int *type);
void SB_SetCard(int port, int irq, int dma);

void WAV_PlayMode(int channels, int samplerate);

/* Sound effects.  The patch argument order changed between releases. */
#if (APPVER_RAPREV < AV_RR_RAP11)
SFX_HANDLE SFX_PlayPatch(void *patch, int xpos, int pitch, int volume, int pri);
#else
SFX_HANDLE SFX_PlayPatch(void *patch, int pitch, int xpos, int volume, int flags, int pri);
#endif
int  SFX_Playing  (SFX_HANDLE id);
void SFX_StopPatch(SFX_HANDLE id);

/* Music (DMX MUS format) */
int  MUS_RegisterSong  (void *data);
void MUS_UnregisterSong(int id);
int  MUS_PlaySong      (int id, int volume);
int  MUS_StopSong      (int id);
int  MUS_FadeInSong    (int id, int ms);
int  MUS_FadeOutSong   (int id, int ms);
int  MUS_ChainSong     (int id, int next);
int  MUS_QrySongPlaying(int id);
void MUS_SetMasterVolume(int volume);

#endif
