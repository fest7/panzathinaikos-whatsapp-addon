#!/bin/sh
set -eu
mkdir -p /data/wwebjs_auth
exec node /app/index.js
