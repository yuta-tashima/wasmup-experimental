/* WASMUP single-file Lua entry adapter; upstream Lua sources are unmodified. */
#include "lua.h"
#include "lauxlib.h"
#include "lualib.h"
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include "lua-source.h"

/* WASI has no shell or unrestricted temporary-directory API. Fail closed. */
FILE *tmpfile(void) { errno = ENOSYS; return NULL; }
char *tmpnam(char *s) { (void)s; errno = ENOSYS; return NULL; }
int system(const char *s) { if (!s) return 0; errno = ENOSYS; return -1; }

int main(int argc, char **argv) {
    lua_State *L = luaL_newstate();
    if (!L) return 1;
    luaL_openlibs(L);
    if (!lua_checkstack(L, argc + 4)) { lua_close(L); return 1; }
    lua_createtable(L, argc - 1, 1);
    lua_pushliteral(L, "main.lua");
    lua_rawseti(L, -2, 0);
    for (int i = 1; i < argc; i++) {
        lua_pushstring(L, argv[i]);
        lua_rawseti(L, -2, i);
    }
    lua_setglobal(L, "arg");
    int status = luaL_loadbufferx(L, (const char *)wasmup_source,
                                  wasmup_source_size, "@main.lua", "t");
    if (status == LUA_OK) {
        for (int i = 1; i < argc; i++) lua_pushstring(L, argv[i]);
        status = lua_pcall(L, argc - 1, 0, 0);
    }
    if (status != LUA_OK) {
        const char *message = lua_tostring(L, -1);
        fprintf(stderr, "%s\n", message ? message : "Lua error (non-string value)");
    }
    lua_close(L);
    return status == LUA_OK ? 0 : 1;
}
