/* Raptor WASM port - skynettx/raptor's copy of Nuked OPL3 (opl3.c next to this file, unmodified)
 * compiled under other names, so it can be linked into the same module as the upstream copy in
 * ../nuked-opl3/, whose functions are called the same.  The macros rename the copy's public API
 * before it is included; its own types and tables stay private to this translation unit. */

#include <stdint.h>

#include "sk_opl3.h"

#define OPL3_Generate           SKOPL3_Generate
#define OPL3_GenerateResampled  SKOPL3_GenerateResampled
#define OPL3_Reset              SKOPL3_Reset
#define OPL3_WriteReg           SKOPL3_WriteReg
#define OPL3_WriteRegBuffered   SKOPL3_WriteRegBuffered
#define OPL3_GenerateStream     SKOPL3_GenerateStream

#include "opl3.c"

static opl3_chip chip;

void skopl3_reset(unsigned rate)
{
    SKOPL3_Reset(&chip, (Bit32u)rate);
}

void skopl3_write(unsigned reg, unsigned value)
{
    SKOPL3_WriteReg(&chip, (Bit16u)reg, (Bit8u)value);
}

float skopl3_sample(void)
{
    Bit16s s[2];

    SKOPL3_GenerateResampled(&chip, s);             /* stereo; in OPL2 mode both sides carry the same mix */
    return (float)s[0] * (1.0f / 32768.0f);
}
