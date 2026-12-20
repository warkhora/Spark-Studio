# spark-rt: Spark Studio's native 3D renderer for Windows (D3D12 + DXR 1.1 inline ray tracing,
# NVIDIA Streamline for DLSS Super Resolution, Ray Reconstruction, Frame Generation and Reflex).
# Built by `npm run native:build` (scripts/native.mjs), which also fetches the Streamline SDK.
cmake_minimum_required(VERSION 3.24)
project(spark_rt LANGUAGES CXX RC)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

set(SL_SDK "${CMAKE_CURRENT_SOURCE_DIR}/../third_party/streamline" CACHE PATH "NVIDIA Streamline SDK (include/, lib/x64, bin/)")
set(SPARK_RT_OUT "${CMAKE_CURRENT_SOURCE_DIR}/../bin" CACHE PATH "Where spark-rt.exe and its DLLs go")
if(NOT EXISTS "${SL_SDK}/include/sl.h")
  message(FATAL_ERROR "The Streamline SDK isn't at ${SL_SDK}. Run: npm run native:fetch")
endif()

# ---- shaders: compiled with DXC from the Windows SDK into headers ----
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
  "temporal_cs|denoise.hlsl|temporal|cs_6_6"
  "atrous_cs|denoise.hlsl|atrous|cs_6_6"
  "remod_cs|denoise.hlsl|remodulate|cs_6_6"
  "tonemap_cs|tonemap.hlsl|main|cs_6_6"
  "overlay_vs|overlay.hlsl|vs|vs_6_6"
  "overlay_ps|overlay.hlsl|ps|ps_6_6")
file(GLOB SHADER_SOURCES "${SHADER_DIR}/*.hlsl" "${SHADER_DIR}/*.hlsli")
foreach(s ${SHADERS})
  string(REPLACE "|" ";" parts "${s}")
  list(GET parts 0 name)
  list(GET parts 1 file)
  list(GET parts 2 entry)
  list(GET parts 3 profile)
  set(out "${SHADER_OUT}/${name}.h")
  add_custom_command(OUTPUT "${out}"
    COMMAND "${DXC}" -nologo -O3 -HV 2021 -T ${profile} -E ${entry} -Vn g_${name} -Fh "${out}" -I "${SHADER_DIR}" "${SHADER_DIR}/${file}"
    DEPENDS ${SHADER_SOURCES}
    COMMENT "dxc ${name}")
  list(APPEND SHADER_HEADERS "${out}")
endforeach()
add_custom_target(spark_rt_shaders DEPENDS ${SHADER_HEADERS})

add_executable(spark-rt WIN32
  src/main.cpp src/ipc.cpp src/scene.cpp src/gpu.cpp src/renderer.cpp src/dlss.cpp
  src/spark-rt.manifest src/spark-rt.rc)
add_dependencies(spark-rt spark_rt_shaders)
target_include_directories(spark-rt PRIVATE src "${SHADER_OUT}" "${SL_SDK}/include")
target_compile_definitions(spark-rt PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN)
target_compile_options(spark-rt PRIVATE /W3 /permissive- /utf-8 /EHsc)
# sl.interposer.dll is loaded only after its NVIDIA signature checks out (see dlss.cpp)
target_link_libraries(spark-rt PRIVATE d3d12 dxgi dxguid wintrust crypt32 shcore shell32 delayimp "${SL_SDK}/lib/x64/sl.interposer.lib")
target_link_options(spark-rt PRIVATE /DELAYLOAD:sl.interposer.dll)
set_target_properties(spark-rt PROPERTIES RUNTIME_OUTPUT_DIRECTORY "${SPARK_RT_OUT}" RUNTIME_OUTPUT_DIRECTORY_RELEASE "${SPARK_RT_OUT}")

# the NVIDIA runtime files Spark uses, with their licenses, next to the program
set(SL_RUNTIME sl.interposer.dll sl.common.dll sl.dlss.dll sl.dlss_d.dll sl.dlss_g.dll sl.reflex.dll sl.pcl.dll
  nvngx_dlss.dll nvngx_dlssd.dll nvngx_dlssg.dll nvngx_dlss.license.txt reflex.license.txt)
foreach(f ${SL_RUNTIME})
  add_custom_command(TARGET spark-rt POST_BUILD COMMAND ${CMAKE_COMMAND} -E copy_if_different "${SL_SDK}/bin/${f}" "${SPARK_RT_OUT}/${f}")
endforeach()
add_custom_command(TARGET spark-rt POST_BUILD COMMAND ${CMAKE_COMMAND} -E copy_if_different "${SL_SDK}/streamline.license.txt" "${SPARK_RT_OUT}/streamline.license.txt")
add_custom_command(TARGET spark-rt POST_BUILD COMMAND ${CMAKE_COMMAND} -E copy_if_different "${SL_SDK}/3rd-party-licenses.md" "${SPARK_RT_OUT}/streamline-3rd-party-licenses.md")
