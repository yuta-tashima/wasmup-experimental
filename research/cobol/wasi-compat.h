#ifndef WASMUP_COBOL_WASI_COMPAT_H
#define WASMUP_COBOL_WASI_COMPAT_H
#include <stdlib.h>
#include <unistd.h>
#include <errno.h>
static inline pid_t wasmup_unsupported_fork(void) {
    errno = ENOSYS;
    return (pid_t)-1;
}
static inline int wasmup_unsupported_system(const char *command) {
    if (!command) return 0;
    errno = ENOSYS;
    return -1;
}
static inline char *wasmup_unsupported_getlogin(void) {
    errno = ENOSYS;
    return NULL;
}
#define getlogin wasmup_unsupported_getlogin
#define fork wasmup_unsupported_fork
#define system wasmup_unsupported_system
#endif