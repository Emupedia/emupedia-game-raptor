// *** VERSIONS RESTORATION ***
#ifndef GAMEVER_H
#define GAMEVER_H

// It is assumed here that:
// 1. The compiler is set up to appropriately define APPVER_EXEDEF
// as an EXE identifier.
// 2. This header is included (near) the beginning of every compilation unit,
// in order to have an impact in any place where it's expected to.

// APPVER_RAPREV definitions
#define AV_RR_RAP10 199404010
#define AV_RR_RAP11 199406010
#define AV_RR_RAP12 199410010

// Equivalent macros matching more specific executables
#define AV_RR_RAP10S 199404010
#define AV_RR_RAP10R 199404010
#define AV_RR_RAP11S 199406010
#define AV_RR_RAP11R 199406010
#define AV_RR_RAP12S 199410010
#define AV_RR_RAP12R 199410010

// Now define APPVER_RAPREV to one of the above, based on APPVER_EXEDEF
#define APPVER_CONCAT1(x,y) x ## y
#define APPVER_CONCAT2(x,y) APPVER_CONCAT1(x,y)
#define APPVER_RAPREV APPVER_CONCAT2(AV_RR_,APPVER_EXEDEF)

// SND_Setup convenience macro. This should be a macro for binary reproduction.
#if (APPVER_RAPREV < AV_RR_RAP11)
#define APPVER_PRI(rap10pri, rap11pri) rap10pri
#else
#define APPVER_PRI(rap10pri, rap11pri) rap11pri
#endif

// The following macros exist for REGVER.H
#define AV_ISREG_RAP10S 0
#define AV_ISREG_RAP10R 1
#define AV_ISREG_RAP11S 0
#define AV_ISREG_RAP11R 1
#define AV_ISREG_RAP12S 0
#define AV_ISREG_RAP12R 1

#define APPVER_ISREG APPVER_CONCAT2(AV_ISREG_,APPVER_EXEDEF)

#endif
