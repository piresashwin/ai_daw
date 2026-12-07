# P1 audio host: headless Tracktion Engine app that takes commands from the brain.
# Tracktion Engine (with JUCE inside it) is a git submodule in external/tracktion_engine.
# See README.md for first-time setup.

cmake_minimum_required(VERSION 3.22)
project(audio_host VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)            # Tracktion Engine requires C++20
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if (MSVC)
    # static runtime, same as Tracktion's own examples
    set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

set(TE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/external/tracktion_engine" CACHE PATH "Tracktion Engine checkout")
if (NOT EXISTS "${TE_DIR}/modules/juce/CMakeLists.txt")
    message(FATAL_ERROR "Tracktion Engine not found. Run: git submodule update --init --recursive (see audio-host/README.md)")
endif()

add_subdirectory("${TE_DIR}/modules/juce" juce)     # JUCE ships inside Tracktion Engine
add_subdirectory("${TE_DIR}/modules" tracktion)     # tracktion_core, tracktion_graph, tracktion_engine

juce_add_console_app(audio_host PRODUCT_NAME "audio-host")

target_sources(audio_host PRIVATE
    src/Main.cpp
    src/Session.cpp
    src/HttpServer.cpp
)

target_include_directories(audio_host PRIVATE third_party)

target_compile_definitions(audio_host PRIVATE
    JUCE_WEB_BROWSER=0
    JUCE_USE_CURL=0
    JUCE_PLUGINHOST_VST3=1
    JUCE_PLUGINHOST_AU=1
    JUCE_MODAL_LOOPS_PERMITTED=1
    JUCE_STRICT_REFCOUNTEDPOINTER=1
)

# Target names follow Tracktion's examples (examples/DemoRunner/CMakeLists.txt).
# If CMake reports an unknown target, compare with that file in your checkout.
target_link_libraries(audio_host PRIVATE
    tracktion::tracktion_engine
    tracktion::tracktion_graph
    tracktion::tracktion_core
    juce::juce_audio_utils
    juce::juce_recommended_config_flags
    juce::juce_recommended_lto_flags
    juce::juce_recommended_warning_flags
)

if (UNIX AND NOT APPLE)
    target_link_libraries(audio_host PRIVATE "-latomic")
    target_compile_definitions(audio_host PRIVATE JUCE_PLUGINHOST_LADSPA=1)
endif()
if (WIN32)
    target_link_libraries(audio_host PRIVATE ws2_32)   # sockets for cpp-httplib
    target_compile_definitions(audio_host PRIVATE _WIN32_WINNT=0x0A00)   # cpp-httplib needs Windows 10+ APIs
endif()
