cmake_minimum_required(VERSION 3.26)

project(SlimeVR-Bindings-Provider)

if(WIN32)
    # Built alongside the other Windows binaries, embedded only by the installers.
    add_executable(DiagnosticsFileCheck WIN32
        "../gui/electron/resources/windows-file-check.cpp")
    target_link_libraries(DiagnosticsFileCheck PRIVATE Rstrtmgr Shell32)
    set_target_properties(DiagnosticsFileCheck PROPERTIES
        CXX_STANDARD 17 MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
    if(MSVC)
        target_compile_options(DiagnosticsFileCheck PRIVATE /utf-8)
    endif()
endif()

set(SOLARXR_PROTOCOL_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../solarxr-protocol")
set(FLATBUFFERS_GENERATED_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../solarxr-protocol/protocol/cpp")

# These are used to determine the OpenVR library path
if(CMAKE_SIZEOF_VOID_P EQUAL 8)
    set(PROCESSOR_ARCH "64")
else()
    set(PROCESSOR_ARCH "32")
endif()
if(WIN32)
    set(OPENVR_LIBRARY_NAME "openvr_api")
    set(OPENVR_LIBRARY_EXT "dll")
    set(PLATFORM_NAME "win")
elseif(APPLE)
    set(OPENVR_LIBRARY_NAME "libopenvr_api")
    set(OPENVR_LIBRARY_EXT "dylib")
    set(PLATFORM_NAME "osx")
elseif(LINUX)
    set(OPENVR_LIBRARY_NAME "libopenvr_api")
    set(OPENVR_LIBRARY_EXT "so")
    if (CMAKE_SYSTEM_PROCESSOR STREQUAL "aarch64")
        set(PLATFORM_NAME "linuxarm")
    elseif(CMAKE_SYSTEM_PROCESSOR STREQUAL "x86_64")
        set(PLATFORM_NAME "linux")
    else()
        message(FATAL_ERROR "Unknown/unsupported CPU architecture")
    endif()
else()
    message(FATAL_ERROR "Unknown/unsupported platform")
endif()

# Official server v21.1.0 gitlinks. Only consume headers and the OpenVR SDK;
# neither dependency should add its own targets to the bindings build.
include(FetchContent)
FetchContent_Declare(svr_flatbuffers
    URL https://codeload.github.com/google/flatbuffers/zip/203241ed3275625c8a25c4a1e7b86e3c0289c488
    URL_HASH SHA256=01eaa0e46710fc7e51339ab21a6d886947b7eaec9856ff4f216529b6f2c378af
    TLS_VERIFY ON
    SOURCE_SUBDIR unused-headers-only)
FetchContent_Declare(svr_openvr
    URL https://codeload.github.com/ValveSoftware/openvr/zip/91825305130f446f82054c1ec3d416321ace0072
    URL_HASH SHA256=f4ec6f80c2520399fcd7b45ff4578fca844fcf975564d23267f2a57e949213aa
    TLS_VERIFY ON
    SOURCE_SUBDIR unused-sdk-only)
FetchContent_MakeAvailable(svr_flatbuffers svr_openvr)
set(OPENVR_ROOT "${svr_openvr_SOURCE_DIR}")

message(STATUS "OpenVR library search path: ${OPENVR_ROOT}/lib/${PLATFORM_NAME}${PROCESSOR_ARCH}")
find_library(OPENVR_LIBRARY NAMES openvr_api REQUIRED PATHS "${OPENVR_ROOT}/lib/${PLATFORM_NAME}${PROCESSOR_ARCH}/" NO_DEFAULT_PATH)
message(STATUS "Found OpenVR library at: ${OPENVR_LIBRARY}")

add_executable("${PROJECT_NAME}"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/paths.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/logger.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/solarxr.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/vr_utils.cpp"
    "${CMAKE_CURRENT_SOURCE_DIR}/src/main.cpp"
)
set_target_properties("${PROJECT_NAME}" PROPERTIES CXX_STANDARD 23)
target_include_directories("${PROJECT_NAME}" PRIVATE "${svr_flatbuffers_SOURCE_DIR}/include" "${svr_flatbuffers_SOURCE_DIR}" "${FLATBUFFERS_GENERATED_ROOT}/include" "${CMAKE_CURRENT_SOURCE_DIR}/include" "${OPENVR_ROOT}/headers")
target_link_libraries("${PROJECT_NAME}" PRIVATE "${OPENVR_LIBRARY}")

if(LINUX)
    set_target_properties("${PROJECT_NAME}" PROPERTIES OUTPUT_NAME slimevr-bindings-provider)
endif()

set(OPENVR_RUNTIME_LIBRARY "${OPENVR_ROOT}/bin/${PLATFORM_NAME}${PROCESSOR_ARCH}/${OPENVR_LIBRARY_NAME}.${OPENVR_LIBRARY_EXT}")
message(STATUS "Found OpenVR runtime library: ${OPENVR_RUNTIME_LIBRARY}")
configure_file("${OPENVR_RUNTIME_LIBRARY}" "${CMAKE_CURRENT_BINARY_DIR}/." COPYONLY)

# Embed the resources into resources.hpp
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
             src/resources/manifest.vrmanifest
             src/resources/action_manifest.json
             src/resources/generic.json
             src/resources/knuckles.json
             src/resources/oculus_touch.json
             src/resources/vive_controller.json
)
file(STRINGS src/resources/manifest.vrmanifest SVR_VRAPP_MANIFEST NEWLINE_CONSUME)
file(STRINGS src/resources/action_manifest.json SVR_VRAPP_ACTION_MANIFEST NEWLINE_CONSUME)
file(STRINGS src/resources/generic.json SVR_VRAPP_GENERIC_BINDS NEWLINE_CONSUME)
file(STRINGS src/resources/knuckles.json SVR_VRAPP_KNUCKLES_BINDS NEWLINE_CONSUME)
file(STRINGS src/resources/oculus_touch.json SVR_VRAPP_OCULUS_BINDS NEWLINE_CONSUME)
file(STRINGS src/resources/vive_controller.json SVR_VRAPP_VIVE_BINDS NEWLINE_CONSUME)

configure_file(src/resources/resources.hpp.in src/resources/resources.hpp @ONLY)
target_include_directories("${PROJECT_NAME}" PRIVATE "${CMAKE_CURRENT_BINARY_DIR}/src")
