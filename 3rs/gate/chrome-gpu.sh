#!/bin/sh
# Chrome launcher the gate passes as PUPPETEER_EXECUTABLE_PATH, so three's own test scripts run unmodified
# and still land on the real GPU. three's scripts hard-set VK_DRIVER_FILES to a lavapipe (software) ICD;
# this wrapper undoes that.
#   GATE_CHROME        the real browser binary (required)
#   GATE_VK_ICD        Vulkan ICD json to force (e.g. /usr/share/vulkan/icd.d/nvidia_icd.json);
#                      empty = unset VK_DRIVER_FILES and let the Vulkan loader pick the system GPU
#   GATE_CHROME_FLAGS  extra flags appended after the caller's
if [ -n "$GATE_VK_ICD" ]; then export VK_DRIVER_FILES="$GATE_VK_ICD"; else unset VK_DRIVER_FILES; fi
unset VK_ICD_FILENAMES
exec "$GATE_CHROME" "$@" $GATE_CHROME_FLAGS
