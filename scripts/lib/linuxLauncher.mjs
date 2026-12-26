export function linuxLauncherScript(launcher, nvidiaModule = '/sys/module/nvidia') {
  return `#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
if [ -d "${nvidiaModule}" ] &&
  [ -z "\${WEBKIT_DMABUF_RENDERER_FORCE_SHM+set}" ] &&
  [ -z "\${WEBKIT_DISABLE_DMABUF_RENDERER+set}" ] &&
  [ -z "\${WEBKIT_DISABLE_COMPOSITING_MODE+set}" ]; then
  export WEBKIT_DMABUF_RENDERER_FORCE_SHM=1
fi
exec "${launcher}" "$@"
`
}
