# Screenshot to Composer

Open the **+** menu at the bottom-left of the composer and find **截图 (Screenshot)** in the Commands group. You can also type `/screenshot`.

## Region capture

1. Choose Screenshot. DSH hides itself first; if the window refuses to hide, it is minimized instead. A DSH window that is already minimized is left untouched.
2. The desktop is frozen for selection. Drag with the left mouse button and release to capture the selected area.
3. Press `Esc` or right-click to cancel.

## Behavior

- DSH is restored automatically afterward, including on cancellation or helper errors. Hidden windows become visible again; minimized windows return to their original state.
- The PNG exists only in memory and is attached directly to the current composer draft. No local image file is written and nothing is sent automatically.
- The image is submitted with your message in the normal way; you can keep editing or remove the thumbnail before sending.
- From an external browser, only the foreground mainstream browser window is hidden or minimized; keep the DSH page in the foreground.
- Windows only.
