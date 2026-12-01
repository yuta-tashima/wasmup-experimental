#include <stdint.h>

// Unsigned addition defines wrapping for all WebAssembly i32 bit patterns.
uint32_t add_i32(uint32_t left, uint32_t right) {
    return left + right;
}
