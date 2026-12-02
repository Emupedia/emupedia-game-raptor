/* Raptor WASM port - Delta Sector, the community fourth campaign (see wasm/web/delta.js for where it comes from).
 *
 * The page makes an archive, FILE0005.GLB, from the player's own game files when it starts the game: the nine waves (MAP1G4_MAP to MAP9G4_MAP),
 * the ending text (END4_TXT) and the ship computer's window with a row for the new sector (SHIPCMP4_SWD).  The game looks for six archives and the
 * retail game has five, so the sixth is found by name like the others.  This file is what the engine needs besides the data; the places in the game
 * that use it (the sector choice, the music, the ending, the saved pilot) are changed at build time by wasm/patches.mjs.
 *
 * The campaign is the fourth "game" of the engine: the tables of the game have had room for it from the start (gameflag[4], game_wave[4],
 * flatlib[4] and FLATSG4_ITM, SPRITE4_ITM in FILE0004.GLB), and the levels use the tile sets and the enemies of the other three.
 *
 * A pilot's progress in it does not fit in the pilot file (the format has room for three sectors, and the original game reads it as it is), so it is
 * kept after the file's own data, which the game never reads: the file stays one the original game can load, and it is one file, so exporting,
 * importing and deleting a pilot take the Delta Sector progress along. */

#include <stdio.h>
#include <fcntl.h>
#include <unistd.h>

#include "glbapi.h"

#ifndef O_BINARY
#define O_BINARY 0                          /* the file system of the module has no text mode */
#endif

extern CHAR gdmodestr[];                    /* RAP.C: the key the pilot files are encrypted with */
extern INT  cur_game;
extern INT  game_wave[4];

INT sector4_installed = 0;                  /* the archive is there and complete */

#define NOT_FOUND ((DWORD)~0)
#define TAIL_TAG  0x34305344L               /* "DS04" */

typedef struct
{
   DWORD tag;
   INT   wave;                              /* the wave the pilot is on in Delta Sector, 0 to 8 */
   INT   current;                           /* 1: the pilot was in Delta Sector when the file was saved */
} DELTA_TAIL;

/* After GLB_InitSystem: Delta Sector is on when all nine waves and its ship computer window are in the archives. */
VOID
DELTA_Detect (
VOID
)
{
   CHAR name[16];
   INT  wave;

   sector4_installed = 1;
   for ( wave = 1; wave <= 9; wave++ )
   {
      sprintf ( name, "MAP%dG4_MAP", wave );
      if ( GLB_GetItemID ( name ) == NOT_FOUND )
         sector4_installed = 0;
   }
   if ( GLB_GetItemID ( "SHIPCMP4_SWD" ) == NOT_FOUND )
      sector4_installed = 0;

   if ( sector4_installed )
      fprintf ( stderr, "[wasm] Delta Sector: the fourth campaign is in the game data\n" );
}

/* The ship computer's window: the one with the Delta Sector row when the campaign is there. */
DWORD
DELTA_ShipComp (
DWORD stock
)
{
   DWORD item;

   if ( !sector4_installed )
      return ( stock );
   item = GLB_GetItemID ( "SHIPCMP4_SWD" );
   return ( item == NOT_FOUND ? stock : item );
}

/* The text shown when the campaign is won. */
DWORD
DELTA_EndText (
DWORD stock
)
{
   DWORD item = GLB_GetItemID ( "END4_TXT" );

   return ( item == NOT_FOUND ? stock : item );
}

/* Reads the Delta Sector progress after the pilot's objects (the file is open, at the end of what the game reads) into game_wave[3], and moves the
 * pilot to the campaign if that is where they were.  A file without it (one made by the original game) is a pilot at wave 1. */
VOID
DELTA_LoadProgress (
INT handle
)
{
   DELTA_TAIL tail;

   game_wave[3] = 0;
   if ( cur_game == 3 )                     /* a file from a port that keeps the sector in the pilot itself */
      cur_game = sector4_installed ? 3 : 0;
   if ( !sector4_installed )
      return;
   if ( read ( handle, &tail, sizeof ( tail ) ) != (int)sizeof ( tail ) )
      return;
   GLB_DeCrypt ( gdmodestr, (BYTE *)&tail, sizeof ( tail ) );
   if ( tail.tag != TAIL_TAG || tail.wave < 0 || tail.wave > 8 )
      return;
   game_wave[3] = tail.wave;
   if ( tail.current )
      cur_game = 3;
}

static DELTA_TAIL kept;                     /* the progress the pilot's file had before this save, while Delta Sector is off */
static INT        kept_valid = 0;

/* Called before a pilot's file is rewritten (it is cut to nothing when opened).  When Delta Sector is off the game has no progress of its own, but the file
 * may have the progress of an earlier game with it on: it is read here and put back by DELTA_SaveProgress, so a save with the switch off does not lose it.
 * The sizes are the game's (PLAYEROBJ, where its object count is, OBJ), so that this file needs no game headers. */
VOID
DELTA_PeekProgress (
CHAR * filename,
INT    headsize,
INT    numobjs_at,
INT    objsize
)
{
   BYTE       head[256];
   DELTA_TAIL tail;
   INT        handle;
   INT        numobjs;
   long       size;

   kept_valid = 0;
   if ( sector4_installed || headsize > (INT)sizeof ( head ) )
      return;
   handle = open ( filename, O_RDONLY | O_BINARY );
   if ( handle == -1 )
      return;
   if ( read ( handle, head, headsize ) == headsize )
   {
      GLB_DeCrypt ( gdmodestr, head, headsize );
      numobjs = *(INT *)( head + numobjs_at );
      size = lseek ( handle, 0L, SEEK_END );
      if ( numobjs >= 0 && numobjs < 4096 && size == (long)headsize + (long)numobjs * objsize + (long)sizeof ( tail ) )
      {
         lseek ( handle, (long)headsize + (long)numobjs * objsize, SEEK_SET );
         if ( read ( handle, &tail, sizeof ( tail ) ) == (int)sizeof ( tail ) )
         {
            GLB_DeCrypt ( gdmodestr, (BYTE *)&tail, sizeof ( tail ) );
            if ( tail.tag == TAIL_TAG && tail.wave >= 0 && tail.wave <= 8 )
            {
               kept = tail;
               kept_valid = 1;
            }
         }
      }
   }
   close ( handle );
}

/* Writes it after the pilot's objects. */
VOID
DELTA_SaveProgress (
INT handle
)
{
   DELTA_TAIL tail;

   if ( !sector4_installed )
   {
      if ( kept_valid )                    /* Delta Sector is off: what the file had stays as it was */
      {
         tail = kept;
         GLB_EnCrypt ( gdmodestr, (BYTE *)&tail, sizeof ( tail ) );
         write ( handle, &tail, sizeof ( tail ) );
      }
      return;
   }
   tail.tag = TAIL_TAG;
   tail.wave = game_wave[3];
   tail.current = ( cur_game == 3 );
   GLB_EnCrypt ( gdmodestr, (BYTE *)&tail, sizeof ( tail ) );
   write ( handle, &tail, sizeof ( tail ) );
}
