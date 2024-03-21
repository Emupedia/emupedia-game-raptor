// *** VERSIONS RESTORATION ***
#ifndef LIBVER_H
#define LIBVER_H

// It is assumed here that:
// 1. The compiler is set up to appropriately define LIBVER_LIBDEF
// as a LIB identifier.
// 2. This header is included (near) the beginning of every compilation unit,
// in order to have an impact in any place where it's expected to.

// LIBVER_GFXREV definitions
#define LV_GR_GFXRAP10 199404010
#define LV_GR_GFXRAP11 199406010
#define LV_GR_GFXRAP12 199410010

// Now define LIBVER_GFXREV to one of the above, based on LIBVER_LIBDEF
#define LIBVER_CONCAT1(x,y) x ## y
#define LIBVER_CONCAT2(x,y) LIBVER_CONCAT1(x,y)
#define LIBVER_GFXREV LIBVER_CONCAT2(LV_GR_,LIBVER_LIBDEF)

#endif
