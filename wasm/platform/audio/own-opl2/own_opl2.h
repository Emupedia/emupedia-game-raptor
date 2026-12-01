/* Raptor WASM port - YM3812 (OPL2) FM synthesis chip emulation. */
#ifndef WASM_OWNOPL_H
#define WASM_OWNOPL_H

#define OWNOPL_RATE 49716     /* native sample rate of the chip */

void ownopl_reset(void);
void ownopl_write(unsigned reg, unsigned value);

/* Generates n mono samples at OWNOPL_RATE.  Full scale of one channel is about
 * +-0.125, so nine channels at full level reach +-1.125. */
void ownopl_generate(float *out, int n);

#endif
