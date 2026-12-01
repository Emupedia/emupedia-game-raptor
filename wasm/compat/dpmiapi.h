/* Raptor WASM port - replacement for GFX/APODMX_F/DPMIAPI.H.
 *
 * The original header defines Watcom inline-asm DPMI calls (#pragma aux).
 * Under WASM there is no DOS memory or DPMI host: "DOS memory" is plain
 * aligned heap memory and locking is a no-op (see platform.c). */
#ifndef __DPMI_H
#define __DPMI_H

int _dpmi_lockregion  (void *address, unsigned length);
int _dpmi_unlockregion(void *address, unsigned length);
int _dpmi_dosalloc    (unsigned short size, unsigned int *segment);
int _dpmi_getmemsize  (void);

#endif
