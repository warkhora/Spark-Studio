## Spark Studio 8.0.0: native DirectX 12 ray tracing in the 3D sandbox

**A native renderer on Windows.** The 3D sandbox can now draw with Spark's own DirectX 12 program, spark-rt, using hardware ray tracing (DXR) on any graphics card that has it. It draws in its own window, kept exactly over the 3D view, so it runs at the card's full speed instead of inside the page. Clicks, the mouse wheel, dragging and WASD / arrow-key flying work as before. When one of Spark's menus or popovers covers the view, a still frame stands in until it closes.

**A Graphics panel.** The 3D toolbar's quality menu is now **Graphics**:

- **Renderer**: DirectX 12 (native) or WebGL (in-app), with its status.
- **Lighting**: **Real-Time** (the default: direct light with sharp ray-traced shadows), **Ray Traced** at Low, Medium or High (soft shadows, traced reflections and, from Medium, one bounce of global illumination), or **Path Traced** (full light paths, with a bounces slider).
- **NVIDIA DLSS**, offered only where the graphics card and driver support it:
  - Any GeForce RTX card: Super Resolution (Off, Quality, Balanced, Performance, Ultra Performance) and Ray Reconstruction, which turns on by itself with Ray Traced or Path Traced lighting.
  - GeForce RTX 40: adds Frame Generation (2x).
  - GeForce RTX 50: Multi Frame Generation (2x to 6x, or Dynamic). A DLSS 5 switch is shown but can't be turned on yet: it needs NVIDIA's DLSS 5 SDK, which isn't public.
  - Everything except Ray Reconstruction starts Off. NVIDIA Reflex keeps the delay low, with or without frame generation. Frame generation pauses while Spark Studio isn't the active window, and the panel says so.

**A new HUD.** While the native renderer draws, the top right of the view shows the backend and card (for example "D3D12 DXR · RTX 5070"), the lighting, the DLSS modes in use and the frame rate.

**Falls back by itself.** On macOS and Linux, on cards without DXR, or if spark-rt can't start, the sandbox uses the in-app WebGL renderer as before. WebGL also draws the Asset Studio's Mesh, UV and Normals views and video recordings.

**Licenses.** Settings → About lists NVIDIA DLSS, NVIDIA Reflex and NVIDIA Streamline with their license texts. NVIDIA, GeForce RTX, DLSS and Reflex are trademarks and/or registered trademarks of NVIDIA Corporation in the U.S. and other countries. The Windows installer is larger, because it carries NVIDIA's DLSS files.
