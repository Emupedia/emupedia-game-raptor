/* Raptor WASM port - hooks for frame interpolation (see wasm/platform/interp.c).
 *
 * Included from watcom_compat.h into every game translation unit.  The calls are put
 * into the game's mirrored sources by wasm/patches.mjs at build time; nothing in the
 * repository's own sources refers to them. */
#ifndef WASM_INTERP_H
#define WASM_INTERP_H

#include <stdint.h>

/* what a recorded drawing operation belongs to (to match it with the previous tick) */
enum { IK_NONE, IK_TILE, IK_ENEMY, IK_SHOT, IK_ESHOT, IK_BONUS, IK_ANIM, IK_SHADOW, IK_GSHADOW, IK_PLAYER };

/* the drawing operations that are recorded */
enum { IOP_SPRITE, IOP_SHADESHAPE, IOP_TILE, IOP_SHADOW, IOP_LINE, IOP_FLAMEUP, IOP_FLAMEDOWN, IOP_COLORBOX, IOP_VLINE };

extern int interp_recording;                    /* 1 between INTERP_BeginTick and INTERP_EndTick */

void interp_op(int op, void *pic, int a, int b, int c, int d, int e);
void interp_key(int kind, intptr_t id);
void interp_overlay(int on);
void interp_shadow_of(intptr_t owner);
void interp_shadow_added(int ground, int place);
void interp_shadow_key(int ground, int place);
void interp_reset(void);
void interp_begin_tick(void);
void interp_end_tick(int shake, int mapleft);
void interp_presented(void);

#define INTERP_Op(op, pic, a, b, c, d, e) interp_op((op), (void *)(pic), (int)(a), (int)(b), (int)(c), (int)(d), (int)(e))
#define INTERP_Key(kind, id)              interp_key((kind), (intptr_t)(id))
#define INTERP_Overlay(on)                interp_overlay(on)
#define INTERP_ShadowOf(owner)            interp_shadow_of((intptr_t)(owner))
#define INTERP_ShadowAdded(ground, place) interp_shadow_added((ground), (int)(place))
#define INTERP_ShadowKey(ground, place)   interp_shadow_key((ground), (int)(place))
#define INTERP_Reset()                    interp_reset()
#define INTERP_BeginTick()                interp_begin_tick()
#define INTERP_EndTick(shake, mapleft)    interp_end_tick((int)(shake), (int)(mapleft))
#define INTERP_Presented()                interp_presented()

#endif
