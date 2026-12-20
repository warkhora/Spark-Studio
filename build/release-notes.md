## Spark Studio 8.0.1: steadier ray tracing and a right-click camera

**Fixed: flickering while moving with the native renderer.** In 8.0.0 the 3D view could flicker badly while the camera or an object moved, most of all with Ray Traced or Path Traced lighting. Four things caused it, and all are fixed:

- **The sub-pixel jitter went the wrong way.** Each frame, spark-rt shifts its picture by a fraction of a pixel so NVIDIA DLSS can rebuild fine detail. 8.0.0 shifted it in the opposite direction from the one it reported to DLSS, so DLSS fought its own history and the picture shook. The shift and what DLSS is told now match.
- **The same view was drawn again and again.** Between camera updates from the 3D view, spark-rt kept redrawing the same camera, hundreds of times a second, and the picture swapped between "just moved" and "settling" frames. It now draws one frame per update while anything moves, and adds frames up only once everything is still.
- **No fresh start after a camera cut.** A jump, a sharp turn, a new field of view or another scene now starts DLSS and the denoiser over, instead of blending in a picture from before.
- **The denoiser switched pictures.** With DLSS Ray Reconstruction off, the denoiser used one picture while moving and another while still, and swapped between them as you started and stopped. It now keeps one history.

Measured on an RTX 5070 while the camera turns: the change in grain from one frame to the next is 3–4x smaller (Ray Traced 0.072 → 0.018, Path Traced 0.041 → 0.014). With DLSS on, each frame now gives DLSS only that frame's light, so the picture is a little grainier in motion and steadier. Objects dragged with the gizmo now stay with the cursor; in 8.0.0 they trailed about 90 ms behind with Ray Reconstruction on.

**New: right-click to look around.** In the 3D sandbox, hold the right mouse button and drag to turn the camera where it stands: all the way around, mouse up looks up, and it stops just short of straight up or down. The left button only selects and moves objects and gizmo handles, so a left-drag on empty space no longer turns or pans the camera. The old mouse pan is gone. The mouse wheel still zooms, and WASD or the arrow keys still fly (Shift faster, Space or E up, Q down). The Asset Studio's turntable is unchanged.

NVIDIA and DLSS are trademarks and/or registered trademarks of NVIDIA Corporation in the U.S. and other countries.
