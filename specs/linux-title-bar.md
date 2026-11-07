# Linux title bar

Issue: https://github.com/JulianWer/BrainSpace/issues/47

## Goal

On Linux the window has no GTK title bar above the app any more: the app's own top bar is the title bar, with
buttons to minimize, maximize/restore and close the window, as macOS already shows the app edge to edge.

## Acceptance criteria

- [ ] On Linux the window is created without the system title bar (Electrobun's `titleBarStyle: 'hiddenInset'`,
      which on GTK keeps the resize edges); macOS keeps `hiddenInset`, Windows keeps `default`.
- [ ] On Linux the top bar shows minimize, maximize/restore and close buttons at its right end; other systems
      don't show them.
- [ ] The buttons call the main process (`window:minimize`, `window:toggleMaximize`, `window:close`); close closes
      the window as the system's close button did (the app quits).
- [ ] The maximize button shows "Restore" while the window is maximized, also when it was maximized another way
      (keyboard shortcut, dragging to the screen edge): the main process sends `window:maximized` on resize.
- [ ] Double-clicking an empty part of the top bar maximizes or restores the window on Linux.
- [ ] The top bar (and the sidebar, as before) still drags the window.
- [ ] The window learns from the main process (`window:ownTitleBar`) whether to show the buttons, not from the user
      agent (WebKitGTK's need not name Linux).
- [ ] Tests cover the title bar style per system and the window handlers (with a fake window).

## Implementation notes (optional)

- The choice of title bar per system lives in a module without Electrobun imports (`src/shared/windowChrome.ts`) so
  the tests can import it; the window handlers too (`src/main/windowControls.ts`).
- Drag regions use the existing `-webkit-app-region: drag` styles of `.topbar`.

## Out of scope

- Windows (keeps the system title bar), the macOS window, the application menu.
