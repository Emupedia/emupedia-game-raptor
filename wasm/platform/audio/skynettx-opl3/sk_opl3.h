/* Raptor WASM port - skynettx/raptor's copy of Nuked OPL3 behind a small API of its own. */
#ifndef WASM_SK_OPL3_H
#define WASM_SK_OPL3_H

/* The copy next to this file is the opl3.c of skynettx/raptor, unmodified (see NOTICE.md). It is
 * a different revision of Nuked OPL3 from the one in ../nuked-opl3/, with the same function
 * names, so sk_opl3.c compiles it under other names and keeps its state here. */
void  skopl3_reset(unsigned rate);                  /* rate: output rate, the chip resamples to it */
void  skopl3_write(unsigned reg, unsigned value);
float skopl3_sample(void);                          /* one mono output sample, 1.0 = full scale */

#endif
