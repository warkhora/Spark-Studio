## Spark Studio 8.1.0: clean native ray tracing, a field of view slider, and WASD in Play

**Changed: NVIDIA Real-Time Denoisers instead of DLSS.** The native renderer (spark-rt, Windows) now denoises Ray Traced and Path Traced light with NVIDIA Real-Time Denoisers (NRD 4.18): ReBLUR for Ray Traced, ReLAX for Path Traced, and SIGMA for the sun's soft shadows. They are built into spark-rt, always on, and run on any graphics card with DirectX Raytracing, not only RTX cards. DLSS Super Resolution, Ray Reconstruction, Frame Generation and Reflex are removed, with their settings, and Spark Studio no longer ships NVIDIA DLLs. spark-rt now draws at the 3D view's full resolution.

**Fixed: flickering surfaces.** With DLSS off, surfaces shimmered in Ray Traced, Path Traced and Real-Time lighting, still or moving. Measured over 150 consecutive frames, 9–17% of a static surface's pixels changed visibly from one frame to the next. Two things caused it:

- **Every frame was shifted by up to half a pixel.** spark-rt moved each frame by a fraction of a pixel, in a pattern that repeated every 32 frames, for DLSS to rebuild fine detail from. Without DLSS nothing undid the shift, so edges and textures shook. The shift now happens only while the camera is still, where the frames are averaged into a smoother, anti-aliased picture.
- **The old denoiser got weaker in steps**, at 8, 32 and 128 frames, and the picture popped each time. Now each pixel moves smoothly from the denoised picture to the exact average once its average has settled.

| Lighting | Before | Now |
|---|---|---|
| Ray Traced, still | 9–12% | 0.6% |
| Ray Traced, slow pan | 15.3% | 1.0% |
| Path Traced, still | 9.4% | 0.09% |
| Path Traced, slow pan | 16.6% | 3.2% |
| Real-Time, slow pan | 14.4% | 0.8% |

Glass no longer sparkles while the camera moves; it is a little soft until the camera stops.

**New: field of view.** The 3D view opens at a wider 60°. Graphics → Camera has a **Field of view** slider from 50° to 110°, with Reset. It changes the view live, is saved, and is the same in the native and in-app renderers. It replaces the field of view a scene sets for its camera; timeline camera moves keep their own.

**Fixed: WASD in Play.** WASD and the arrow keys worked in the editor but could stop working after pressing Play. The fly camera switched off whenever the camera followed something, any object had a control, or scene.js read any key at all (K to kick, R to restart), even when nothing else answered WASD. Now WASD steers the object you control when there is one that can move. Otherwise the camera flies in Play too, and scene.js keeps only the keys it names or reads itself.

NVIDIA and DLSS are trademarks and/or registered trademarks of NVIDIA Corporation in the U.S. and other countries.
