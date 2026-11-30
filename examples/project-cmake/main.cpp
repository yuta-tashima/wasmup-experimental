#include <cstdio>

extern "C" const char *example_message(void);

int main() {
    std::puts(example_message());
    return 0;
}
