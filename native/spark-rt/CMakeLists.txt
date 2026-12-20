# spark-rt: Spark Studio's native 3D renderer for Windows (D3D12 + DXR 1.1 inline ray tracing,
# denoised by NVIDIA Real-Time Denoisers: NRD 4.18, ReBLUR / ReLAX / SIGMA).
# Built by `npm run native:build` (scripts/native.mjs), which also fetches NRD and what it builds
# with (ShaderMake, MathLib, DXC), each pinned by version and SHA-256, into native/third_party.
cmake_minimum_required(VERSION 3.30)
project(spark_rt LANGUAGES CXX RC)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

set(THIRD_PARTY "${CMAKE_CURRENT_SOURCE_DIR}/../third_party")
set(SPARK_RT_OUT "${CMAKE_CURRENT_SOURCE_DIR}/../bin" CACHE PATH "Where spark-rt.exe goes")
if(NOT EXISTS "${THIRD_PARTY}/nrd/Include/NRD.h")
  message(FATAL_ERROR "NRD isn't at ${THIRD_PARTY}/nrd. Run: npm run native:fetch")
endif()

# ---- NVIDIA NRD, a static library with its DXIL shaders built in (no NRI: spark-rt runs NRD's
# passes on its own D3D12 device). Its CMake fetches nothing: the sources come from third_party.
set(FETCHCONTENT_FULLY_DISCONNECTED ON)
set(FETCHCONTENT_SOURCE_DIR_SHADERMAKE "${THIRD_PARTY}/shadermake")
set(FETCHCONTENT_SOURCE_DIR_MATHLIB "${THIRD_PARTY}/mathlib")
set(FETCHCONTENT_SOURCE_DIR_DXC "${THIRD_PARTY}/dxc")
set(NRD_STATIC_LIBRARY ON CACHE BOOL "" FORCE)
set(NRD_EMBEDS_DXIL_SHADERS ON CACHE BOOL "" FORCE)
set(NRD_EMBEDS_SPIRV_SHADERS OFF CACHE BOOL "" FORCE)
set(NRD_EMBEDS_DXBC_SHADERS OFF CACHE BOOL "" FORCE)
# NRD's own normal + roughness format (R10G10B10A2, packed by NRD_FrontEnd_PackNormalAndRoughness):
# NRD 4.18's shaders build only with this one (CompareMaterials is "true" for the others, which
# doesn't compile into its float3/float4 constructors)
set(NRD_NORMAL_ENCODING "2" CACHE STRING "" FORCE)
set(NRD_ROUGHNESS_ENCODING "1" CACHE STRING "" FORCE)  # linear roughness
set(SHADERMAKE_FIND_DXC ON CACHE BOOL "" FORCE)
set(SHADERMAKE_FIND_DXC_VK OFF CACHE BOOL "" FORCE)
set(SHADERMAKE_FIND_FXC OFF CACHE BOOL "" FORCE)
set(SHADERMAKE_FIND_SLANG OFF CACHE BOOL "" FORCE)
set(SHADERMAKE_BIN_OUTPUT_PATH "${CMAKE_CURRENT_BINARY_DIR}/shadermake" CACHE STRING "" FORCE)
set(NRD_SHADERS_PATH "${CMAKE_CURRENT_BINARY_DIR}/nrd_shaders" CACHE STRING "" FORCE)
add_subdirectory("${THIRD_PARTY}/nrd" nrd EXCLUDE_FROM_ALL)

# ---- spark-rt's shaders: compiled with DXC from the Windows SDK into headers ----
file(GLOB SDK_BINS "C:/Program Files (x86)/Windows Kits/10/bin/10.*/x64")
list(SORT SDK_BINS COMPARE NATURAL ORDER DESCENDING)
find_program(DXC dxc HINTS
  "$ENV{WindowsSdkVerBinPath}/x64"
  ${SDK_BINS}
  "C:/Program Files (x86)/Windows Kits/10/bin/10.0.26100.0/x64"
  "C:/Program Files (x86)/Windows Kits/10/bin/10.0.22621.0/x64"
  "C:/Program Files (x86)/Windows Kits/10/bin/10.0.22000.0/x64")
if(NOT DXC)
  message(FATAL_ERROR "dxc.exe (Windows SDK 10.0.22000 or newer) wasn't found")
endif()

set(SHADER_DIR "${CMAKE_CURRENT_SOURCE_DIR}/shaders")
set(SHADER_OUT "${CMAKE_CURRENT_BINARY_DIR}/shaders")
file(MAKE_DIRECTORY "${SHADER_OUT}")
set(SHADER_HEADERS "")
# name | file | entry | profile
set(SHADERS
  "gbuffer_vs|gbuffer.hlsl|vs|vs_6_6"
  "gbuffer_ps|gbuffer.hlsl|ps|ps_6_6"
  "light_cs|light.hlsl|main|cs_6_6"
  "composite_cs|composite.hlsl|main|cs_6_6"
  "tonemap_cs|tonemap.hlsl|main|cs_6_6"
  "overlay_vs|overlay.hlsl|vs|vs_6_6"
  "overlay_ps|overlay.hlsl|ps|ps_6_6")
set(NRD_SHADER_INCLUDE "${THIRD_PARTY}/nrd/Shaders")  # NRD.hlsli and NRDConfig.hlsli (written by NRD's CMake)
file(GLOB SHADER_SOURCES "${SHADER_DIR}/*.hlsl" "${SHADER_DIR}/*.hlsli")
foreach(s ${SHADERS})
  string(REPLACE "|" ";" parts "${s}")
  list(GET parts 0 name)
  list(GET parts 1 file)
  list(GET parts 2 entry)
  list(GET parts 3 profile)
  set(out "${SHADER_OUT}/${name}.h")
  add_custom_command(OUTPUT "${out}"
    COMMAND "${DXC}" -nologo -O3 -HV 2021 -T ${profile} -E ${entry} -Vn g_${name} -Fh "${out}" -I "${SHADER_DIR}" -I "${NRD_SHADER_INCLUDE}" "${SHADER_DIR}/${file}"
    DEPENDS ${SHADER_SOURCES}
    COMMENT "dxc ${name}")
  list(APPEND SHADER_HEADERS "${out}")
endforeach()
add_custom_target(spark_rt_shaders DEPENDS ${SHADER_HEADERS})

add_executable(spark-rt WIN32
  src/main.cpp src/ipc.cpp src/scene.cpp src/gpu.cpp src/renderer.cpp src/denoisers.cpp
  src/spark-rt.manifest src/spark-rt.rc)
add_dependencies(spark-rt spark_rt_shaders)
target_include_directories(spark-rt PRIVATE src "${SHADER_OUT}")
target_compile_definitions(spark-rt PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN)
target_compile_options(spark-rt PRIVATE /W3 /permissive- /utf-8 /EHsc)
target_link_libraries(spark-rt PRIVATE NRD d3d12 dxgi dxguid shcore shell32)
set_target_properties(spark-rt PROPERTIES RUNTIME_OUTPUT_DIRECTORY "${SPARK_RT_OUT}" RUNTIME_OUTPUT_DIRECTORY_RELEASE "${SPARK_RT_OUT}")

# the licenses of what is built into spark-rt travel with it: NRD (NVIDIA RTX SDKs license) and the
# MathLib it is built with (MIT). ShaderMake and DXC only build NRD's shaders: they aren't shipped.
add_custom_command(TARGET spark-rt POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E copy_if_different "${THIRD_PARTY}/nrd/LICENSE.txt" "${SPARK_RT_OUT}/nrd.license.txt"
  COMMAND ${CMAKE_COMMAND} -E copy_if_different "${THIRD_PARTY}/mathlib/LICENSE.txt" "${SPARK_RT_OUT}/mathlib.license.txt")
