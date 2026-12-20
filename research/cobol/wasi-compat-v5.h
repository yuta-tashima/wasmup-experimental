#include "wasi-compat.h"
#include <stdio.h>
/* Preserve failure errno; successful fopen need not preserve errno. */
static inline FILE *wasmup_fopen(const char *path, const char *mode) {
    FILE *result = fopen(path, mode);
    if (result != NULL) errno = 0;
    return result;
}
#define fopen wasmup_fopen