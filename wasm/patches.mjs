// Build-time patches applied to the *mirrored* copy of SOURCE/ and GFX/ (see
// build.mjs), never to the repository files.
//
// The reconstruction tree exists to reproduce the original DOS binaries
// byte-for-byte, so changes that Watcom C 9.5/10.0 tolerated but clang rejects
// (or that WASM needs) are kept out of the real sources.  Declaration-level
// fixes only touch types that are all 32-bit ints (BOOL, INT, enums), so
// behaviour and ABI are unchanged.
//
// `find` (string or RegExp) must match exactly `expect` times (default 1) in the
// (LF-normalised) file or the build fails, so a drift in the sources is noticed
// immediately.  `replace` may be a string or a replacer function.

export const patches = [
  // --- a bug in the original ---------------------------------------------------
  {
    file: 'SOURCE/SHOTS.C',
    find: 'for ( loop = 0; loop < MAX_SHOTS*1; loop++ )',
    replace: 'for ( loop = 0; loop < MAX_SHOTS-1; loop++ )',
    why: 'the last free-list entry pointed one past the shots[] array (the other pools stop at MAX-1), so with every shot in use the next one handed out was whatever follows the array in memory. skynettx/raptor special-cases the same spot ("FIXME").',
  },
  // --- input polling = pump points -------------------------------------------
  // On DOS the keyboard/mouse/timer ISRs ran asynchronously, so a loop such as
  // "while (KBD_Key(SC_ENTER));" or "while (!IMS_CheckAck());" terminated by
  // itself.  Here ISR-updated state only changes inside wasm_pump(), so every
  // read of that state must be a pump point.  The accessors are macros, so the
  // hook is a pointer-returning function that pumps and then yields the lvalue.
  {
    file: 'GFX/KBDAPI.H',
    find: /#define (KBD_Key\(c\)|KBD_ISPAUSED|KBD_LASTSCAN|KBD_LASTASCII)(\s+)(keyboard\[c\]|paused|lastscan|lastascii)\n/g,
    replace: (m, name, sp, expr) => `#define ${name}${sp}(*wasm_poll_ref((volatile int *)&${expr}))\n`,
    expect: 4,
    why: 'keyboard state is written by the (emulated) IRQ1 handler; reads must pump.',
  },
  {
    file: 'GFX/PTRAPI.H',
    find: /#define (JOY_X|JOY_Y|PTR_X|PTR_Y|PTR_B1|PTR_B2|PTR_B3|PTR_TM1|PTR_TM2)(\s+)\(\(volatile\)(\w+)\)/g,
    replace: (m, name, sp, v) => `#define ${name}${sp}(*wasm_poll_ref(&${v}))`,
    expect: 9,
    why: 'pointer state is written by the mouse/timer callbacks; reads must pump.',
  },
  {
    file: 'SOURCE/INPUT.H',
    find: /#define (BUT_[1-4]) \( buttons\[(\d)\] \)/g,
    replace: (m, name, i) => `#define ${name} (*wasm_poll_ref(&buttons[${i}]))`,
    expect: 4,
    why: 'buttons[] is filled by the IPT_GetButtons timer service; reads must pump.',
  },
  {
    file: 'GFX/IMSAPI.C',
    find: 'IMS_CheckAck (\nVOID\n)\n{\n',
    replace: 'IMS_CheckAck (\nVOID\n)\n{\n   wasm_pump();\n',
    why: 'IMS_CheckAck polls ack flags set by ISRs and is used as "while(!IMS_CheckAck());".',
  },
  {
    file: 'GFX/KBDAPI.C',
    find: '   for (;;)\n   {\n      if ( ! *ky )\n         break;\n   }',
    replace: '   for (;;)\n   {\n      wasm_pump();\n      if ( ! *ky )\n         break;\n   }',
    why: 'KBD_Wait spins until the IRQ1 handler sees the key release.',
  },

  // --- latent bugs in the original source ----------------------------------------
  // SWD_PutField tests "h->type == GSPRITE && h": h is NULL for every
  // non-picture button, so h is dereferenced BEFORE it is null-checked.  On DOS
  // address 0 is readable (the interrupt vector table) and both outcomes fall
  // through to GFX_ShadeArea, so it worked by luck.  clang -O2 infers "h was
  // dereferenced, so h != NULL", drops the "&& h" and calls GFX_ShadeShape(NULL).
  {
    file: 'GFX/swdapi.c',
    find: 'if ( h->type == GSPRITE && h )',
    replace: 'if ( h && h->type == GSPRITE )',
    expect: 2,
    why: 'null pointer dereferenced before the null check (UB; exposed by -O2).',
  },

  // --- declaration clean-ups (clang is stricter than Watcom) -------------------
  {
    file: 'SOURCE/FX.H',
    find: 'extern CONTROL control;\n',
    replace: '/* wasm: declared as ITYPE in input.h (the definition in INPUT.C) */\n',
    why: "'control' is declared as CONTROL here and ITYPE in input.h; clang rejects two different enum types.",
  },
  {
    file: 'SOURCE/INPUT.H',
    find: 'extern BOOL    buttons[4];',
    replace: 'extern INT     buttons[4];',
    why: 'INPUT.C defines "INT buttons[4]"; the header said BOOL.',
  },
  {
    file: 'SOURCE/TILE.H',
    find: 'T_HIT                      // RETURNS : see T_HIT in tile.h\nTILE_IsHit (',
    replace: 'BOOL                       // RETURNS : see T_HIT in tile.h\nTILE_IsHit (',
    why: 'TILE.C defines TILE_IsHit as returning BOOL; the prototype said T_HIT.',
  },
  {
    file: 'SOURCE/OBJECTS.C',
    find: 'BUYSTUFF\nOBJS_Add (',
    replace: 'BOOL\nOBJS_Add (',
    why: 'objects.h prototypes OBJS_Add as BOOL; the definition said BUYSTUFF.',
  },
  {
    file: 'SOURCE/OBJECTS.C',
    find: 'BUYSTUFF                   // RETURN: see BUYSTUFF\nOBJS_Buy (',
    replace: 'BOOL                       // RETURN: see BUYSTUFF\nOBJS_Buy (',
    why: 'objects.h prototypes OBJS_Buy as BOOL; the definition said BUYSTUFF.',
  },
  {
    file: 'SOURCE/ANIMS.C',
    find: '   GFLAG groundflag,       // INPUT : on the ground = TRUE',
    replace: '   BOOL  groundflag,       // INPUT : on the ground = TRUE',
    why: 'anims.h prototypes the parameter as BOOL; the definition said GFLAG.',
  },
  {
    file: 'GFX/swdapi.c',
    find: 'PRIVATE INT       active_field   = EMPTY;',
    replace: 'INT               active_field   = EMPTY;',
    why: 'swdapi.h declares "extern INT active_field"; a later static definition is UB and an error in clang.',
  },

  // --- timer-callback signatures -----------------------------------------------
  // The game registers these with TSM_NewService() as timer callbacks.  The
  // APODMX wrapper's prototype is void(*)(void) while these return INT (the
  // original DMX prototype).  x86 ignores the extra return value; a WASM
  // call_indirect through a mismatched type traps.  The returned value is never
  // used, so make them void (the stray "return(0)" is harmless).
  {
    file: 'GFX/GFXAPI.C',
    find: 'TSMCALL INT\nGFX_TimeFrameRate (',
    replace: 'TSMCALL VOID\nGFX_TimeFrameRate (',
    why: 'TSM callback must be void(void) for WASM indirect calls.',
  },
  {
    file: 'GFX/GFXAPI.H',
    find: 'TSMCALL INT\nGFX_TimeFrameRate (',
    replace: 'TSMCALL VOID\nGFX_TimeFrameRate (',
    why: 'matches the definition above.',
  },
  {
    file: 'GFX/PTRAPI.C',
    find: 'TSMCALL INT\nPTR_UpdateCursor (',
    replace: 'TSMCALL VOID\nPTR_UpdateCursor (',
    why: 'TSM callback must be void(void) for WASM indirect calls.',
  },
  {
    file: 'GFX/PTRAPI.H',
    find: 'SPECIAL INT\nPTR_UpdateCursor (',
    replace: 'SPECIAL VOID\nPTR_UpdateCursor (',
    why: 'matches the definition above.',
  },

  // --- optional behaviour: quick fades ------------------------------------------
  // GFX_FadeOut/GFX_FadeIn interpolate the palette in N steps (up to 128) and
  // wait one vertical retrace per step: 128 steps are 1.8 s at 70 Hz, and many
  // of them are fades of dim pictures to black that look like nothing happens.
  // The original behaves exactly like that.  With wasm_quick_fades set (the
  // page's "Quick fades" switch; off = exactly the original timing):
  //   - a palette load that changes nothing on screen returns at once, retrace
  //     wait included, and
  //   - a fade of more than 32 steps takes about 32 of them (every 2nd..4th),
  //     ending on exactly the same final palette.
  {
    file: 'GFX/GFXAPI.C',
    find: 'PUBLIC   volatile INT framecount = 0;\n',
    replace: 'extern int wasm_quick_fades;\nPUBLIC   volatile INT framecount = 0;\n',
    why: 'quick fades: the option flag is read by GFX_FadeOut/GFX_FadeIn below.',
  },
  {
    file: 'GFX/GFXAPI.C',
    find: '   for ( loop = 0; loop < steps; loop++ )\n',
    replace: '   for ( loop = 0; loop < steps; loop += ( wasm_quick_fades ? ( steps + 31 ) / 32 : 1 ) )\n',
    expect: 2,
    why: 'quick fades: GFX_FadeOut and GFX_FadeIn take at most about 32 steps.',
  },
  {
    file: 'GFX/GFXAPI.C',
    find: '\n#if (LIBVER_GFXREV < LV_GR_GFXRAP11)\n   outp ( 0x3C8, start_pal );\n#endif\n   palette += ( start_pal * 3 );\n',
    replace: '\n#ifdef RAPTOR_WASM\n' +
      '   {\n' +
      '      extern int wasm_quick_fades;\n' +
      '      extern unsigned char wasm_vga_pal[];\n' +
      '      if ( wasm_quick_fades && ! memcmp ( palette + start_pal * 3, wasm_vga_pal + start_pal * 3, ( 256 - start_pal ) * 3 ) )\n' +
      '         return;\n' +
      '   }\n' +
      '#endif\n' +
      '#if (LIBVER_GFXREV < LV_GR_GFXRAP11)\n   outp ( 0x3C8, start_pal );\n#endif\n   palette += ( start_pal * 3 );\n',
    why: 'quick fades: skip palette loads that change nothing on screen (optional, off by default).',
  },
];
