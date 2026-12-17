const std = @import("std");

pub fn build(b: *std.Build) void {
    const target = b.standardTargetOptions(.{});
    const executable = b.addExecutable(.{
        .name = "wasmup",
        .root_module = b.createModule(.{
            .root_source_file = b.path("src/main.zig"),
            .target = target,
            .optimize = b.standardOptimizeOption(.{}),
            .link_libc = true,
            .strip = true,
        }),
    });
    b.installArtifact(executable);
}
