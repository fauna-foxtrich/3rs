#!/bin/bash
# Chrome launcher used as PUPPETEER_EXECUTABLE_PATH so three's test scripts run unmodified.
# three's scripts hard-set VK_DRIVER_FILES to a lavapipe ICD path that does not exist on hearth;
# this wrapper re-points it.   RS3_VK=lvp (software, CI-equivalent; default) | nvidia (real GPU) | keep
# RS3_CHROME = chrome binary;  RS3_FLAGS = extra flags appended.
CHROME="${RS3_CHROME:-/opt/google/chrome/chrome}"
case "${RS3_VK:-lvp}" in
  lvp)    export VK_DRIVER_FILES=/usr/share/vulkan/icd.d/lvp_icd.json ;;
  nvidia) export VK_DRIVER_FILES=/usr/share/vulkan/icd.d/nvidia_icd.json ;;
  keep)   ;;
esac
exec "$CHROME" "$@" $RS3_FLAGS
