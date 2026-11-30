cmake_minimum_required(VERSION 3.20)
project(wasmup_cmake_example LANGUAGES C CXX)

add_library(example_message STATIC message.c)
add_executable(hello-project-cmake main.cpp)
target_link_libraries(hello-project-cmake PRIVATE example_message)
