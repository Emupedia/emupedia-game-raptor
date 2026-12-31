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

  // --- frame interpolation (wasm/platform/interp.c) ---------------------------------------
  // The drawing primitives record themselves (and still draw, so the real picture is exactly what
  // the game made); the loops that draw objects tag them with an identity; RAP.C marks a tick.
  // The sources have blank lines and trailing spaces in places, so the finds are loose about them.
  ...[
    ['GFX/GFXAPI.C', 'GFX_PutSprite', 'INTERP_Op ( IOP_SPRITE, inmem, x, y, 0, 0, 0 )'],
    ['GFX/GFXAPI.C', 'GFX_ShadeShape', 'INTERP_Op ( IOP_SHADESHAPE, inmem, x, y, opt, 0, 0 )'],
    ['GFX/GFXAPI.C', 'GFX_ColorBox', 'INTERP_Op ( IOP_COLORBOX, 0, x, y, lx, ly, color )'],
    ['GFX/GFXAPI.C', 'GFX_VLine', 'INTERP_Op ( IOP_VLINE, 0, x, y, ly, color, 0 )'],
    ['GFX/GFXAPI.C', 'GFX_Line', 'INTERP_Op ( IOP_LINE, 0, x, y, x2, y2, color )'],
    ['SOURCE/FLAME.C', 'FLAME_Up', 'INTERP_Op ( IOP_FLAMEUP, 0, ix, iy, width, frame, 0 )'],
    ['SOURCE/FLAME.C', 'FLAME_Down', 'INTERP_Op ( IOP_FLAMEDOWN, 0, ix, iy, width, frame, 0 )'],
    ['SOURCE/SHADOWS.C', 'SHADOW_Draw', 'INTERP_Op ( IOP_SHADOW, pic, x, y, 0, 0, 0 )'],
    ['SOURCE/TILE.C', 'TILE_Put', 'INTERP_Op ( IOP_TILE, inpic, x, y, 0, 0, 0 )'],
  ].map(([file, fn, call]) => ({
    file,
    find: new RegExp(`(\\n {0,3}${fn} \\(\\n[\\s\\S]*?\\n\\s*\\)\\n\\{\\n)`, 'g'),
    replace: (m, head) => `${head}   if ( interp_recording )\n      ${call};\n`,
    why: `${fn} records itself while a tick is being drawn (frame interpolation); it draws as before.`,
  })),
  {
    file: 'SOURCE/ANIMS.C',
    find: /(      pic = GLB_GetItem \( cur->item \);[ \t]*\n)(?=(?:[ \t]*\n)*      if \( cur->lib->transparent \))/g,
    replace: '$1      INTERP_Key ( IK_ANIM, cur );\n',
    expect: 3,
    why: 'frame interpolation: the three loops that draw animations tag each one.',
  },
  {
    file: 'SOURCE/BONUS.C',
    find: /(      if \( !cur->dflag \)[ \t]*\n(?:[ \t]*\n)*      \{[ \t]*\n(?:[ \t]*\n)*         GFX_PutSprite \( GLB_GetItem \( cur->item \))/g,
    replace: '      INTERP_Key ( IK_BONUS, cur );\n$1',
    why: 'frame interpolation: tag each bonus.',
  },
  {
    file: 'SOURCE/ENEMY.C',
    find: /(      if \( !spt->groundflag \) continue;[ \t]*\n)((?:[ \t]*\n)*      GFX_PutSprite \( GLB_GetItem \( spt->item \), spt->x, spt->y \);)/g,
    replace: '$1      INTERP_Key ( IK_ENEMY, spt );\n$2',
    why: 'frame interpolation: tag each ground enemy.',
  },
  {
    file: 'SOURCE/ENEMY.C',
    find: /(      if \( spt->groundflag \) continue;[ \t]*\n)((?:[ \t]*\n)*      GFX_PutSprite \( GLB_GetItem \( spt->item \), spt->x, spt->y \);)/g,
    replace: '$1      INTERP_Key ( IK_ENEMY, spt );\n$2',
    why: 'frame interpolation: tag each air enemy.',
  },
  {
    file: 'SOURCE/ESHOT.C',
    find: /(      if \( shot->type == ES_LASER \)[ \t]*\n(?:[ \t]*\n)*      \{[ \t]*\n(?:[ \t]*\n)*         for \( loop = shot->y; loop < shot->move\.y2; loop\+=3 \))/g,
    replace: '      INTERP_Key ( IK_ESHOT, shot );\n$1',
    why: 'frame interpolation: tag each enemy shot.',
  },
  // a shadow keeps its owner's identity (interp.c: the places in the shadow lists move up when a ship leaves them)
  {
    file: 'SOURCE/ENEMY.C',
    find: /(\n[ \t]*)(if \( curlib->shadow \))/g,
    replace: '$1INTERP_ShadowOf ( sprite );$1$2',
    why: 'frame interpolation: the shadow added next is this enemy\'s.',
  },
  {
    file: 'SOURCE/RAP.C',
    find: /(      if \( draw_player \)[ \t]*\n)((?:[ \t]*\n)*         SHADOW_Add \()/g,
    replace: '      INTERP_ShadowOf ( -1 );\n$1$2',
    why: 'frame interpolation: the shadow added next is the player\'s.',
  },
  {
    file: 'SOURCE/SHADOWS.C',
    find: /(\n[ \t]*)num_shadows\+\+;/g,
    replace: '$1INTERP_ShadowAdded ( 0, num_shadows );$1num_shadows++;',
    why: 'frame interpolation: remember whose the new air shadow is.',
  },
  {
    file: 'SOURCE/SHADOWS.C',
    find: /(\n[ \t]*)num_gshadows\+\+;/g,
    replace: '$1INTERP_ShadowAdded ( 1, num_gshadows );$1num_gshadows++;',
    why: 'frame interpolation: remember whose the new ground shadow is.',
  },
  {
    file: 'SOURCE/SHADOWS.C',
    find: /(      pic = GLB_GetItem \( cur->item \);[ \t]*\n)((?:[ \t]*\n)*      SHADOW_Draw \( pic, cur->x, cur->y \);)/g,
    replace: '$1      INTERP_ShadowKey ( 0, cur - shads );\n$2',
    why: 'frame interpolation: tag each air shadow.',
  },
  {
    file: 'SOURCE/SHADOWS.C',
    find: /(      pic = GLB_GetItem \( cur->item \);[ \t]*\n)((?:[ \t]*\n)*      GFX_ShadeShape \( DARK, pic, cur->x, cur->y \);)/g,
    replace: '$1      INTERP_ShadowKey ( 1, cur - gshads );\n$2',
    why: 'frame interpolation: tag each ground shadow.',
  },
  {
    file: 'SOURCE/SHOTS.C',
    find: /(   for \( shot=first_shots\.next; shot!=&last_shots; shot=shot->next \)[ \t]*\n(?:[ \t]*\n)*   \{[ \t]*\n)((?:[ \t]*\n)*      switch \( shot->lib->beam \))/g,
    replace: '$1      INTERP_Key ( IK_SHOT, shot );\n$2',
    why: 'frame interpolation: tag each player shot.',
  },
  {
    file: 'SOURCE/TILE.C',
    find: /(      pic \+= sizeof \( GFX_PIC \);[ \t]*\n)((?:[ \t]*\n)*      TILE_Put \( pic, ts->x, ts->y \);)/g,
    replace: '$1      INTERP_Key ( IK_TILE, ts->mapspot );\n$2',
    why: 'frame interpolation: a map tile keeps its identity as it scrolls.',
  },
  // the mission loop of RAP.C
  {
    file: 'SOURCE/RAP.C',
    find: /\n   local_cnt = FRAME_COUNT;[ \t]*\n/g,
    replace: '\n   local_cnt = FRAME_COUNT;\n   INTERP_Reset();\n',
    why: 'frame interpolation: forget the previous mission\'s ticks when a mission starts.',
  },
  {
    file: 'SOURCE/RAP.C',
    find: /      (TILE_Display\(\);[ \t]*\n(?:[ \t]*\n)*      SHADOW_DisplayGround\(\);)/g,
    replace: '      INTERP_BeginTick();\n      $1',
    why: 'frame interpolation: the drawing of a tick starts here.',
  },
  {
    file: 'SOURCE/RAP.C',
    find: /(      if \( draw_player \)[ \t]*\n(?:[ \t]*\n)*      \{[ \t]*\n)((?:[ \t]*\n)*         FLAME_Down \( player_cx \+ -o_engine)/g,
    replace: '$1         INTERP_Key ( IK_PLAYER, 0 );\n$2',
    why: 'frame interpolation: tag the player\'s ship and its flames.',
  },
  {
    file: 'SOURCE/RAP.C',
    find: /      RAP_DisplayStats\(\);[ \t]*\n\s*while \( FRAME_COUNT - local_cnt < 3 \);/g,
    replace: '      INTERP_Overlay ( 1 );\n      RAP_DisplayStats();\n      INTERP_Overlay ( 0 );\n      INTERP_EndTick ( fadeflag, g_mapleft );\n\n      while ( FRAME_COUNT - local_cnt < 3 );',
    why: 'frame interpolation: the HUD belongs to no object; the tick is complete here, before the wait for the next present.',
  },
  {
    file: 'SOURCE/RAP.C',
    find: /(      if \( fadeflag \)[ \t]*\n(?:[ \t]*\n)*         TILE_ShakeScreen\(\);[ \t]*\n(?:[ \t]*\n)*      else[ \t]*\n(?:[ \t]*\n)*         TILE_DisplayScreen\(\);[ \t]*\n)/g,
    replace: '$1      INTERP_Presented();\n',
    why: 'frame interpolation: the time of a present is where the next interval of pictures starts.',
  },
  {
    file: 'SOURCE/RAP.C',
    find: /(SWD_SetClearFlag \( FALSE \);)/g,
    replace: '$1\n         INTERP_Reset();',
    expect: 4,                  // help (F1), pause (P), exit (Alt-X), abort (Esc)
    why: 'frame interpolation: a dialog (help, pause, exit, abort) draws over the mission and may load graphics over the memory the recorded sprites are in; no pictures in between until the mission has drawn two new ticks.',
  },
  {
    file: 'SOURCE/RAP.C',
    find: /(      if \( end_wave \)[ \t]*\n[ \t]*break;[ \t]*\n[ \t]*\}[ \t]*\n(?:[ \t]*\n)*)(   GFX_FadeOut \( 0, 0, 0, 32 \);)/g,
    replace: '$1   INTERP_Reset();\n$2',
    why: 'frame interpolation: the mission is over (aborted, won, lost, demo ended): its sprites are about to be freed, so the recorded ticks must not be drawn again.',
  },

  // --- High detail of the Options window is the page's High detail switch (wasm/platform/platform.c) ---
  {
    file: 'SOURCE/INPUT.C',
    find: /(\n[ \t]*opt_detail[ \t]*=[ \t]*INI_GetPreferenceLong \( "Setup", "Detail", 1 \);[ \t]*)/g,
    replace: '$1\n   {\n      int wasm_detail_start ( int from_setup );\n\n      opt_detail = wasm_detail_start ( opt_detail );\n   }',
    why: 'one detail setting: the page\'s choice stands in for SETUP.INI\'s.',
  },

  // --- the game's two volumes are the page's Music and Sound FX sliders (wasm/platform/platform.c) ---
  {
    file: 'SOURCE/FX.C',
    find: /(#include "file0000\.inc"[ \t]*\n)/g,
    replace: '$1int wasm_volume_start ( int which, int from_setup );\n',
    why: 'one volume setting: the platform\'s function.',
  },
  {
    file: 'SOURCE/FX.C',
    find: /(\n[ \t]*music_volume = INI_GetPreferenceLong \( "Music", "Volume", 127 \);[ \t]*)/g,
    replace: '$1\n   music_volume = wasm_volume_start ( 0, music_volume );',
    why: 'one volume setting: the page\'s music level stands in for SETUP.INI\'s.',
  },
  {
    file: 'SOURCE/FX.C',
    find: /(\n[ \t]*fx_volume[ \t]*=[ \t]*INI_GetPreferenceLong \( "SoundFX", "Volume", 127 \);[ \t]*)/g,
    replace: '$1\n   fx_volume = wasm_volume_start ( 1, fx_volume );',
    why: 'one volume setting: the page\'s effects level stands in for SETUP.INI\'s.',
  },
  {
    file: 'SOURCE/FX.C',
    find: /   if \( music_volume < 1 \)[ \t]*\n[ \t]*return;[ \t]*\n(?=(?:[ \t]*\n)*   if \( cur_song_item == item \))/g,
    replace: '',
    why: 'one volume setting: a song starts also with the music at 0 (silently), so raising the slider brings it at once, not at the next change of song.',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: /(   patchflag = FALSE;[ \t]*\n(?:[ \t]*\n)*   SWD_Dialog \( &dlg \);[ \t]*\n)/g,
    replace: '$1\n   {\n      int wasm_volume_moved ( int which, int * volume );\n      int wasm_detail_moved ( int * high );\n      int high;\n\n      if ( wasm_detail_moved ( &high ) )\n      {\n         curd = high;\n         opt_detail = high;\n         SWD_SetFieldText ( opt_window, OPTS_DETAIL, detail [ high ] );\n         SWD_ShowAllWindows();\n         GFX_DisplayUpdate();\n      }\n\n      if ( wasm_volume_moved ( 0, &opt_vol [ MUSIC_VOL ] ) + wasm_volume_moved ( 1, &opt_vol [ FX_VOL ] ) )\n      {\n         SWD_ShowAllWindows();\n         GFX_DisplayUpdate();\n      }\n   }\n',
    why: 'one volume and detail setting: the open Options window follows the page\'s sliders and switch.',
  },

  // --- the page's touch joystick (wasm/platform/platform.c, wasm/shell/web/touch.js) -------------
  {
    file: 'SOURCE/INPUT.C',
    find: /(#define MAX_ADDY 8[ \t]*\n)/g,
    replace: '$1void wasm_touch_frame ( void );\nint wasm_touch_move ( INT *x, INT *y );\n',
    why: 'touch joystick: the platform\'s two functions.',
  },
  {
    file: 'SOURCE/INPUT.C',
    find: /(   PRIVATE INT oldx = PLAYERINITX;[ \t]*\n   INT delta;[ \t]*\n)/g,
    replace: '$1   INT touch = 0;\n',
    why: 'touch joystick: whether it moved the ship this frame.',
  },
  {
    file: 'SOURCE/INPUT.C',
    find: /(   if \( demo_mode == DEMO_PLAYBACK \)[ \t]*\n      return;[ \t]*\n)/g,
    replace: '$1   wasm_touch_frame ();\n',
    why: 'touch joystick: a mission is being flown (the page shows the joystick and the buttons then).',
  },
  {
    file: 'SOURCE/INPUT.C',
    find: /(            IPT_GetMouse\(\);[ \t]*\n            break;[ \t]*\n      \}[ \t]*\n)/g,
    replace: '$1      touch = wasm_touch_move ( &g_addx, &g_addy );\n',
    why: 'touch joystick: while it is held it is the ship\'s movement (the chosen device was still read, for its buttons).',
  },
  {
    file: 'SOURCE/INPUT.C',
    find: /(\n   player_cy = playery \+ \( PLAYERHEIGHT\/2 \);[ \t]*\n)(\})/g,
    replace: '$1   if ( touch || ( keys_fly && control == I_MOUSE ) )\n      PTR_SetPos ( player_cx, player_cy );\n$2',
    why: 'touch joystick, and the keys of mouse steering: the pointer goes with the ship, so that steering by mouse does not fly it back when the stick or the keys are let go.',
  },

  // --- mouse steering takes the movement keys as well (after the touch joystick's patches, which look for IPT_GetMouse) ---
  {
    file: 'SOURCE/INPUT.C',
    find: /(\n\/\*+[ \t]*\nIPT_MovePlayer\(\))/g,
    replace: [
      '',
      'PRIVATE BOOL keys_fly = FALSE;      /* mouse steering, and the movement keys fly the ship at the moment */',
      '',
      '/* Mouse steering takes the movement keys as well: while one is held the ship flies by the keys, as in keyboard steering,',
      ' * and glides to a stop when they are let go.  The pointer goes with the ship meanwhile (the end of IPT_MovePlayer), so',
      ' * that it does not fly back to where the mouse was; moving the mouse takes over again. */',
      'PRIVATE VOID',
      'IPT_GetMouseAndKeys (',
      'VOID',
      ')',
      '{',
      '   INT  kx    = g_addx;',
      '   INT  ky    = g_addy;',
      '   BOOL moved = ( PTR_X != player_cx || PTR_Y != player_cy );',
      '   BOOL held;',
      '',
      '   IPT_GetMouse();                  /* the buttons, and the way to the pointer */',
      '',
      '   held     = KBD_Key ( k_Left ) || KBD_Key ( k_Right ) || KBD_Key ( k_Up ) || KBD_Key ( k_Down );',
      '   keys_fly = held || ( keys_fly && !moved && ( kx || ky ) );',
      '',
      '   if ( keys_fly )',
      '   {',
      '      g_addx = kx;',
      '      g_addy = ky;',
      '      IPT_GetKeyBoard();',
      '   }',
      '}',
      '$1',
    ].join('\n'),
    why: 'mouse steering with the keys: the function that does both.',
  },
  {
    file: 'SOURCE/INPUT.C',
    find: /(case I_MOUSE:[ \t]*\n[ \t]*)IPT_GetMouse\(\);/g,
    replace: '$1IPT_GetMouseAndKeys();',
    why: 'mouse steering with the keys: a mission\'s mouse steering uses it.',
  },

  {
    file: 'GFX/swdapi.c',
    find: /(PRIVATE BOOL      kbactive       = FALSE;[ \t]*\n)/g,
    replace: '$1void wasm_touch_text_frame ( void );\n',
    why: 'touch controls: the platform\'s function.',
  },
  {
    file: 'GFX/swdapi.c',
    find: /(   if \( active_field == EMPTY \)[ \t]*\n      return;[ \t]*\n)((?:[ \t]*\n)*   if \( PTR_B1 && cur_act == S_IDLE \))/g,
    replace: '$1   if ( curfld->opt == FLD_INPUT )\n      wasm_touch_text_frame ();\n$2',
    why: 'touch controls: the window\'s field takes text (the page opens the device\'s keyboard then).',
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
  // The mouse cursor of the menus is drawn by a timer service (PTR_UpdateCursor) that the game starts at 15 calls a second, so
  // the cursor hops 15 times a second however fast the mouse moves (the SDL ports of the game call it for every screen refresh
  // instead).  140 is the rate of the game's timer (TSM_Install ( 140 )), the most a service could ever have been given.
  {
    file: 'GFX/PTRAPI.C',
    find: /TSM_NewService \( PTR_UpdateCursor, 15,/g,
    replace: 'TSM_NewService ( PTR_UpdateCursor, 140,',
    expect: 2,
    why: 'the cursor is redrawn 15 times a second in the original: it lags behind the mouse.',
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

  // OBJS_IsEquip ( EMPTY ) reads p_objs[-1].  RAP_LoadPlayer asks it about the pilot's special weapon, which is EMPTY (-1) for a pilot saved before
  // buying one.  On DOS that read whatever lay before the array and went on; OBJ_TYPE has no negative values, so clang counts the index as
  // unsigned and puts p_objs' address into the load's offset: the load is at 0xFFFFFFFC + p_objs, past the end of the memory, and the game traps
  // when such a pilot is loaded.  A weapon that does not exist is not equipped.
  {
    file: 'SOURCE/OBJECTS.C',
    find: '   if ( p_objs [ type ] )\n      return ( TRUE );\n',
    replace: '   if ( (unsigned)type >= S_LAST_OBJECT )\n      return ( FALSE );\n\n   if ( p_objs [ type ] )\n      return ( TRUE );\n',
    why: 'p_objs[EMPTY] is read when a pilot without a special weapon is loaded: out of bounds in wasm.',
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

  // --- Delta Sector (wasm/platform/delta.c, wasm/web/delta.js) -----------------------------------------------------------------
  // The community fourth campaign of raptor-reclawed.  The page puts its nine waves, its ending text and a ship computer window with a fifth row
  // into FILE0005.GLB (made from the player's own game data); the game already has room for a fourth campaign (gameflag[4], game_wave[4],
  // flatlib[4], FLATSG4_ITM) and these are the places that choose it, play its music, end it and save it.  Without the archive (the shareware
  // game, or Delta Sector turned off in the settings) sector4_installed is 0 and every one of them does what it did.
  {
    file: 'SOURCE/PUBLIC.H',
    find: 'extern BOOL   gameflag[];\n',
    replace: 'extern BOOL   gameflag[];\n' +
      'extern INT    sector4_installed;                   /* wasm/platform/delta.c */\n' +
      'extern VOID   DELTA_Detect ( VOID );\n' +
      'extern DWORD  DELTA_ShipComp ( DWORD stock );\n' +
      'extern DWORD  DELTA_EndText ( DWORD stock );\n' +
      'extern VOID   DELTA_LoadProgress ( INT handle );\n' +
      'extern VOID   DELTA_SaveProgress ( INT handle );\n' +
      'extern VOID   DELTA_PeekProgress ( CHAR * filename, INT headsize, INT numobjs_at, INT objsize );\n',
    why: 'Delta Sector: what delta.c offers the game.',
  },
  {
    file: 'SOURCE/RAP.C',
    find: '      gameflag[3] = FALSE;\n   #endif\n',
    replace: '      gameflag[3] = FALSE;\n   #endif\n\n   DELTA_Detect();\n',
    why: 'Delta Sector: once the archives are open, find out whether the campaign is in them.',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: '         "OUTER REGIONS"\n      };',
    replace: '         "OUTER REGIONS",\n         "DELTA SECTOR"\n      };',
    why: 'Delta Sector: the loading screen names the sector.',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: '   CHAR     sect [3][15] =',
    replace: '   CHAR     sect [4][15] =',
    why: 'Delta Sector: room for its name.',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: '#define HANGTOSTORE    0\n',
    // the same ending of nine waves as songsg1-3: each wave's music follows the campaign its middle band was cut from (raptor-reclawed's table)
    replace: 'DWORD songsg4 [9] = {\n' +
      '   RAP3_MUS,     // WAVE 1\n' +
      '   RAP4_MUS,     // WAVE 2\n' +
      '   RAP4_MUS,     // WAVE 3\n' +
      '   RAP7_MUS,     // WAVE 4\n' +
      '   RAP6_MUS,     // WAVE 5\n' +
      '   RAP2_MUS,     // WAVE 6\n' +
      '   RAP8_MUS,     // WAVE 7\n' +
      '   RAP1_MUS,     // WAVE 8\n' +
      '   RAP6_MUS      // WAVE 9\n' +
      '};\n\n' +
      '#define COMP_GAME4 0x000c  // the button of Delta Sector in the ship computer window of delta.js (field 12)\n\n' +
      '#define HANGTOSTORE    0\n',
    why: 'Delta Sector: its music, and its button in the ship computer.',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: '   window = SWD_InitMasterWindow ( SHIPCOMP_SWD );',
    replace: '   window = SWD_InitMasterWindow ( DELTA_ShipComp ( SHIPCOMP_SWD ) );',
    why: 'Delta Sector: the ship computer window with the fifth row, when the campaign is there.',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: '      case SC_C:\n         if ( godmode || demo_flag )\n            cur_game = 2;\n         break;\n',
    replace: '      case SC_C:\n         if ( godmode || demo_flag )\n            cur_game = 2;\n         break;\n\n' +
      '      case SC_D:\n         if ( sector4_installed )\n         {\n            cur_game = 3;\n            goto exit_shipcomp;\n         }\n         break;\n',
    why: 'Delta Sector: the D key chooses it in the ship computer.',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: '               cur_game = 2;\n               goto exit_shipcomp;\n',
    replace: '               cur_game = 2;\n               goto exit_shipcomp;\n\n' +
      '            case COMP_GAME4:\n               if ( !sector4_installed )\n                  break;\n               cur_game = 3;\n               goto exit_shipcomp;\n',
    why: 'Delta Sector: its button in the ship computer.',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: '            SND_PlaySong ( songsg3 [ game_wave [ cur_game ] ], TRUE, TRUE );\n            break;\n',
    replace: '            SND_PlaySong ( songsg3 [ game_wave [ cur_game ] ], TRUE, TRUE );\n            break;\n' +
      '         case 3:\n            SND_PlaySong ( songsg4 [ game_wave [ cur_game ] ], TRUE, TRUE );\n            break;\n',
    why: 'Delta Sector: its music.',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: '   DWORD    dtext[4] = { END1_TXT, END2_TXT, END3_TXT, END0_TXT };\n   INT      window;\n\n   if ( game > 3 )\n      return;\n',
    replace: '   DWORD    dtext[5] = { END1_TXT, END2_TXT, END3_TXT, END0_TXT, END3_TXT };\n   INT      window;\n\n   if ( game > 4 )\n      return;\n\n' +
      '   if ( game == 4 )                   // Delta Sector won\n      dtext[4] = DELTA_EndText ( END3_TXT );\n',
    why: 'Delta Sector: the text shown when it is won (game 4 here, as the ending of game 3 is the third sector\'s).',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: '      tp.diff[2] = diff;\n',
    replace: '      tp.diff[2] = diff;\n      tp.diff[3] = diff;               // Delta Sector goes by the chosen level too\n',
    why: 'Delta Sector: a new pilot has the level they chose in it as well.',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: '         if ( cur_game >= 3 )\n            cur_game = 0;\n\n         if ( !gameflag [ cur_game ] )\n            cur_game = 0;\n',
    replace: '         if ( cur_game == 3 && !sector4_installed )\n            cur_game = 0;              // after the third sector comes Delta Sector, when it is there\n\n' +
      '         if ( cur_game >= 4 )\n            cur_game = 0;\n\n' +
      '         if ( cur_game != 3 && !gameflag [ cur_game ] )\n            cur_game = 0;\n',
    why: 'Delta Sector: the sector after the third is Delta Sector, and after that the first again.',
  },
  {
    file: 'SOURCE/INTRO.C',
    find: 'INTRO_EndGame (\nINT game\n)\n{\n   IMS_StartAck();\n',
    replace: 'INTRO_EndGame (\nINT game\n)\n{\n   INT delta_ending;\n\n   IMS_StartAck();\n',
    why: 'Delta Sector: it ends with the third sector\'s film and its own text.',
  },
  {
    file: 'SOURCE/INTRO.C',
    find: '   if ( game > 2 )\n      game = 2;\n',
    replace: '   delta_ending = ( game == 3 );\n\n   if ( game > 2 )\n      game = 2;\n',
    why: 'Delta Sector: it ends with the third sector\'s film and its own text.',
  },
  {
    file: 'SOURCE/INTRO.C',
    find: '   WIN_WinGame ( game );\n',
    replace: '   WIN_WinGame ( delta_ending ? 4 : game );\n',
    why: 'Delta Sector: it ends with the third sector\'s film and its own text.',
  },
  {
    file: 'SOURCE/LOADSAVE.C',
    find: '   close ( handle );\n\n   cur_game = plr.cur_game;\n',
    replace: '   cur_game = plr.cur_game;\n   DELTA_LoadProgress ( handle );      // what follows the pilot\'s objects: the wave in Delta Sector, and whether the pilot is in it\n   close ( handle );\n',
    why: 'Delta Sector: the pilot\'s progress in it is kept after the data the original game reads.',
  },
  {
    file: 'SOURCE/LOADSAVE.C',
    find: '   plr.cur_game        = cur_game;\n',
    replace: '   plr.cur_game        = ( cur_game == 3 ) ? 0 : cur_game;   // the original game knows three sectors; Delta Sector is in the tail of the file\n',
    why: 'Delta Sector: a saved pilot stays one the original game can load.',
  },
  {
    file: 'SOURCE/LOADSAVE.C',
    find: /(   rval = TRUE;[ \t]*\n(?:[ \t]*\n)*)(   close \( handle \);[ \t]*\n(?:[ \t]*\n)*   return \( rval \);)/g,
    replace: '$1   DELTA_SaveProgress ( handle );\n\n$2',
    why: 'Delta Sector: the pilot\'s progress in it is kept after the data the original game reads.',
  },
  {
    file: 'SOURCE/LOADSAVE.C',
    find: '   if ( ( handle = open ( filename, O_BINARY | O_WRONLY | O_CREAT |\n      O_TRUNC,S_IREAD | S_IWRITE ) ) == -1 )\n',
    replace: '   DELTA_PeekProgress ( filename, sizeof ( PLAYEROBJ ), (INT)( (BYTE *)&plr.numobjs - (BYTE *)&plr ), sizeof ( OBJ ) );   // before the file is cut to nothing\n\n' +
      '   if ( ( handle = open ( filename, O_BINARY | O_WRONLY | O_CREAT |\n      O_TRUNC,S_IREAD | S_IWRITE ) ) == -1 )\n',
    why: 'Delta Sector: saving a pilot while Delta Sector is switched off does not lose the progress the file had.',
  },
  // --- Quitting says nothing -----------------------------------------------------------------------------------------------------------------------
  // After "Exit to DOS" the game shows its order screen and waits for a key (RAP.C ShutDown).  The page goes straight to its end screen instead.
  {
    file: 'SOURCE/RAP.C',
    find: '   if ( !errcode && !godmode )\n      WIN_Order();\n',
    replace: '   /* the page: quitting goes straight to its end screen, without the order screen */\n',
    why: 'quitting shows no order screen: the page says the game ended.',
  },
  // --- God mode (the Cheats section of the page; wasm/platform/web_host.c wasm_set_godmode) -------------------------------------------------
  // The original turns its god mode on when the environment variable S_HOST is "CASTLE" (RAP.C main); a browser has no such variable, so the page's choice is
  // read as well (wasm_godmode_start in platform.c, set before the game starts), and the page can change `godmode` itself while the game runs.
  {
    file: 'SOURCE/RAP.C',
    find: '   if ( strcmp ( ( CHAR *)var1, gdmodestr ) == 0 )\n   {\n      godmode = TRUE;\n   }\n   else\n      godmode = FALSE;\n',
    replace: '   if ( strcmp ( ( CHAR *)var1, gdmodestr ) == 0 )\n   {\n      godmode = TRUE;\n   }\n   else\n   {\n' +
      '      extern int wasm_godmode_get ( void );    /* platform.c: the choice of the page */\n      godmode = wasm_godmode_get();\n   }\n',
    why: 'God mode: the page can start the game in it (the S_HOST variable of the original cannot be set in a browser).',
  },
  // --- Easter eggs (the Easter eggs section of the page; wasm/platform/platform.c wasm_egg_*, web_host.c wasm_set_egg) ----------------------------
  // The game has a few, all decided by something a browser cannot give it as the DOS program got it: the date of the computer (the developers'
  // birthdays), a hidden light code in the ship computer (the secret enemies) and a define that no build sets (the Taiwan edition).  The page's choices
  // are read in the same places; with nothing chosen every one of them does what it did.
  {
    file: 'SOURCE/PUBLIC.H',
    find: 'extern INT    bday_num;\n',
    replace: 'extern INT    bday_num;\n' +
      'extern INT    wasm_egg_secret;                     /* wasm/platform/platform.c: the choices of the Easter eggs section of the page */\n' +
      'extern INT    wasm_egg_backspace;\n' +
      'extern INT    wasm_egg_taiwan_get ( VOID );\n' +
      'extern VOID   wasm_egg_birthday_start ( VOID );\n',
    why: 'Easter eggs: what platform.c offers the game.',
  },
  {
    file: 'SOURCE/RAP.C',
    find: '   RAP_Bday();\n\n   if ( bday_num != EMPTY )\n',
    replace: '   RAP_Bday();\n   wasm_egg_birthday_start();               // the page can choose a developer\'s birthday, or none, in place of the date\n\n   if ( bday_num != EMPTY )\n',
    why: 'Easter eggs: the birthday the page chose replaces the one of the date (the exit scream, the Apogee screen, the secret enemies of Scott\'s).',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: '   if ( bday_flag )\n',
    replace: '   if ( bday_flag || wasm_egg_secret )\n',
    expect: 2,
    why: 'Easter eggs: the secret enemies can be opened without the light code, as on the birthday of Scott Host.',
  },
  {
    file: 'SOURCE/RAP.C',
    find: '      if ( reg_flag && KBD_Key ( SC_BACKSPACE ) )\n',
    replace: '      if ( reg_flag && wasm_egg_backspace && KBD_Key ( SC_BACKSPACE ) )\n',
    why: 'Easter eggs: the Backspace cheat of the registered game can be turned off.',
  },
  {
    file: 'SOURCE/RAP.C',
    find: '   #ifdef TAIWAN_VERSION\n      tai_flag = TRUE;\n      INTRO_Taiwan();\n   #endif\n',
    replace: '   #ifdef TAIWAN_VERSION\n      tai_flag = TRUE;\n      INTRO_Taiwan();\n   #elif (APPVER_RAPREV >= AV_RR_RAP12)\n      if ( wasm_egg_taiwan_get() )\n      {\n         tai_flag = TRUE;\n         INTRO_Taiwan();\n      }\n   #endif\n',
    why: 'Easter eggs: the Taiwan edition (its warning screen and logo, which 1.2 has but no build turns on) can be chosen in the page.',
  },
  // --- mouse smoothing can be turned off (Controls, Mouse controls of the page; wasm/platform/web_host.c wasm_set_option 1) -----------------
  // The original moves the ship an eighth of the way to the pointer at each step of a mission, 10 pixels at most, so it glides after the mouse.  With the
  // option off it goes the whole way, still 10 pixels a step at most: the ship's top speed is the original's.
  {
    file: 'SOURCE/INPUT.C',
    find: /(#define MAX_ADDY 8[ \t]*\n)/g,
    replace: '$1extern int wasm_mouse_smooth;\n',
    why: 'mouse smoothing: the page\'s choice (platform.c).',
  },
  {
    file: 'SOURCE/INPUT.C',
    find: /\n([ \t]*)(xm = xm>>3;|ym = ym>>3;)/g,
    replace: '\n$1if ( wasm_mouse_smooth )\n$1   $2',
    expect: 2,
    why: 'mouse smoothing: without it the ship makes for the pointer itself, within its top speed.',
  },
  // --- menus follow the pointer ------------------------------------------------------------------------------------------------------------
  // The original looks at the mouse only while a button is down, so a menu's highlight does not move with the cursor.  Here a movement of the pointer over a
  // button chooses it as the arrow keys do: it is lit, and Enter and the arrows go on from it.  This also holds with mouse or joystick steering, where the
  // original lights nothing (RAP.C clears usekb_flag).  The hangar needs nothing: it names its doors under the pointer already.
  {
    file: 'GFX/swdapi.c',
    find: /(\n\/\*+[ \t]*\n[ \t]*SWD_Dialog \(\) - performs all window)/g,
    replace: [
      '',
      '/* Light the button `field` of the window, which the pointer is on, or with EMPTY none: the choice then goes back to where the window put it when it opened. */',
      'VOID',
      'SWD_PointerOn (',
      'INT handle,',
      'INT field',
      ')',
      '{',
      '   if ( handle != active_window )',
      '      return;',
      '',
      '   if ( field == EMPTY )',
      '   {',
      '      active_field = g_wins [ handle ].win->firstfld;',
      '      kbactive = FALSE;',
      '   }',
      '   else',
      '   {',
      '      active_field = field;',
      '      kbactive = TRUE;',
      '   }',
      '   highlight_flag = TRUE;',
      '}',
      '',
      '/* A movement of the pointer over a button that the keys can reach chooses it.  Only a movement counts: a cursor at rest on a button leaves the choice to the',
      ' * keys, and a window that has just opened keeps its own.  While a field takes text the pointer does not take it away. */',
      'PRIVATE VOID',
      'SWD_Hover (',
      'SWIN * curwin,',
      'SFIELD * firstfld',
      ')',
      '{',
      '   PRIVATE INT last_x = -1;',
      '   PRIVATE INT last_y = -1;',
      '   SFIELD * curfld = firstfld;',
      '   INT      px = PTR_X;',
      '   INT      py = PTR_Y;',
      '   INT      loop;',
      '   INT      x;',
      '   INT      y;',
      '   BOOL     moved = ( px != last_x || py != last_y );',
      '',
      '   last_x = px;',
      '   last_y = py;',
      '',
      '   if ( !moved || old_win != active_window || PTR_B1 || active_field == EMPTY || firstfld [ active_field ].opt == FLD_INPUT )',
      '      return;',
      '',
      '   for ( loop = 0; loop < curwin->numflds; loop++, curfld++ )',
      '   {',
      '      if ( !curfld->selectable || ( curfld->opt != FLD_BUTTON && curfld->opt != FLD_MARK && curfld->opt != FLD_CLOSE ) )',
      '         continue;',
      '',
      '      x = curfld->x + curwin->x;',
      '      y = curfld->y + curwin->y;',
      '      if ( px < x || px > x + curfld->lx + 1 || py < y || py > y + curfld->ly + 1 )   /* the box a click goes by (SWD_CheckMouse) */',
      '         continue;',
      '',
      '      if ( loop != active_field || !kbactive )',
      '         SWD_PointerOn ( active_window, loop );',
      '      return;',
      '   }',
      '}',
      '$1',
    ].join('\n'),
    why: 'menus follow the pointer: the function that chooses the button under it.',
  },
  {
    file: 'GFX/swdapi.c',
    find: /(\n   curwin = g_wins \[ active_window \]\.win;[ \t]*\n   firstfld = \( SFIELD \* \) \( \( BYTE \* \)curwin \+ curwin->fldofs \);[ \t]*\n)/g,
    replace: '$1   SWD_Hover ( curwin, firstfld );\n',
    why: 'menus follow the pointer: every window of the game goes through it.',
  },
  // The Options window has its own choice, an arrow beside Detail, Music and Sound, and none of its fields is one the keys of the window system reach.
  {
    file: 'SOURCE/WINDOWS.C',
    find: /(   BOOL     kbactive = FALSE;[ \t]*\n)/g,
    replace: '$1   INT      hover_x = -1;\n   INT      hover_y = -1;\n',
    why: 'menus follow the pointer: where it was in the Options window the last time round.',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: /(\n[ \t]*switch \( dlg\.keypress \)[ \t]*\n[ \t]*\{[ \t]*\n[ \t]*case SC_ESC:[ \t]*\n[ \t]*dlg\.cur_act = S_FLD_COMMAND;[ \t]*\n[ \t]*dlg\.cur_cmd = F_SELECT;[ \t]*\n[ \t]*dlg\.field   = OPTS_EXIT;)/g,
    replace: [
      '',
      '   {',
      '      /* the arrow follows the pointer over the three rows as it follows Up and Down, and Exit lights under it */',
      '      VOID SWD_PointerOn ( INT handle, INT field );',
      '      INT  rows[3] = { OPTS_DETAIL, OPTS_VMUSIC, OPTS_VFX };',
      '      INT  px = PTR_X;',
      '      INT  py = PTR_Y;',
      '      INT  i;',
      '',
      '      if ( dlg.keypress == SC_UP || dlg.keypress == SC_DOWN )',
      '         SWD_PointerOn ( opt_window, EMPTY );',
      '',
      '      if ( hover_x >= 0 && ( px != hover_x || py != hover_y ) && !PTR_B1 )',
      '      {',
      '         for ( i = 0; i < 3; i++ )',
      '         {',
      '            SWD_GetFieldXYL ( opt_window, rows[i], &x, &y, &lx, &ly );',
      '            if ( px >= x && px <= x + lx && py >= y && py <= y + ly )',
      '               break;',
      '         }',
      '',
      '         if ( i < 3 )',
      '         {',
      '            if ( !kbactive || i != cur_field || dlg.field == OPTS_EXIT )',
      '            {',
      '               cur_field = i;',
      '               kbactive = TRUE;',
      '               SWD_PointerOn ( opt_window, EMPTY );',
      '               SWD_SetFieldItem ( opt_window, OPTS_PIC1, EMPTY );',
      '               SWD_SetFieldItem ( opt_window, OPTS_PIC2, EMPTY );',
      '               SWD_SetFieldItem ( opt_window, OPTS_PIC3, EMPTY );',
      '               SWD_SetFieldItem ( opt_window, fpics [ cur_field ], POINT_PIC );',
      '               SWD_ShowAllWindows();',
      '               GFX_DisplayUpdate();',
      '            }',
      '         }',
      '         else',
      '         {',
      '            SWD_GetFieldXYL ( opt_window, OPTS_EXIT, &x, &y, &lx, &ly );',
      '            if ( px >= x && px <= x + lx && py >= y && py <= y + ly && dlg.field != OPTS_EXIT )',
      '               SWD_PointerOn ( opt_window, OPTS_EXIT );',
      '         }',
      '      }',
      '',
      '      hover_x = px;',
      '      hover_y = py;',
      '   }',
      '$1',
    ].join('\n'),
    why: 'menus follow the pointer: the Options window\'s arrow and its Exit button.',
  },
  {
    file: 'SOURCE/WINDOWS.C',
    find: /(\n[ \t]*case SC_ENTER:[ \t]*\n[ \t]*if \( cur_field != 0)( \) break;)/g,
    replace: '$1 || dlg.field == OPTS_EXIT$2',
    why: 'menus follow the pointer: Enter with the pointer on Exit leaves the Options window, wherever the arrow is.',
  },

  // --- faults found with a memory-checking build --------------------------------------------------
  {
    // The test before it lets one tile through that is no longer in the list of shown tiles (the first of the row just below the
    // screen).  In the published build the entry past the list reads as 0, so map tile number 0 (top left, at the far end of the
    // level) got the destroyed picture.  The list's entry names the same tile as the delay does, so the delay's own number is
    // used.  The test itself stays: that tile still damages its neighbours and draws its random number, as in the original.
    file: 'SOURCE/TILE.C',
    find: /ts = tspots \+ \( td->mapspot - tilepos \);[ \t]*\n[ \t]*titems \[ ts->mapspot \] = td->item;[ \t]*\n([ \t]*)eitems \[ ts->mapspot \] = td->item;/g,
    replace: 'titems [ td->mapspot ] = td->item;\n$1eitems [ td->mapspot ] = td->item;',
    why: 'memory check: a tile still exploding as its row leaves the screen wrote its destroyed picture over map tile 0, at the far end of the level.',
  },
  {
    file: 'GFX/swdapi.c',
    find: 'memcpy ( text, in_text, curfld->maxchars - 1 );',
    replace: 'strncpy ( (char *) text, (const char *) in_text, curfld->maxchars - 1 );',
    why: 'memory check: the text of a field is often shorter than the field, and copying the length of the field read past the end of the string.',
  },
  {
    // A window opened with none open has no window to go back to (-1), and the entry before the list is whatever lies there: in the
    // published build, the key that the last dialog read.  Nothing was seen to go wrong: both numbers are -1, so the swap changes
    // no window, only the number of the selected field, which the next window sets anew.
    file: 'GFX/swdapi.c',
    find: 'if ( g_wins[ prev_window ].flag )',
    replace: 'if ( prev_window != EMPTY && g_wins[ prev_window ].flag )',
    why: 'memory check: closing the only open window asked for window number -1, and read the last key pressed as "that window is in use".',
  },
];

// A test-only hook, in no normal build: with RAPTOR_TEST_BOMB=1 the page can set off the mega bomb's flash and shake in a
// mission (module._wasm_test_set_bomb(1)), to measure that effect without a bomb in the ship (the demo missions have none to
// fire, and a key press ends a demo).
if (process.env.RAPTOR_TEST_BOMB) {
  patches.push({
    file: 'SOURCE/RAP.C',
    find: /(      if \( startfadeflag \)[ \t]*\n[ \t]*\{)/g,
    replace: '      {\n         extern int wasm_test_bomb;\n         if ( wasm_test_bomb )\n         {\n            wasm_test_bomb = 0;\n            startfadeflag = TRUE;\n         }\n      }\n$1',
    why: 'test only: the page sets off the bomb effect (wasm_test_set_bomb).',
  });
}

