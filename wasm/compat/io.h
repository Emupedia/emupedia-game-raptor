/* Raptor WASM port - Watcom <io.h> replacement (low-level POSIX-ish file I/O). */
#ifndef WASM_COMPAT_IO_H
#define WASM_COMPAT_IO_H

#include <unistd.h>
#include <fcntl.h>
#include <sys/stat.h>

#ifndef O_BINARY
#define O_BINARY 0
#endif

static inline long filelength(int fd)
{
    struct stat st;
    if (fstat(fd, &st) != 0)
        return -1L;
    return (long)st.st_size;
}

static inline int chsize(int fd, long size)
{
    return ftruncate(fd, (off_t)size);
}

#endif
