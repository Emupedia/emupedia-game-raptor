/* Raptor WASM port - audio engine behind the DMX API.
 *
 * Sound effects: DMX digital patches (format 3, unsigned 8-bit PCM) mixed on up
 * to 8 channels with DMX's pitch, pan and volume rules.
 * Music: DMX MUS songs (at the tick rate given to DMX_Init, 70 for Raptor) played on an emulated OPL2 through the
 * GENMIDI instrument bank, the way DMX drove AdLib / Sound Blaster cards.
 *
 * The engine is a plain state machine that renders on demand (ae_render), so
 * sequencer time is audio time.  No threads: the host calls it between game
 * slices. */
#ifndef WASM_AUDIO_ENGINE_H
#define WASM_AUDIO_ENGINE_H

#define AE_MAX_FRAMES 16384

void ae_init(void);
void ae_set_rate(int hz);
int  ae_set_genmidi(const unsigned char *data, int len);       /* 1 = accepted */
void ae_set_gains(float music, float sfx);
void ae_set_mus_rate(int hz);           /* music service ticks per second: DMX_Init's first argument (default 70) */

/* The synthesiser that plays the music; can be changed while a song plays (see audio_engine.c).
 * The choice survives ae_init. */
#define AE_CHIP_OPL2 0                  /* Nuked OPL2 Lite (YM3812) */
#define AE_CHIP_OPL3 1                  /* Nuked OPL3 (YMF262 in OPL2 mode) */
#define AE_CHIP_OWN  2                  /* the floating-point OPL2 model written for this port */
#define AE_CHIP_SKOPL3 3                /* skynettx/raptor's copy of Nuked OPL3 (an older revision) */
#define AE_CHIP_TSF  4                  /* General MIDI SoundFont synth (TinySoundFont), needs ae_set_soundfont */
int  ae_set_chip(int kind);             /* 1 = now playing, 0 = refused (no SoundFont loaded) */
int  ae_get_chip(void);
int  ae_set_soundfont(const unsigned char *data, int len);      /* 1 = usable .sf2; copied */
int  ae_soundfont_loaded(void);

/* music: song ids are small positive integers, -1 on failure */
int  ae_mus_register(const unsigned char *data);                /* copies the song */
void ae_mus_unregister(int id);
int  ae_mus_play(int id, int volume127, int fade_in_ms);
int  ae_mus_stop(int id);
int  ae_mus_fadeout(int id, int ms);
int  ae_mus_chain(int id, int next);
int  ae_mus_playing(int id);
void ae_mus_master(int volume127);

/* sound effects: handles are positive and never reused within a session */
void ae_sfx_priority_mode(int lower_is_more_important);   /* 1 for v1.1 and later (default 0 = v1.0 numbering) */
void ae_sfx_channels(int n);
int  ae_sfx_play(const unsigned char *patch, int pitch, int sep, int volume127, int pri);
int  ae_sfx_playing(int handle);
void ae_sfx_stop(int handle);

/* interleaved stereo float output */
void ae_render(float *out, int frames);

/* diagnostics: 0 sfx voices active, 1 current song id (0 none), 2 music
 * notes sounding, 3 frames rendered (low 31 bits), 4 peak of the last render * 1000, 5 music
 * service ticks so far (low 31 bits), 6 music notes started so far (low 31 bits) */
int  ae_stat(int which);

#endif
