/* Raptor WASM port - General MIDI playback with TinySoundFont, the way skynettx/raptor plays the
 * music when no OPL card is chosen: a SoundFont synthesiser driven with the MUS events. */
#ifndef WASM_TSF_SYNTH_H
#define WASM_TSF_SYNTH_H

/* Loads a SoundFont (.sf2) from memory, which is copied.  1 = loaded, 0 = not a usable SoundFont.
 * A failed load keeps a font loaded earlier. */
int  tsfs_load(const unsigned char *sf2, int len, int rate);
int  tsfs_loaded(void);
void tsfs_set_rate(int rate);

/* Channels are MIDI channels, 0..15; channel 9 is the drum kit. */
void tsfs_reset(void);                              /* notes off at once, channels back to their defaults */
void tsfs_note_on(int chan, int key, int vel127);
void tsfs_note_off(int chan, int key);
void tsfs_all_notes_off(int chan);                  /* chan < 0: every channel; the notes are released, not cut */
void tsfs_program(int chan, int program);
void tsfs_pitch(int chan, int wheel14);             /* 0..16383, 8192 = centre */
void tsfs_control(int chan, int controller, int value);

/* Renders `frames` stereo frames (interleaved) at the rate given to tsfs_load / tsfs_set_rate.
 * It works in fixed blocks, so the samples do not depend on how the calls are chunked. */
void tsfs_render(float *out, int frames);

#endif
